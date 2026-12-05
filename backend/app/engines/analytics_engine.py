import math
from typing import Any

import duckdb
import numpy as np
import pandas as pd

from app.schemas.dashboard import (
    AggregationType,
    ChartSpec,
    ComputedChart,
    ComputedDashboardPayload,
    ComputedKpi,
    DashboardFilterSpec,
    DashboardSpec,
    FilterOptionSet,
    KpiSpec,
)
from app.schemas.dataset import (
    ColumnProfile,
    CorrelationPair,
    DatasetInsightsResponse,
    OutlierRecord,
    PeriodComparisonResult,
)

AGG_SQL_MAP: dict[AggregationType, str] = {
    "sum": "SUM({col})",
    "avg": "AVG({col})",
    "min": "MIN({col})",
    "max": "MAX({col})",
    "count": "COUNT({col})",
    "count_distinct": "COUNT(DISTINCT {col})",
    "median": "MEDIAN({col})",
}


def _quote_ident(name: str) -> str:
    return '"' + name.replace('"', '""') + '"'


def _format_value(val: float | None, fmt: str) -> str:
    if val is None or math.isnan(val) or math.isinf(val):
        return "—"
    if fmt == "currency":
        if abs(val) >= 1_000_000:
            return f"${val / 1_000_000:,.2f}M"
        return f"${val:,.2f}"
    if fmt == "percent":
        return f"{val:,.1f}%"
    if abs(val) >= 1_000_000:
        return f"{val / 1_000_000:,.2f}M"
    if float(val).is_integer():
        return f"{int(val):,}"
    return f"{val:,.2f}"


def validate_dashboard_spec(
    spec: DashboardSpec, columns: list[ColumnProfile]
) -> DashboardSpec:
    """Independently verify every referenced column and operation against dataset schema."""
    col_map = {c.name: c for c in columns}
    if not col_map:
        raise ValueError("Dataset has no columns.")

    numeric_cols = [c.name for c in columns if c.semantic_type == "numeric"]
    date_cols = [c.name for c in columns if c.semantic_type == "datetime"]

    date_col = spec.date_column if spec.date_column in col_map else (date_cols[0] if date_cols else None)

    filter_cols = [c for c in spec.filter_columns if c in col_map][:6]

    valid_kpis: list[KpiSpec] = []
    for kpi in spec.kpis:
        if kpi.column not in col_map:
            continue
        col_type = col_map[kpi.column].semantic_type
        agg = kpi.aggregation
        if col_type != "numeric" and agg in {"sum", "avg", "median"}:
            agg = "count_distinct" if col_type == "categorical" else "count"
        comp_date = (
            kpi.comparison_date_column
            if kpi.comparison_date_column in col_map and col_map[kpi.comparison_date_column].semantic_type == "datetime"
            else date_col
        )
        valid_kpis.append(
            kpi.model_copy(update={"aggregation": agg, "comparison_date_column": comp_date})
        )

    valid_charts: list[ChartSpec] = []
    for chart in spec.charts:
        if chart.x_column not in col_map:
            if columns:
                chart = chart.model_copy(update={"x_column": columns[0].name})
            else:
                continue
        x_col = chart.x_column
        y_col = chart.y_column if chart.y_column in col_map else None
        agg = chart.aggregation

        if chart.chart_type == "scatter":
            if col_map[x_col].semantic_type != "numeric":
                if numeric_cols:
                    x_col = numeric_cols[0]
            if not y_col or col_map[y_col].semantic_type != "numeric" or y_col == x_col:
                if len(numeric_cols) >= 2:
                    y_col = numeric_cols[1] if x_col == numeric_cols[0] else numeric_cols[0]
                elif len(numeric_cols) == 1:
                    y_col = numeric_cols[0]
                else:
                    y_col = None
        elif chart.chart_type == "histogram":
            if col_map[x_col].semantic_type != "numeric" and numeric_cols:
                x_col = numeric_cols[0]
            y_col = None
        elif chart.chart_type != "table":
            if y_col is None:
                agg = "count"
            elif col_map[y_col].semantic_type != "numeric" and agg in {"sum", "avg", "median"}:
                agg = "count"

        time_grain = chart.time_grain
        if col_map[x_col].semantic_type == "datetime" and time_grain is None:
            time_grain = "month"
        elif col_map[x_col].semantic_type != "datetime":
            time_grain = None

        valid_charts.append(
            chart.model_copy(
                update={
                    "x_column": x_col,
                    "y_column": y_col,
                    "aggregation": agg,
                    "time_grain": time_grain,
                }
            )
        )

    valid_filters = [f for f in spec.active_filters if f.column in col_map]

    return spec.model_copy(
        update={
            "date_column": date_col,
            "filter_columns": filter_cols,
            "kpis": valid_kpis,
            "charts": valid_charts,
            "active_filters": valid_filters,
        }
    )


def _apply_filters(
    df: pd.DataFrame,
    columns: list[ColumnProfile],
    filters: list[DashboardFilterSpec],
    date_column: str | None,
    date_from: str | None,
    date_to: str | None,
) -> pd.DataFrame:
    filtered = df
    col_map = {c.name: c for c in columns}

    for f in filters:
        if f.column not in col_map or not f.values:
            continue
        series = filtered[f.column]
        if f.operator == "eq":
            filtered = filtered[series.astype(str) == str(f.values[0])]
        elif f.operator == "in":
            targets = {str(v) for v in f.values}
            filtered = filtered[series.astype(str).isin(targets)]
        elif f.operator == "gte":
            val = pd.to_numeric(pd.Series([f.values[0]]), errors="coerce").iloc[0]
            if not pd.isna(val):
                filtered = filtered[pd.to_numeric(series, errors="coerce") >= val]
        elif f.operator == "lte":
            val = pd.to_numeric(pd.Series([f.values[0]]), errors="coerce").iloc[0]
            if not pd.isna(val):
                filtered = filtered[pd.to_numeric(series, errors="coerce") <= val]
        elif f.operator == "between" and len(f.values) >= 2:
            lo = pd.to_numeric(pd.Series([f.values[0]]), errors="coerce").iloc[0]
            hi = pd.to_numeric(pd.Series([f.values[1]]), errors="coerce").iloc[0]
            if not pd.isna(lo) and not pd.isna(hi):
                num_s = pd.to_numeric(series, errors="coerce")
                filtered = filtered[(num_s >= lo) & (num_s <= hi)]

    if date_column and date_column in col_map and (date_from or date_to):
        dt_series = pd.to_datetime(filtered[date_column], errors="coerce")
        if date_from:
            dt_from = pd.to_datetime(date_from, errors="coerce")
            if not pd.isna(dt_from):
                filtered = filtered[dt_series >= dt_from]
                dt_series = pd.to_datetime(filtered[date_column], errors="coerce")
        if date_to:
            dt_to = pd.to_datetime(date_to, errors="coerce")
            if not pd.isna(dt_to):
                filtered = filtered[dt_series <= dt_to]

    return filtered


def _compute_kpi(con: duckdb.DuckDBPyConnection, df: pd.DataFrame, kpi: KpiSpec) -> ComputedKpi:
    if df.empty:
        return ComputedKpi(
            id=kpi.id,
            title=kpi.title,
            value=None,
            formatted_value="—",
            format=kpi.format,
            column=kpi.column,
            aggregation=kpi.aggregation,
        )

    col_q = _quote_ident(kpi.column)
    agg_expr = AGG_SQL_MAP[kpi.aggregation].format(col=col_q)
    val_row = con.execute(f"SELECT CAST({agg_expr} AS DOUBLE) FROM dataset").fetchone()
    val = float(val_row[0]) if val_row and val_row[0] is not None else None

    delta_pct = None
    delta_label = None
    if (
        kpi.comparison_date_column
        and kpi.comparison_date_column in df.columns
        and pd.api.types.is_datetime64_any_dtype(df[kpi.comparison_date_column])
    ):
        dcol_q = _quote_ident(kpi.comparison_date_column)
        period_rows = con.execute(
            f"""
            SELECT DATE_TRUNC('month', {dcol_q}) AS period, CAST({agg_expr} AS DOUBLE) AS metric
            FROM dataset
            WHERE {dcol_q} IS NOT NULL
            GROUP BY 1
            ORDER BY 1 DESC
            LIMIT 2
            """
        ).fetchall()
        if len(period_rows) == 2 and period_rows[0][1] is not None and period_rows[1][1] is not None:
            curr_val = float(period_rows[0][1])
            prev_val = float(period_rows[1][1])
            if prev_val != 0:
                delta_pct = round(((curr_val - prev_val) / abs(prev_val)) * 100, 1)
                delta_label = "vs prior period"

    return ComputedKpi(
        id=kpi.id,
        title=kpi.title,
        value=round(val, 4) if val is not None else None,
        formatted_value=_format_value(val, kpi.format),
        format=kpi.format,
        delta_pct=delta_pct,
        delta_label=delta_label,
        column=kpi.column,
        aggregation=kpi.aggregation,
    )


def _compute_chart(
    con: duckdb.DuckDBPyConnection,
    df: pd.DataFrame,
    chart: ChartSpec,
    col_map: dict[str, ColumnProfile],
) -> ComputedChart:
    base = ComputedChart(
        id=chart.id,
        title=chart.title,
        chart_type=chart.chart_type,
        x_column=chart.x_column,
        y_column=chart.y_column,
        aggregation=chart.aggregation,
        width=chart.width,
        bins=chart.bins,
        description=chart.description,
    )
    if df.empty:
        return base

    if chart.chart_type == "table":
        cols = [chart.x_column]
        if chart.y_column and chart.y_column != chart.x_column:
            cols.append(chart.y_column)
        extra = [c for c in df.columns if c not in cols][:4]
        selected_cols = cols + extra
        col_list_sql = ", ".join(_quote_ident(c) for c in selected_cols)
        order_col = _quote_ident(chart.y_column or chart.x_column)
        order_dir = "DESC" if chart.sort_order == "desc" else "ASC"
        rows_raw = con.execute(
            f"SELECT {col_list_sql} FROM dataset ORDER BY {order_col} {order_dir} NULLS LAST LIMIT {int(chart.limit)}"
        ).fetchall()
        formatted_rows = []
        for r in rows_raw:
            row_dict = {}
            for idx, cname in enumerate(selected_cols):
                v = r[idx]
                row_dict[cname] = v.isoformat() if hasattr(v, "isoformat") else v
            formatted_rows.append(row_dict)
        return base.model_copy(
            update={"columns": selected_cols, "rows": formatted_rows, "total_points": len(formatted_rows)}
        )

    if chart.chart_type == "histogram":
        x_prof = col_map.get(chart.x_column)
        if not x_prof or x_prof.semantic_type != "numeric":
            return base.model_copy(
                update={"validation_error": "Histogram requires a numerical column. Select a numeric column to display frequency bins."}
            )
        series = pd.to_numeric(df[chart.x_column], errors="coerce").dropna()
        if series.empty:
            return base.model_copy(
                update={"validation_error": f"No valid numeric values found in '{chart.x_column}' for the active filters."}
            )
        arr = series.to_numpy()
        if float(arr.min()) == float(arr.max()):
            val = float(arr[0])
            return base.model_copy(
                update={
                    "categories": [f"{val:,.2f}"],
                    "series": [{"name": "Frequency", "data": [int(len(arr))]}],
                    "total_points": 1,
                }
            )
        bin_count = max(4, min(int(chart.bins), 30))
        counts, bin_edges = np.histogram(arr, bins=bin_count)
        categories = [
            f"{bin_edges[i]:,.1f}–{bin_edges[i + 1]:,.1f}" for i in range(len(counts))
        ]
        values = [int(c) for c in counts]
        return base.model_copy(
            update={
                "categories": categories,
                "series": [{"name": "Frequency", "data": values}],
                "total_points": len(categories),
            }
        )

    if chart.chart_type == "scatter":
        x_prof = col_map.get(chart.x_column)
        y_prof = col_map.get(chart.y_column) if chart.y_column else None
        if not x_prof or x_prof.semantic_type != "numeric" or not y_prof or y_prof.semantic_type != "numeric":
            return base.model_copy(
                update={"validation_error": "Scatter plot requires valid numerical X and Y columns."}
            )
        xq = _quote_ident(chart.x_column)
        yq = _quote_ident(chart.y_column)
        pts = con.execute(
            f"""
            SELECT TRY_CAST({xq} AS DOUBLE) AS xv, TRY_CAST({yq} AS DOUBLE) AS yv
            FROM dataset
            WHERE TRY_CAST({xq} AS DOUBLE) IS NOT NULL
              AND TRY_CAST({yq} AS DOUBLE) IS NOT NULL
            LIMIT 500
            """
        ).fetchall()
        data = [[round(float(x), 4), round(float(y), 4)] for x, y in pts]
        return base.model_copy(
            update={
                "series": [{"name": f"{chart.x_column} vs {chart.y_column}", "data": data}],
                "total_points": len(data),
            }
        )

    # Categorical / Time-series grouped aggregation
    xq = _quote_ident(chart.x_column)
    if chart.y_column and chart.aggregation != "count":
        yq = _quote_ident(chart.y_column)
        agg_expr = AGG_SQL_MAP[chart.aggregation].format(col=yq)
    else:
        agg_expr = "COUNT(*)"

    if chart.time_grain and pd.api.types.is_datetime64_any_dtype(df[chart.x_column]):
        grain = chart.time_grain
        dim_expr = f"DATE_TRUNC('{grain}', {xq})"
        is_time = True
    else:
        dim_expr = f"COALESCE(CAST({xq} AS VARCHAR), 'Unknown')"
        is_time = False

    order_col = "1" if chart.sort_by == "label" or is_time else "2"
    order_dir = "ASC" if (chart.sort_order == "asc" or is_time) else "DESC"

    rows = con.execute(
        f"""
        SELECT {dim_expr} AS dim, CAST({agg_expr} AS DOUBLE) AS metric
        FROM dataset
        WHERE {xq} IS NOT NULL
        GROUP BY 1
        ORDER BY {order_col} {order_dir}
        LIMIT {int(chart.limit)}
        """
    ).fetchall()

    categories: list[str] = []
    values: list[float] = []
    for dim, metric in rows:
        if hasattr(dim, "strftime"):
            label = dim.strftime("%Y-%m-%d") if chart.time_grain == "day" else dim.strftime("%Y-%m")
        else:
            label = str(dim)
        categories.append(label)
        values.append(round(float(metric), 4) if metric is not None else 0.0)

    series_name = chart.y_column or "Count"
    return base.model_copy(
        update={
            "categories": categories,
            "series": [{"name": series_name, "data": values}],
            "total_points": len(categories),
        }
    )


def compute_dashboard_payload(
    df: pd.DataFrame,
    columns: list[ColumnProfile],
    spec: DashboardSpec,
    override_filters: list[DashboardFilterSpec] | None = None,
    date_from: str | None = None,
    date_to: str | None = None,
) -> ComputedDashboardPayload:
    validated_spec = validate_dashboard_spec(spec, columns)
    active_filters = override_filters if override_filters is not None else validated_spec.active_filters
    filtered_df = _apply_filters(
        df, columns, active_filters, validated_spec.date_column, date_from, date_to
    )

    # Filter options built from full dataset so users can switch values freely
    col_map = {c.name: c for c in columns}
    filter_options: list[FilterOptionSet] = []
    for fcol in validated_spec.filter_columns:
        if fcol not in col_map:
            continue
        cprof = col_map[fcol]
        if cprof.semantic_type in {"categorical", "boolean"}:
            unique_vals = [str(v) for v in df[fcol].dropna().unique()[:50]]
            filter_options.append(
                FilterOptionSet(column=fcol, semantic_type=cprof.semantic_type, values=sorted(unique_vals))
            )
        elif cprof.semantic_type in {"numeric", "datetime"}:
            filter_options.append(
                FilterOptionSet(
                    column=fcol,
                    semantic_type=cprof.semantic_type,
                    min_value=cprof.min_value,
                    max_value=cprof.max_value,
                )
            )

    con = duckdb.connect(database=":memory:")
    try:
        con.register("dataset", filtered_df)
        kpis = [_compute_kpi(con, filtered_df, k) for k in validated_spec.kpis]
        charts = [_compute_chart(con, filtered_df, c, col_map) for c in validated_spec.charts]
    finally:
        con.close()

    summary_parts = [f"Analyzed {len(filtered_df):,} of {len(df):,} rows."]
    for k in kpis[:3]:
        delta_str = f" ({k.delta_pct:+.1f}% {k.delta_label})" if k.delta_pct is not None else ""
        summary_parts.append(f"{k.title}: {k.formatted_value}{delta_str}.")

    return ComputedDashboardPayload(
        kpis=kpis,
        charts=charts,
        filter_options=filter_options,
        filtered_row_count=len(filtered_df),
        total_row_count=len(df),
        executive_summary=" ".join(summary_parts),
    )


def compute_dataset_insights(
    dataset_id: str, df: pd.DataFrame, columns: list[ColumnProfile]
) -> DatasetInsightsResponse:
    findings: list[str] = []
    outliers: list[OutlierRecord] = []
    correlations: list[CorrelationPair] = []
    period_comparisons: list[PeriodComparisonResult] = []

    numeric_cols = [c.name for c in columns if c.semantic_type == "numeric"]
    cat_cols = [c.name for c in columns if c.semantic_type == "categorical"]
    date_cols = [c.name for c in columns if c.semantic_type == "datetime"]

    # 1. Outlier detection via IQR
    for ncol in numeric_cols[:6]:
        s = pd.to_numeric(df[ncol], errors="coerce").dropna()
        if len(s) < 4:
            continue
        q1 = float(s.quantile(0.25))
        q3 = float(s.quantile(0.75))
        iqr = q3 - q1
        if iqr <= 0:
            continue
        lo = q1 - 1.5 * iqr
        hi = q3 + 1.5 * iqr
        out_vals = s[(s < lo) | (s > hi)]
        if not out_vals.empty:
            outliers.append(
                OutlierRecord(
                    column=ncol,
                    outlier_count=int(len(out_vals)),
                    lower_bound=round(lo, 2),
                    upper_bound=round(hi, 2),
                    sample_outliers=[round(float(v), 2) for v in out_vals.head(5).tolist()],
                )
            )
            findings.append(
                f"Outlier alert: '{ncol}' contains {len(out_vals)} statistical outlier(s) outside [{lo:,.2f}, {hi:,.2f}]."
            )

    # 2. Pearson correlation pairs
    if len(numeric_cols) >= 2:
        corr_df = df[numeric_cols[:8]].apply(pd.to_numeric, errors="coerce").corr()
        for i, col_a in enumerate(corr_df.columns):
            for col_b in corr_df.columns[i + 1 :]:
                r = corr_df.loc[col_a, col_b]
                if pd.isna(r):
                    continue
                r_val = round(float(r), 3)
                abs_r = abs(r_val)
                if abs_r >= 0.4:
                    strength = "strong" if abs_r >= 0.7 else "moderate"
                    correlations.append(
                        CorrelationPair(
                            column_a=str(col_a),
                            column_b=str(col_b),
                            pearson_r=r_val,
                            strength=strength,
                        )
                    )
                    findings.append(
                        f"{strength.capitalize()} correlation (r = {r_val:+.2f}) observed between '{col_a}' and '{col_b}' (correlation does not imply causation)."
                    )

    # 3. Period-over-period comparisons
    if date_cols and numeric_cols:
        dcol = date_cols[0]
        dt_series = pd.to_datetime(df[dcol], errors="coerce")
        valid_df = df[dt_series.notna()].copy()
        if not valid_df.empty:
            valid_df["_period"] = dt_series[dt_series.notna()].dt.to_period("M").astype(str)
            for ncol in numeric_cols[:3]:
                grouped = valid_df.groupby("_period")[ncol].sum().sort_index()
                if len(grouped) >= 2:
                    prev_p, curr_p = grouped.index[-2], grouped.index[-1]
                    prev_v, curr_v = float(grouped.iloc[-2]), float(grouped.iloc[-1])
                    pct = round(((curr_v - prev_v) / abs(prev_v)) * 100, 1) if prev_v != 0 else None
                    period_comparisons.append(
                        PeriodComparisonResult(
                            date_column=dcol,
                            metric_column=ncol,
                            current_period=str(curr_p),
                            previous_period=str(prev_p),
                            current_value=round(curr_v, 2),
                            previous_value=round(prev_v, 2),
                            pct_change=pct,
                        )
                    )
                    if pct is not None:
                        direction = "increased" if pct >= 0 else "decreased"
                        findings.append(
                            f"'{ncol}' {direction} by {abs(pct):.1f}% from {prev_p} ({prev_v:,.2f}) to {curr_p} ({curr_v:,.2f})."
                        )

    # 4. Top performer summary
    if cat_cols and numeric_cols:
        ccol, ncol = cat_cols[0], numeric_cols[0]
        top_grp = df.groupby(ccol, dropna=True)[ncol].sum().sort_values(ascending=False)
        if not top_grp.empty:
            top_name, top_val = str(top_grp.index[0]), float(top_grp.iloc[0])
            findings.append(
                f"Top '{ccol}' by total '{ncol}' is '{top_name}' at {top_val:,.2f}."
            )

    if not findings:
        findings.append(f"Dataset profiled across {len(df):,} rows and {len(columns)} columns.")

    return DatasetInsightsResponse(
        dataset_id=dataset_id,
        key_findings=findings,
        outliers=outliers,
        correlations=correlations,
        period_comparisons=period_comparisons,
    )
