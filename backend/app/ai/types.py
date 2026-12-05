from collections import deque
from dataclasses import dataclass, field
from datetime import datetime, timezone
from threading import Lock
from typing import Any, Literal, Protocol

from pydantic import BaseModel, Field

from app.schemas.dashboard import ChartType, DashboardSpec

TaskType = Literal[
    "dashboard_plan",
    "conversational_analytics",
    "reasoning_benchmark",
    "visual_interpretation",
    "document_parse",
    "embedding",
    "reranking",
    "predictive_ml",
]


class GeminiKpiSchema(BaseModel):
    id: str
    title: str
    column: str
    aggregation: Literal["sum", "avg", "min", "max", "count", "count_distinct", "median"] = "sum"
    format: Literal["number", "currency", "percent"] = "number"
    comparison_date_column: str | None = None


class GeminiChartSchema(BaseModel):
    id: str
    title: str
    chart_type: ChartType
    x_column: str
    y_column: str | None = None
    aggregation: Literal["sum", "avg", "min", "max", "count", "count_distinct", "median"] = "sum"
    time_grain: Literal["day", "week", "month", "quarter", "year"] | None = None
    sort_by: Literal["value", "label"] = "value"
    sort_order: Literal["desc", "asc"] = "desc"
    limit: int = Field(default=12, ge=1, le=200)
    width: int = Field(default=1, ge=1, le=2)
    description: str = ""


class GeminiFilterSchema(BaseModel):
    column: str
    operator: Literal["eq", "in", "gte", "lte", "between"] = "in"
    values: list[str] = Field(default_factory=list)


class StructuredDashboardPlan(BaseModel):
    title: str
    description: str = ""
    date_column: str | None = None
    filter_columns: list[str] = Field(default_factory=list)
    kpis: list[GeminiKpiSchema] = Field(default_factory=list)
    charts: list[GeminiChartSchema] = Field(default_factory=list)
    active_filters: list[GeminiFilterSchema] = Field(default_factory=list)


class ChartPatchSchema(BaseModel):
    target_chart_id: str
    title: str | None = None
    chart_type: ChartType | None = None
    x_column: str | None = None
    y_column: str | None = None
    sort_order: Literal["asc", "desc"] | None = None
    limit: int | None = None


class ConversationalActionSchema(BaseModel):
    intent: Literal["qa", "modify_dashboard"]
    answer: str
    new_title: str | None = None
    add_kpis: list[GeminiKpiSchema] = Field(default_factory=list)
    remove_kpi_ids: list[str] = Field(default_factory=list)
    add_charts: list[GeminiChartSchema] = Field(default_factory=list)
    update_charts: list[ChartPatchSchema] = Field(default_factory=list)
    remove_chart_ids: list[str] = Field(default_factory=list)
    set_filters: list[GeminiFilterSchema] | None = None


@dataclass
class ProviderCallOutcome:
    provider: str
    model: str
    success: bool
    latency_ms: float
    prompt_tokens: int | None = None
    completion_tokens: int | None = None
    error_type: str | None = None
    data: Any = None


@dataclass
class ProviderCapability:
    id: str
    display_name: str
    model: str
    role: str
    supported_tasks: list[TaskType]
    enabled: bool
    configured: bool
    endpoint: str
    deferred: bool = False


class AITelemetryRecord(BaseModel):
    timestamp: str
    task_type: TaskType
    provider: str
    model: str
    latency_ms: float
    success: bool
    fallback_used: bool = False
    prompt_tokens: int | None = None
    completion_tokens: int | None = None
    error_type: str | None = None


class TelemetrySummary(BaseModel):
    total_calls: int
    success_calls: int
    failed_calls: int
    fallback_calls: int
    avg_latency_ms: float
    by_provider: dict[str, dict[str, Any]]
    recent_events: list[AITelemetryRecord]


class TelemetryTracker:
    """Thread-safe ring-buffer tracker for model usage, latency, and fallback rates."""

    def __init__(self, maxlen: int = 200) -> None:
        self._events: deque[AITelemetryRecord] = deque(maxlen=maxlen)
        self._lock = Lock()

    def record(
        self,
        task_type: TaskType,
        provider: str,
        model: str,
        latency_ms: float,
        success: bool,
        fallback_used: bool = False,
        prompt_tokens: int | None = None,
        completion_tokens: int | None = None,
        error_type: str | None = None,
    ) -> None:
        evt = AITelemetryRecord(
            timestamp=datetime.now(timezone.utc).isoformat(),
            task_type=task_type,
            provider=provider,
            model=model,
            latency_ms=round(latency_ms, 2),
            success=success,
            fallback_used=fallback_used,
            prompt_tokens=prompt_tokens,
            completion_tokens=completion_tokens,
            error_type=error_type,
        )
        with self._lock:
            self._events.append(evt)

    def snapshot(self) -> TelemetrySummary:
        with self._lock:
            events = list(self._events)
        total = len(events)
        success_cnt = sum(1 for e in events if e.success)
        fallback_cnt = sum(1 for e in events if e.fallback_used)
        avg_lat = round(sum(e.latency_ms for e in events) / total, 2) if total else 0.0

        by_provider: dict[str, dict[str, Any]] = {}
        for e in events:
            bucket = by_provider.setdefault(
                e.provider,
                {"calls": 0, "success": 0, "failed": 0, "total_latency_ms": 0.0, "tokens": 0},
            )
            bucket["calls"] += 1
            if e.success:
                bucket["success"] += 1
            else:
                bucket["failed"] += 1
            bucket["total_latency_ms"] += e.latency_ms
            bucket["tokens"] += (e.prompt_tokens or 0) + (e.completion_tokens or 0)

        for bucket in by_provider.values():
            calls = bucket["calls"]
            bucket["avg_latency_ms"] = round(bucket.pop("total_latency_ms") / calls, 2) if calls else 0.0

        return TelemetrySummary(
            total_calls=total,
            success_calls=success_cnt,
            failed_calls=total - success_cnt,
            fallback_calls=fallback_cnt,
            avg_latency_ms=avg_lat,
            by_provider=by_provider,
            recent_events=list(reversed(events[-25:])),
        )


class GenerativeProvider(Protocol):
    provider_id: str
    model_name: str
    supported_tasks: list[TaskType]

    def is_available(self) -> bool: ...
    async def plan_dashboard(self, system_prompt: str, user_prompt: str) -> ProviderCallOutcome: ...
    async def answer_or_edit(self, system_prompt: str, user_prompt: str) -> ProviderCallOutcome: ...


def to_dashboard_spec(planned: StructuredDashboardPlan) -> DashboardSpec:
    from app.schemas.dashboard import ChartSpec, DashboardFilterSpec, KpiSpec

    return DashboardSpec(
        title=planned.title[:120],
        description=planned.description[:400],
        date_column=planned.date_column,
        filter_columns=planned.filter_columns,
        kpis=[KpiSpec.model_validate(k.model_dump()) for k in planned.kpis[:8]],
        charts=[
            ChartSpec.model_validate({**c.model_dump(), "width": 2 if c.width == 2 else 1})
            for c in planned.charts[:12]
        ],
        active_filters=[DashboardFilterSchema_to_filter(f) for f in planned.active_filters],
    )


def DashboardFilterSchema_to_filter(f: GeminiFilterSchema):
    from app.schemas.dashboard import DashboardFilterSpec

    return DashboardFilterSpec.model_validate(f.model_dump())
