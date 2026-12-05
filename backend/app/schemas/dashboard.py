from datetime import datetime
from typing import Any, Literal
from pydantic import BaseModel, Field


AggregationType = Literal["sum", "avg", "min", "max", "count", "count_distinct", "median"]
ChartType = Literal["bar", "line", "area", "pie", "donut", "scatter", "histogram", "table"]
SortOrder = Literal["desc", "asc"]
TimeGrain = Literal["day", "week", "month", "quarter", "year"]
ValueFormat = Literal["number", "currency", "percent"]


class KpiSpec(BaseModel):
    id: str
    title: str = Field(max_length=80)
    column: str
    aggregation: AggregationType = "sum"
    format: ValueFormat = "number"
    comparison_date_column: str | None = None


class ChartSpec(BaseModel):
    id: str
    title: str = Field(max_length=100)
    chart_type: ChartType
    x_column: str
    y_column: str | None = None
    aggregation: AggregationType = "sum"
    time_grain: TimeGrain | None = None
    sort_by: Literal["value", "label"] = "value"
    sort_order: SortOrder = "desc"
    limit: int = Field(default=12, ge=1, le=200)
    bins: int = Field(default=10, ge=4, le=30)
    width: Literal[1, 2] = 1  # 1 = half-width, 2 = full-width in 2-col studio grid
    description: str = ""


class DashboardFilterSpec(BaseModel):
    column: str
    operator: Literal["eq", "in", "gte", "lte", "between"] = "in"
    values: list[Any] = Field(default_factory=list)


class DashboardSpec(BaseModel):
    title: str = Field(min_length=1, max_length=120)
    description: str = Field(default="", max_length=400)
    date_column: str | None = None
    filter_columns: list[str] = Field(default_factory=list)
    kpis: list[KpiSpec] = Field(default_factory=list, max_length=8)
    charts: list[ChartSpec] = Field(default_factory=list, max_length=12)
    active_filters: list[DashboardFilterSpec] = Field(default_factory=list)


class ComputedKpi(BaseModel):
    id: str
    title: str
    value: float | None
    formatted_value: str
    format: ValueFormat
    delta_pct: float | None = None
    delta_label: str | None = None
    column: str
    aggregation: AggregationType


class ComputedChart(BaseModel):
    id: str
    title: str
    chart_type: ChartType
    x_column: str
    y_column: str | None
    aggregation: AggregationType
    width: Literal[1, 2] = 1
    description: str = ""
    categories: list[str] = Field(default_factory=list)
    series: list[dict[str, Any]] = Field(default_factory=list)
    rows: list[dict[str, Any]] = Field(default_factory=list)
    columns: list[str] = Field(default_factory=list)
    total_points: int = 0
    bins: int = 10
    validation_error: str | None = None


class FilterOptionSet(BaseModel):
    column: str
    semantic_type: str
    values: list[Any] = Field(default_factory=list)
    min_value: Any | None = None
    max_value: Any | None = None


class ComputedDashboardPayload(BaseModel):
    kpis: list[ComputedKpi]
    charts: list[ComputedChart]
    filter_options: list[FilterOptionSet] = Field(default_factory=list)
    filtered_row_count: int
    total_row_count: int
    executive_summary: str = ""


class DashboardRecord(BaseModel):
    id: str
    user_id: str
    dataset_id: str
    title: str
    description: str
    spec: DashboardSpec
    current_version: int
    created_at: datetime
    updated_at: datetime


class DashboardWithDataResponse(BaseModel):
    dashboard: DashboardRecord
    data: ComputedDashboardPayload
    ai_mode: str = "deterministic_fallback"


class GenerateDashboardRequest(BaseModel):
    dataset_id: str
    prompt: str = Field(min_length=3, max_length=1000)


class CreateDashboardRequest(BaseModel):
    dataset_id: str
    spec: DashboardSpec


class UpdateDashboardRequest(BaseModel):
    title: str | None = Field(default=None, min_length=1, max_length=120)
    description: str | None = Field(default=None, max_length=400)
    spec: DashboardSpec | None = None
    change_summary: str = Field(default="Updated dashboard layout", max_length=200)


class QueryDashboardRequest(BaseModel):
    filters: list[DashboardFilterSpec] = Field(default_factory=list)
    date_from: str | None = None
    date_to: str | None = None


class DashboardVersionRecord(BaseModel):
    id: str
    dashboard_id: str
    version_number: int
    change_summary: str
    spec: DashboardSpec
    created_at: datetime
