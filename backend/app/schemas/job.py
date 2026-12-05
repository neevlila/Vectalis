from datetime import datetime
from typing import Any, Literal

from pydantic import BaseModel, Field

JobStatus = Literal["pending", "queued", "processing", "completed", "failed", "cancelled"]
JobType = Literal["dataset_import", "dashboard_generate", "report_export"]


class JobRecord(BaseModel):
    id: str
    user_id: str
    job_type: JobType
    status: JobStatus = "queued"
    progress: int = Field(default=0, ge=0, le=100)
    stage_id: str = "queued"
    stage_label: str = "Queued for processing"
    related_dataset_id: str | None = None
    related_dashboard_id: str | None = None
    related_report_id: str | None = None
    result_metadata: dict[str, Any] = Field(default_factory=dict)
    safe_error_message: str | None = None
    retry_count: int = 0
    worker_id: str | None = None
    lease_expires_at: datetime | None = None
    created_at: datetime
    started_at: datetime | None = None
    completed_at: datetime | None = None
