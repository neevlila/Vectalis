from datetime import datetime
from typing import Any, Literal
from pydantic import BaseModel, Field

from app.schemas.dashboard import ComputedDashboardPayload, DashboardSpec


class AskAIRequest(BaseModel):
    dashboard_id: str
    question: str = Field(min_length=2, max_length=1500)


class AIMessageRecord(BaseModel):
    id: str
    role: Literal["user", "assistant"]
    content: str
    metadata: dict[str, Any] = Field(default_factory=dict)
    created_at: datetime


class AskAIResponse(BaseModel):
    answer: str
    intent: Literal["qa", "modify_dashboard"]
    dashboard_updated: bool = False
    updated_spec: DashboardSpec | None = None
    updated_data: ComputedDashboardPayload | None = None
    supporting_facts: list[str] = Field(default_factory=list)
    ai_provider: str = "deterministic_fallback"
    embedded_by_nvidia: bool = False
    reranked_by_nvidia: bool = False
    messages: list[AIMessageRecord] = Field(default_factory=list)


class BenchmarkRequest(BaseModel):
    dataset_id: str
    prompt: str = Field(min_length=3, max_length=1000)


class BenchmarkEntry(BaseModel):
    provider: str
    model: str
    available: bool
    success: bool
    latency_ms: float
    valid_spec: bool
    kpi_count: int = 0
    chart_count: int = 0
    prompt_tokens: int | None = None
    completion_tokens: int | None = None
    error_type: str | None = None


class BenchmarkResponse(BaseModel):
    dataset_id: str
    results: list[BenchmarkEntry]


class VisualAnalysisResponse(BaseModel):
    supported: bool
    provider: str
    model: str
    analysis: str = ""
    latency_ms: float = 0.0
    error_type: str | None = None


class DocumentParseResponse(BaseModel):
    used_provider: bool
    model: str = ""
    extracted_markdown: str = ""
    tables_detected: int = 0
    latency_ms: float = 0.0
    reason: str | None = None
    warnings: list[str] = Field(default_factory=list)
