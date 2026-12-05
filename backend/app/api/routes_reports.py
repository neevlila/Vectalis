import uuid

from fastapi import APIRouter, Depends, Query, Response, status
from fastapi.responses import JSONResponse

from app.api.deps import (
    get_current_user,
    get_infra,
    get_job_coordinator,
    get_repo,
    get_storage,
    get_user_token,
    parquet_bytes_to_df,
)
from app.api.routes_datasets import _working_path
from app.core.security import sanitize_filename
from app.engines.analytics_engine import compute_dashboard_payload, compute_dataset_insights
from app.schemas.auth import UserProfile
from app.schemas.job import JobRecord
from app.schemas.report import ExportReportRequest, ReportRecord
from app.services.job_service import JobCoordinator
from app.services.infra_service import InfraService
from app.services.report_service import generate_csv_report, generate_pdf_report, generate_xlsx_report
from app.services.repository import DataRepository
from app.services.storage_service import ObjectStorage

router = APIRouter(prefix="/api/v1/reports", tags=["reports"])

CONTENT_TYPES = {
    "pdf": "application/pdf",
    "xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    "csv": "text/csv; charset=utf-8",
}


@router.get("", response_model=list[ReportRecord])
def list_reports(
    user: UserProfile = Depends(get_current_user),
    repo: DataRepository = Depends(get_repo),
) -> list[ReportRecord]:
    return repo.list_reports(user.id)


@router.post("/export", response_model=ReportRecord | JobRecord, status_code=status.HTTP_201_CREATED)
async def export_report(
    payload: ExportReportRequest,
    async_job: bool = Query(default=False),
    user: UserProfile = Depends(get_current_user),
    user_token: str | None = Depends(get_user_token),
    repo: DataRepository = Depends(get_repo),
    storage: ObjectStorage = Depends(get_storage),
    infra: InfraService = Depends(get_infra),
    coordinator: JobCoordinator = Depends(get_job_coordinator),
):
    await infra.enforce_rate_limit("report", f"user:{user.id}", repo=repo)

    if async_job:
        job = await coordinator.submit_report_export(
            user_id=user.id,
            user_token=user_token,
            dashboard_id=payload.dashboard_id,
            export_format=payload.export_format,
            title=payload.title,
            include_ai_summary=payload.include_ai_summary,
            repo=repo,
            storage=storage,
            parquet_to_df_fn=parquet_bytes_to_df,
        )
        return JSONResponse(status_code=status.HTTP_202_ACCEPTED, content=job.model_dump(mode="json"))

    dash = repo.get_dashboard(user.id, payload.dashboard_id)
    ds_meta, raw_path = repo.get_dataset(user.id, dash.dataset_id)
    w_path = _working_path(raw_path)
    pq_bytes = infra.get_cached_parquet(user.id, w_path)
    if pq_bytes is None:
        pq_bytes = storage.get_bytes(w_path)
        infra.set_cached_parquet(user.id, w_path, pq_bytes)
    df = parquet_bytes_to_df(pq_bytes)

    computed = compute_dashboard_payload(df, ds_meta.columns, dash.spec)
    insights = compute_dataset_insights(ds_meta.id, df, ds_meta.columns)
    report_title = (payload.title or f"{dash.title} Report").strip()[:120]
    summary_text = computed.executive_summary if payload.include_ai_summary else ""

    if payload.export_format == "pdf":
        file_bytes = generate_pdf_report(report_title, dash, computed, insights, summary_text)
    elif payload.export_format == "xlsx":
        file_bytes = generate_xlsx_report(report_title, dash, computed, insights)
    else:
        file_bytes = generate_csv_report(report_title, dash, computed, insights)

    report_id = str(uuid.uuid4())
    storage_path = f"{user.id}/reports/{report_id}.{payload.export_format}"
    storage.put_bytes(storage_path, file_bytes, content_type=CONTENT_TYPES[payload.export_format])

    return repo.create_report(
        report_id=report_id,
        user_id=user.id,
        dashboard_id=dash.id,
        title=report_title,
        export_format=payload.export_format,
        storage_path=storage_path,
        file_size_bytes=len(file_bytes),
        summary_text=summary_text,
        dataset_id=dash.dataset_id,
    )


@router.get("/{report_id}/signed-url")
def get_report_signed_url(
    report_id: str,
    user: UserProfile = Depends(get_current_user),
    repo: DataRepository = Depends(get_repo),
    storage: ObjectStorage = Depends(get_storage),
) -> dict[str, str | None]:
    _, storage_path = repo.get_report(user.id, report_id)
    return {"signed_url": storage.create_signed_url(storage_path, expires_in=300)}


@router.get("/{report_id}/download")
def download_report(
    report_id: str,
    user: UserProfile = Depends(get_current_user),
    repo: DataRepository = Depends(get_repo),
    storage: ObjectStorage = Depends(get_storage),
) -> Response:
    rec, storage_path = repo.get_report(user.id, report_id)
    content = storage.get_bytes(storage_path)
    safe_dl = sanitize_filename(f"{rec.title}.{rec.export_format}")
    return Response(
        content=content,
        media_type=CONTENT_TYPES[rec.export_format],
        headers={"Content-Disposition": f'attachment; filename="{safe_dl}"'},
    )


@router.delete("/{report_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_report(
    report_id: str,
    user: UserProfile = Depends(get_current_user),
    repo: DataRepository = Depends(get_repo),
    storage: ObjectStorage = Depends(get_storage),
) -> None:
    storage_path = repo.delete_report(user.id, report_id)
    try:
        storage.delete(storage_path)
    except Exception:
        pass
