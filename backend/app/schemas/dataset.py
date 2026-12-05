from datetime import datetime
from typing import Any, Literal
from pydantic import BaseModel, Field


ColumnSemanticType = Literal["numeric", "categorical", "datetime", "boolean"]


class ColumnProfile(BaseModel):
    name: str
    dtype: str
    semantic_type: ColumnSemanticType
    non_null_count: int
    null_count: int
    null_percentage: float
    unique_count: int
    sample_values: list[Any] = Field(default_factory=list)
    min_value: Any | None = None
    max_value: Any | None = None
    mean_value: float | None = None
    median_value: float | None = None
    std_value: float | None = None


class CleaningSuggestion(BaseModel):
    id: str
    action: Literal["drop_duplicates", "fill_missing_median", "fill_missing_mode", "drop_missing_rows"]
    column: str | None = None
    severity: Literal["info", "warning", "high"]
    description: str
    affected_rows: int


class DatasetQuality(BaseModel):
    completeness_score: float
    total_missing_cells: int
    duplicate_rows: int
    numeric_columns: int
    categorical_columns: int
    datetime_columns: int
    boolean_columns: int
    warnings: list[str] = Field(default_factory=list)
    suggestions: list[CleaningSuggestion] = Field(default_factory=list)


class CleaningEvent(BaseModel):
    id: str
    action: str
    column: str | None = None
    rows_before: int
    rows_after: int
    applied_at: datetime


class DatasetMetadata(BaseModel):
    id: str
    user_id: str
    name: str
    original_filename: str
    file_format: Literal["csv", "xlsx", "json"]
    file_size_bytes: int
    row_count: int
    column_count: int
    columns: list[ColumnProfile]
    quality: DatasetQuality
    cleaning_history: list[CleaningEvent] = Field(default_factory=list)
    created_at: datetime
    updated_at: datetime


class DatasetPreviewResponse(BaseModel):
    dataset_id: str
    page: int
    page_size: int
    total_rows: int
    total_pages: int
    columns: list[str]
    rows: list[dict[str, Any]]


class CleanDatasetRequest(BaseModel):
    action: Literal["drop_duplicates", "fill_missing_median", "fill_missing_mode", "drop_missing_rows", "revert_to_raw"]
    column: str | None = None


class OutlierRecord(BaseModel):
    column: str
    outlier_count: int
    lower_bound: float
    upper_bound: float
    sample_outliers: list[float] = Field(default_factory=list)


class CorrelationPair(BaseModel):
    column_a: str
    column_b: str
    pearson_r: float
    strength: Literal["strong", "moderate", "weak"]


class PeriodComparisonResult(BaseModel):
    date_column: str
    metric_column: str
    current_period: str
    previous_period: str
    current_value: float
    previous_value: float
    pct_change: float | None = None


class DatasetInsightsResponse(BaseModel):
    dataset_id: str
    key_findings: list[str]
    outliers: list[OutlierRecord] = Field(default_factory=list)
    correlations: list[CorrelationPair] = Field(default_factory=list)
    period_comparisons: list[PeriodComparisonResult] = Field(default_factory=list)
    reranked_by_nvidia: bool = False


class DependentDashboardRef(BaseModel):
    id: str
    title: str


class DependentReportRef(BaseModel):
    id: str
    title: str
    export_format: str


class DatasetDependentsResponse(BaseModel):
    dataset_id: str
    dataset_name: str
    dependent_dashboards: list[DependentDashboardRef] = Field(default_factory=list)
    dependent_reports: list[DependentReportRef] = Field(default_factory=list)
