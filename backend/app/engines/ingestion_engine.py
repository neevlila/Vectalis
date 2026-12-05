import io
import json
import math
import re
from pathlib import Path
from typing import Any

import numpy as np
import pandas as pd

from app.schemas.dataset import (
    CleaningSuggestion,
    ColumnProfile,
    ColumnSemanticType,
    DatasetPreviewResponse,
    DatasetQuality,
)

ALLOWED_EXTENSIONS = {".csv", ".xlsx", ".json"}
BOOL_TRUE = {"true", "yes", "1", "y", "t"}
BOOL_FALSE = {"false", "no", "0", "n", "f"}


class DatasetValidationError(ValueError):
    """Raised when an uploaded dataset fails validation or safe parsing."""


def _disambiguate_columns(raw_cols: list[Any]) -> tuple[list[str], list[str]]:
    seen: dict[str, int] = {}
    cleaned: list[str] = []
    warnings: list[str] = []
    for idx, col in enumerate(raw_cols):
        name = str(col).strip() if col is not None else ""
        if not name or name.startswith("Unnamed:"):
            name = f"column_{idx + 1}"
        name = re.sub(r"\s+", "_", name)[:80]
        if name in seen:
            seen[name] += 1
            new_name = f"{name}_{seen[name]}"
            warnings.append(f"Duplicate column '{name}' renamed to '{new_name}'.")
            cleaned.append(new_name)
        else:
            seen[name] = 1
            cleaned.append(name)
    return cleaned, warnings


def _read_csv_bytes(content: bytes) -> pd.DataFrame:
    for encoding in ("utf-8-sig", "utf-8", "cp1252", "latin-1"):
        try:
            text = content.decode(encoding)
            return pd.read_csv(io.StringIO(text), on_bad_lines="warn")
        except UnicodeDecodeError:
            continue
        except Exception as exc:
            raise DatasetValidationError(f"Unable to parse CSV file: {exc}") from exc
    raise DatasetValidationError("Unable to decode CSV file with supported encodings.")


def _read_xlsx_bytes(content: bytes) -> pd.DataFrame:
    # XLSX files are ZIP archives starting with PK\x03\x04
    if not content.startswith(b"PK\x03\x04"):
        raise DatasetValidationError("Invalid XLSX file signature.")
    try:
        return pd.read_excel(io.BytesIO(content), engine="openpyxl")
    except Exception as exc:
        raise DatasetValidationError(f"Unable to parse Excel workbook: {exc}") from exc


def _read_json_bytes(content: bytes) -> pd.DataFrame:
    try:
        parsed = json.loads(content.decode("utf-8-sig"))
    except Exception as exc:
        raise DatasetValidationError(f"Invalid JSON payload: {exc}") from exc

    if isinstance(parsed, list):
        if not parsed:
            raise DatasetValidationError("JSON array contains no records.")
        return pd.json_normalize(parsed)
    if isinstance(parsed, dict):
        for key in ("data", "records", "rows", "items"):
            if isinstance(parsed.get(key), list):
                return pd.json_normalize(parsed[key])
        return pd.json_normalize([parsed])
    raise DatasetValidationError("JSON root must be an array of objects or a data wrapper object.")


def load_dataframe_from_bytes(
    content: bytes,
    filename: str,
    max_bytes: int,
    max_rows: int,
) -> tuple[pd.DataFrame, str, list[str]]:
    if not content or len(content) == 0:
        raise DatasetValidationError("Uploaded file is empty.")
    if len(content) > max_bytes:
        raise DatasetValidationError(
            f"File exceeds maximum allowed size of {max_bytes // (1024 * 1024) or 1} MB."
        )

    ext = Path(filename or "").suffix.lower()
    if ext not in ALLOWED_EXTENSIONS:
        raise DatasetValidationError("Unsupported file type. Allowed formats: CSV, XLSX, JSON.")

    if ext == ".csv":
        df = _read_csv_bytes(content)
        fmt = "csv"
    elif ext == ".xlsx":
        df = _read_xlsx_bytes(content)
        fmt = "xlsx"
    else:
        df = _read_json_bytes(content)
        fmt = "json"

    if df.empty or len(df.columns) == 0:
        raise DatasetValidationError("Dataset contains no rows or columns.")
    if len(df) > max_rows:
        raise DatasetValidationError(
            f"Dataset has {len(df)} rows, exceeding the maximum limit of {max_rows} rows."
        )

    cols, col_warnings = _disambiguate_columns(list(df.columns))
    df.columns = cols
    df = _normalize_dataframe_types(df)
    return df, fmt, col_warnings


def _normalize_dataframe_types(df: pd.DataFrame) -> pd.DataFrame:
    out = df.copy()
    bool_all = BOOL_TRUE | BOOL_FALSE
    for col in out.columns:
        series = out[col]
        if pd.api.types.is_bool_dtype(series) or pd.api.types.is_numeric_dtype(series):
            continue
        if pd.api.types.is_datetime64_any_dtype(series):
            continue

        non_null = series.dropna()
        if non_null.empty:
            continue

        # Fast sample probe avoids expensive full-column regex & date parsing on plain categorical text
        sample = non_null.head(min(len(non_null), 256)).astype(str).str.strip()
        sample_lower = set(sample.str.lower().unique())
        if sample_lower.issubset(bool_all):
            as_str = non_null.astype(str).str.strip()
            if set(as_str.str.lower().unique()).issubset(bool_all):
                lowered = series.astype("string").str.strip().str.lower()
                mapped = pd.Series(pd.NA, index=series.index, dtype="boolean")
                mapped[lowered.isin(BOOL_TRUE)] = True
                mapped[lowered.isin(BOOL_FALSE)] = False
                out[col] = mapped
                continue

        # Try numeric coercion only when sample looks numeric/currency-like
        sample_num = pd.to_numeric(sample.str.replace(r"[$,%\s,]", "", regex=True), errors="coerce")
        if sample_num.notna().mean() >= 0.85:
            as_str = non_null.astype(str).str.strip()
            cleaned_num = as_str.str.replace(r"[$,%\s,]", "", regex=True)
            if pd.to_numeric(cleaned_num, errors="coerce").notna().mean() >= 0.85:
                full_cleaned = series.astype("string").str.strip().str.replace(r"[$,%\s,]", "", regex=True)
                out[col] = pd.to_numeric(full_cleaned, errors="coerce")
                continue

        # Try datetime coercion only when sample looks date-like
        if sample.str.contains(r"[-/T:]", regex=True).mean() >= 0.7:
            sample_dt = pd.to_datetime(sample, errors="coerce", format="mixed")
            if sample_dt.notna().mean() >= 0.85:
                as_str = non_null.astype(str).str.strip()
                dt_try = pd.to_datetime(as_str, errors="coerce", format="mixed")
                if dt_try.notna().mean() >= 0.85:
                    out[col] = pd.to_datetime(series, errors="coerce", format="mixed")
    return out


def _detect_semantic_type(series: pd.Series) -> ColumnSemanticType:
    if pd.api.types.is_bool_dtype(series):
        return "boolean"
    if pd.api.types.is_datetime64_any_dtype(series):
        return "datetime"
    if pd.api.types.is_numeric_dtype(series):
        return "numeric"
    return "categorical"


def _json_safe_scalar(val: Any) -> Any:
    if val is None or pd.isna(val):
        return None
    if isinstance(val, (pd.Timestamp,)):
        return val.isoformat()
    if isinstance(val, (np.integer,)):
        return int(val)
    if isinstance(val, (np.floating, float)):
        f = float(val)
        return None if (math.isnan(f) or math.isinf(f)) else round(f, 6)
    if isinstance(val, (np.bool_, bool)):
        return bool(val)
    return str(val) if not isinstance(val, (str, int)) else val


def profile_dataframe(
    df: pd.DataFrame, initial_warnings: list[str] | None = None
) -> tuple[list[ColumnProfile], DatasetQuality]:
    columns: list[ColumnProfile] = []
    warnings = list(initial_warnings or [])
    suggestions: list[CleaningSuggestion] = []

    total_rows = len(df)
    total_missing = 0
    counts = {"numeric": 0, "categorical": 0, "datetime": 0, "boolean": 0}

    for col in df.columns:
        series = df[col]
        sem_type = _detect_semantic_type(series)
        counts[sem_type] += 1
        null_count = int(series.isna().sum())
        non_null_count = int(total_rows - null_count)
        total_missing += null_count
        null_pct = round((null_count / total_rows) * 100, 2) if total_rows else 0.0
        unique_count = int(series.nunique(dropna=True))

        sample_vals = [_json_safe_scalar(v) for v in series.dropna().head(5).tolist()]
        min_v = max_v = mean_v = median_v = std_v = None

        if sem_type == "numeric" and non_null_count > 0:
            numeric_clean = pd.to_numeric(series, errors="coerce").dropna()
            if not numeric_clean.empty:
                min_v = _json_safe_scalar(numeric_clean.min())
                max_v = _json_safe_scalar(numeric_clean.max())
                mean_v = _json_safe_scalar(numeric_clean.mean())
                median_v = _json_safe_scalar(numeric_clean.median())
                std_v = _json_safe_scalar(numeric_clean.std(ddof=1) if len(numeric_clean) > 1 else 0.0)
        elif sem_type == "datetime" and non_null_count > 0:
            dt_clean = pd.to_datetime(series, errors="coerce").dropna()
            if not dt_clean.empty:
                min_v = dt_clean.min().isoformat()
                max_v = dt_clean.max().isoformat()

        columns.append(
            ColumnProfile(
                name=str(col),
                dtype=str(series.dtype),
                semantic_type=sem_type,
                non_null_count=non_null_count,
                null_count=null_count,
                null_percentage=null_pct,
                unique_count=unique_count,
                sample_values=sample_vals,
                min_value=min_v,
                max_value=max_v,
                mean_value=mean_v,
                median_value=median_v,
                std_value=std_v,
            )
        )

        if null_count > 0:
            action = "fill_missing_median" if sem_type == "numeric" else "fill_missing_mode"
            severity = "high" if null_pct >= 20 else ("warning" if null_pct >= 5 else "info")
            suggestions.append(
                CleaningSuggestion(
                    id=f"clean_null_{col}",
                    action=action,
                    column=str(col),
                    severity=severity,
                    description=(
                        f"Column '{col}' has {null_count} missing values ({null_pct}%). "
                        f"Recommended: {'fill with median' if sem_type == 'numeric' else 'fill with most frequent value'}."
                    ),
                    affected_rows=null_count,
                )
            )

    duplicate_rows = int(df.duplicated().sum())
    if duplicate_rows > 0:
        warnings.append(f"Detected {duplicate_rows} duplicate row(s).")
        suggestions.insert(
            0,
            CleaningSuggestion(
                id="clean_duplicates",
                action="drop_duplicates",
                column=None,
                severity="warning",
                description=f"Remove {duplicate_rows} exact duplicate row(s) to prevent double counting.",
                affected_rows=duplicate_rows,
            ),
        )

    total_cells = max(total_rows * max(len(df.columns), 1), 1)
    completeness = round(((total_cells - total_missing) / total_cells) * 100, 2)

    quality = DatasetQuality(
        completeness_score=completeness,
        total_missing_cells=total_missing,
        duplicate_rows=duplicate_rows,
        numeric_columns=counts["numeric"],
        categorical_columns=counts["categorical"],
        datetime_columns=counts["datetime"],
        boolean_columns=counts["boolean"],
        warnings=warnings,
        suggestions=suggestions,
    )
    return columns, quality


def parse_and_profile_dataset(
    content: bytes,
    filename: str,
    max_bytes: int,
    max_rows: int,
) -> tuple[pd.DataFrame, list[ColumnProfile], DatasetQuality]:
    df, _, col_warnings = load_dataframe_from_bytes(content, filename, max_bytes, max_rows)
    columns, quality = profile_dataframe(df, initial_warnings=col_warnings)
    return df, columns, quality


def apply_cleaning_action(
    df: pd.DataFrame, action: str, column: str | None = None
) -> pd.DataFrame:
    out = df.copy()
    if action == "drop_duplicates":
        return out.drop_duplicates().reset_index(drop=True)
    if action == "drop_missing_rows":
        if column:
            if column not in out.columns:
                raise DatasetValidationError(f"Column '{column}' not found.")
            return out.dropna(subset=[column]).reset_index(drop=True)
        return out.dropna().reset_index(drop=True)
    if action == "fill_missing_median":
        if not column or column not in out.columns:
            raise DatasetValidationError(f"Column '{column}' not found.")
        numeric = pd.to_numeric(out[column], errors="coerce")
        if numeric.dropna().empty:
            raise DatasetValidationError(f"Column '{column}' has no numeric values for median.")
        out[column] = numeric.fillna(float(numeric.median()))
        return out
    if action == "fill_missing_mode":
        if not column or column not in out.columns:
            raise DatasetValidationError(f"Column '{column}' not found.")
        mode_vals = out[column].dropna().mode()
        if mode_vals.empty:
            raise DatasetValidationError(f"Column '{column}' has no non-null values.")
        out[column] = out[column].fillna(mode_vals.iloc[0])
        return out
    raise DatasetValidationError(f"Unsupported cleaning action: {action}")


def get_dataset_preview(
    df: pd.DataFrame, dataset_id: str, page: int = 1, page_size: int = 25
) -> DatasetPreviewResponse:
    total_rows = len(df)
    safe_page_size = max(1, min(page_size, 100))
    total_pages = max(1, math.ceil(total_rows / safe_page_size))
    safe_page = max(1, min(page, total_pages))
    start = (safe_page - 1) * safe_page_size
    end = start + safe_page_size
    slice_df = df.iloc[start:end]

    cols = [str(c) for c in df.columns]
    records = slice_df.to_dict(orient="records")
    rows: list[dict[str, Any]] = [
        {str(col): _json_safe_scalar(rec.get(col)) for col in df.columns}
        for rec in records
    ]

    return DatasetPreviewResponse(
        dataset_id=dataset_id,
        page=safe_page,
        page_size=safe_page_size,
        total_rows=total_rows,
        total_pages=total_pages,
        columns=cols,
        rows=rows,
    )
