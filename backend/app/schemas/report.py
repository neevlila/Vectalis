from datetime import datetime
from typing import Literal
from pydantic import BaseModel, Field


class ExportReportRequest(BaseModel):
    dashboard_id: str
    export_format: Literal["pdf", "xlsx", "csv"]
    title: str | None = Field(default=None, max_length=120)
    include_ai_summary: bool = True


class ReportRecord(BaseModel):
    id: str
    user_id: str
    dashboard_id: str
    title: str
    export_format: Literal["pdf", "xlsx", "csv"]
    file_size_bytes: int
    status: Literal["pending", "completed", "failed"]
    summary_text: str = ""
    created_at: datetime
