import asyncio
import hashlib
import logging
import uuid
from datetime import datetime, timezone
from typing import Any

from fastapi import HTTPException, status

from app.ai.orchestrator import AIOrchestrator
from app.core.config import Settings
from app.core.security import sanitize_filename
from app.engines.analytics_engine import compute_dashboard_payload, compute_dataset_insights
from app.engines.ingestion_engine import (
    DatasetValidationError,
    load_dataframe_from_bytes,
    profile_dataframe,
)
from app.schemas.job import JobRecord
from app.services.gemini_service import GeminiService
from app.services.infra_service import InfraService
from app.services.observability_service import observability
from app.services.report_service import generate_csv_report, generate_pdf_report, generate_xlsx_report
from app.services.repository import DataRepository, SupabaseRepository
from app.services.storage_service import ObjectStorage, SupabaseObjectStorage

logger = logging.getLogger("vectalis.jobs")

REPORT_CONTENT_TYPES = {
    "pdf": "application/pdf",
    "xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    "csv": "text/csv; charset=utf-8",
}


class PermanentJobError(Exception):
    """Error that should not be retried (validation, permission, not-found)."""


def _now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def _safe_err(exc: Exception) -> str:
    if isinstance(exc, HTTPException):
        return str(exc.detail)[:240]
    if isinstance(exc, (DatasetValidationError, PermanentJobError)):
        return str(exc)[:240]
    return "Background job failed due to a processing error. Please retry."


def _bind_scope(
    repo: DataRepository, storage: ObjectStorage, user_token: str | None
) -> tuple[DataRepository, ObjectStorage]:
    scoped_repo = (
        repo.with_user_token(user_token)
        if isinstance(repo, SupabaseRepository) and user_token
        else repo
    )
    scoped_storage = (
        storage.with_user_token(user_token)
        if isinstance(storage, SupabaseObjectStorage) and user_token
        else storage
    )
    return scoped_repo, scoped_storage


async def execute_dataset_import_job(
    *,
    job_id: str,
    user_id: str,
    dataset_id: str,
    raw_storage_path: str,
    display_name: str,
    original_filename: str,
    fmt: str,
    file_size_bytes: int,
    settings: Settings,
    repo: DataRepository,
    storage: ObjectStorage,
    infra: InfraService,
    df_to_parquet_fn,
    user_token: str | None = None,
) -> None:
    scoped_repo, scoped_storage = _bind_scope(repo, storage, user_token)

    def _stage(pct: int, stage_id: str, label: str, **extra: Any) -> None:
        patch: dict[str, Any] = {
            "status_val": "processing",
            "progress": pct,
            "stage_id": stage_id,
            "stage_label": label,
        }
        patch.update(extra)
        scoped_repo.update_job(user_id, job_id, **patch)

    try:
        current = scoped_repo.get_job(user_id, job_id)
        if current.status == "cancelled":
            return

        _stage(10, "reading_file", "Reading the uploaded file", started_at=_now_iso())
        raw_bytes = await asyncio.to_thread(scoped_storage.get_bytes, raw_storage_path)

        _stage(28, "detecting_types", "Detecting columns and data types")
        df, _, col_warnings = await asyncio.to_thread(
            load_dataframe_from_bytes,
            raw_bytes,
            original_filename,
            settings.max_upload_bytes,
            settings.MAX_DATASET_ROWS,
        )

        _stage(46, "analyzing_rows", f"Analyzing {len(df):,} rows and {len(df.columns)} columns")
        await asyncio.sleep(0)

        _stage(64, "checking_missing", "Checking missing values and duplicate rows")
        columns, quality = await asyncio.to_thread(profile_dataframe, df, col_warnings)

        _stage(80, "profiling_dataset", "Encoding analytical Parquet cache")
        working_path = f"{raw_storage_path.rsplit('/', 1)[0]}/working.parquet"
        parquet_bytes = await asyncio.to_thread(df_to_parquet_fn, df)
        await asyncio.to_thread(
            scoped_storage.put_bytes,
            working_path,
            parquet_bytes,
            "application/octet-stream",
        )
        infra.set_cached_parquet(user_id, working_path, parquet_bytes)

        _stage(92, "saving_results", "Saving dataset profile and metadata")
        # Idempotency guard: if dataset already created on prior attempt, reuse it
        try:
            existing_meta, _ = scoped_repo.get_dataset(user_id, dataset_id)
            created = existing_meta
        except HTTPException:
            created = scoped_repo.create_dataset(
                dataset_id=dataset_id,
                user_id=user_id,
                name=display_name,
                original_filename=original_filename,
                file_format=fmt,
                file_size_bytes=file_size_bytes,
                storage_path=raw_storage_path,
                row_count=len(df),
                column_count=len(columns),
                columns=columns,
                quality=quality,
            )

        await infra.invalidate_dataset(user_id, created.id)
        scoped_repo.update_job(
            user_id,
            job_id,
            status_val="completed",
            progress=100,
            stage_id="saving_results",
            stage_label="Dataset ready for exploration",
            related_dataset_id=created.id,
            result_metadata={
                "dataset_id": created.id,
                "row_count": created.row_count,
                "column_count": created.column_count,
            },
            completed_at=_now_iso(),
        )
        observability.record_job_event("completed")
    except (DatasetValidationError, HTTPException) as exc:
        observability.record_job_event("failed")
        try:
            await asyncio.to_thread(scoped_storage.delete, raw_storage_path)
        except Exception:
            pass
        scoped_repo.update_job(
            user_id,
            job_id,
            status_val="failed",
            stage_id="failed",
            stage_label="Dataset validation failed",
            safe_error_message=_safe_err(exc),
            completed_at=_now_iso(),
        )
        raise PermanentJobError(str(exc)) from exc
    except Exception as exc:
        observability.record_job_event("failed")
        scoped_repo.update_job(
            user_id,
            job_id,
            status_val="failed",
            stage_id="failed",
            stage_label="Dataset processing failed",
            safe_error_message=_safe_err(exc),
            completed_at=_now_iso(),
        )
        raise


async def execute_dashboard_generate_job(
    *,
    job_id: str,
    user_id: str,
    dataset_id: str,
    prompt: str,
    settings: Settings,
    repo: DataRepository,
    storage: ObjectStorage,
    infra: InfraService,
    parquet_to_df_fn,
    user_token: str | None = None,
) -> None:
    scoped_repo, scoped_storage = _bind_scope(repo, storage, user_token)

    try:
        current = scoped_repo.get_job(user_id, job_id)
        if current.status == "cancelled":
            return

        scoped_repo.update_job(
            user_id,
            job_id,
            status_val="processing",
            progress=10,
            stage_id="understanding_request",
            stage_label="Understanding your analytical request",
            started_at=_now_iso(),
        )
        ds_meta, raw_path = scoped_repo.get_dataset(user_id, dataset_id)
        working_path = f"{raw_path.rsplit('/', 1)[0]}/working.parquet"

        scoped_repo.update_job(
            user_id,
            job_id,
            progress=25,
            stage_id="inspecting_columns",
            stage_label=f"Inspecting {ds_meta.column_count} dataset columns",
        )
        pq_bytes = infra.get_cached_parquet(user_id, working_path)
        if pq_bytes is None:
            pq_bytes = await asyncio.to_thread(scoped_storage.get_bytes, working_path)
            infra.set_cached_parquet(user_id, working_path, pq_bytes)
        df = await asyncio.to_thread(parquet_to_df_fn, pq_bytes)

        scoped_repo.update_job(
            user_id,
            job_id,
            progress=45,
            stage_id="identifying_metrics",
            stage_label="Identifying key metrics and dimensions",
        )
        gemini = GeminiService(settings, AIOrchestrator(settings))

        scoped_repo.update_job(
            user_id,
            job_id,
            progress=65,
            stage_id="planning_visuals",
            stage_label="Planning KPIs and interactive visualizations",
        )
        spec, ai_mode = await asyncio.wait_for(
            gemini.plan_dashboard(prompt, ds_meta.columns, ds_meta.quality),
            timeout=max(15, settings.JOB_TIMEOUT_SECONDS - 15),
        )

        scoped_repo.update_job(
            user_id,
            job_id,
            progress=82,
            stage_id="generating_config",
            stage_label="Saving dashboard specification",
        )
        record = scoped_repo.create_dashboard(
            user_id=user_id,
            dataset_id=ds_meta.id,
            title=spec.title,
            description=spec.description,
            spec=spec,
        )

        scoped_repo.update_job(
            user_id,
            job_id,
            progress=94,
            stage_id="rendering_dashboard",
            stage_label="Computing initial KPIs and charts",
            related_dashboard_id=record.id,
        )
        computed = await asyncio.to_thread(compute_dashboard_payload, df, ds_meta.columns, spec)
        await infra.invalidate_dashboard(user_id, record.id)
        await infra.set_json(
            infra.user_key(user_id, "dash", record.id, "full", str(record.current_version)),
            {"dashboard": record.model_dump(mode="json"), "data": computed.model_dump(mode="json"), "ai_mode": ai_mode},
            ttl_seconds=settings.CACHE_TTL_COMPUTE_SECONDS,
        )

        scoped_repo.update_job(
            user_id,
            job_id,
            status_val="completed",
            progress=100,
            stage_id="rendering_dashboard",
            stage_label="Dashboard ready",
            related_dashboard_id=record.id,
            result_metadata={"dashboard_id": record.id, "ai_mode": ai_mode},
            completed_at=_now_iso(),
        )
        observability.record_job_event("completed")
    except HTTPException as exc:
        observability.record_job_event("failed")
        scoped_repo.update_job(
            user_id,
            job_id,
            status_val="failed",
            stage_id="failed",
            stage_label="Dashboard generation failed",
            safe_error_message=_safe_err(exc),
            completed_at=_now_iso(),
        )
        raise PermanentJobError(str(exc)) from exc
    except Exception as exc:
        observability.record_job_event("failed")
        scoped_repo.update_job(
            user_id,
            job_id,
            status_val="failed",
            stage_id="failed",
            stage_label="Dashboard generation failed",
            safe_error_message=_safe_err(exc),
            completed_at=_now_iso(),
        )
        raise


async def execute_report_export_job(
    *,
    job_id: str,
    user_id: str,
    dashboard_id: str,
    export_format: str,
    title: str | None,
    include_ai_summary: bool,
    settings: Settings,
    repo: DataRepository,
    storage: ObjectStorage,
    parquet_to_df_fn,
    user_token: str | None = None,
) -> None:
    scoped_repo, scoped_storage = _bind_scope(repo, storage, user_token)

    try:
        current = scoped_repo.get_job(user_id, job_id)
        if current.status == "cancelled":
            return

        scoped_repo.update_job(
            user_id,
            job_id,
            status_val="processing",
            progress=12,
            stage_id="preparing_report",
            stage_label="Preparing report specification",
            started_at=_now_iso(),
        )
        dash = scoped_repo.get_dashboard(user_id, dashboard_id)
        ds_meta, raw_path = scoped_repo.get_dataset(user_id, dash.dataset_id)
        working_path = f"{raw_path.rsplit('/', 1)[0]}/working.parquet"

        scoped_repo.update_job(
            user_id,
            job_id,
            progress=32,
            stage_id="collecting_data",
            stage_label="Collecting computed dashboard metrics and insights",
        )
        df = await asyncio.to_thread(parquet_to_df_fn, scoped_storage.get_bytes(working_path))
        computed = await asyncio.to_thread(compute_dashboard_payload, df, ds_meta.columns, dash.spec)
        insights = await asyncio.to_thread(compute_dataset_insights, ds_meta.id, df, ds_meta.columns)
        report_title = (title or f"{dash.title} Report").strip()[:120]
        summary_text = computed.executive_summary if include_ai_summary else ""

        scoped_repo.update_job(
            user_id,
            job_id,
            progress=60,
            stage_id="generating_export",
            stage_label=f"Rendering {export_format.upper()} report document",
        )
        if export_format == "pdf":
            file_bytes = await asyncio.to_thread(
                generate_pdf_report, report_title, dash, computed, insights, summary_text
            )
        elif export_format == "xlsx":
            file_bytes = await asyncio.to_thread(
                generate_xlsx_report, report_title, dash, computed, insights
            )
        else:
            file_bytes = await asyncio.to_thread(
                generate_csv_report, report_title, dash, computed, insights
            )

        scoped_repo.update_job(
            user_id,
            job_id,
            progress=84,
            stage_id="saving_file",
            stage_label="Uploading report to secure storage",
        )
        report_id = str(uuid.uuid4())
        storage_path = f"{user_id}/reports/{report_id}.{export_format}"
        await asyncio.to_thread(
            scoped_storage.put_bytes,
            storage_path,
            file_bytes,
            REPORT_CONTENT_TYPES[export_format],
        )
        rec = scoped_repo.create_report(
            report_id=report_id,
            user_id=user_id,
            dashboard_id=dash.id,
            title=report_title,
            export_format=export_format,
            storage_path=storage_path,
            file_size_bytes=len(file_bytes),
            summary_text=summary_text,
            dataset_id=dash.dataset_id,
        )

        scoped_repo.update_job(
            user_id,
            job_id,
            status_val="completed",
            progress=100,
            stage_id="ready_download",
            stage_label="Report ready for download",
            related_report_id=rec.id,
            result_metadata={"report_id": rec.id, "title": rec.title, "export_format": rec.export_format},
            completed_at=_now_iso(),
        )
        observability.record_job_event("completed")
    except HTTPException as exc:
        observability.record_job_event("failed")
        scoped_repo.update_job(
            user_id,
            job_id,
            status_val="failed",
            stage_id="failed",
            stage_label="Report export failed",
            safe_error_message=_safe_err(exc),
            completed_at=_now_iso(),
        )
        raise PermanentJobError(str(exc)) from exc
    except Exception as exc:
        observability.record_job_event("failed")
        scoped_repo.update_job(
            user_id,
            job_id,
            status_val="failed",
            stage_id="failed",
            stage_label="Report export failed",
            safe_error_message=_safe_err(exc),
            completed_at=_now_iso(),
        )
        raise


class JobCoordinator:
    """Dispatches durable Supabase/SQLite background jobs with atomic claiming, leases, and concurrency caps."""

    def __init__(self, settings: Settings, infra: InfraService) -> None:
        self.settings = settings
        self.infra = infra
        self._worker_id = f"api-worker-{uuid.uuid4().hex[:8]}"
        self._semaphore = asyncio.Semaphore(settings.WORKER_MAX_CONCURRENCY)
        self._tasks: set[asyncio.Task[Any]] = set()

    @staticmethod
    def build_idempotency_key(*parts: str) -> str:
        return hashlib.sha256("|".join(parts).encode("utf-8")).hexdigest()[:32]

    def _check_user_concurrency(self, repo: DataRepository, user_id: str) -> None:
        try:
            repo.reclaim_expired_jobs(user_id)
        except Exception as exc:
            logger.debug("reclaim_expired_jobs skipped (%s)", type(exc).__name__)
        active = repo.count_active_jobs(user_id)
        if active >= self.settings.JOB_MAX_CONCURRENT_PER_USER:
            raise HTTPException(
                status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                detail=f"Maximum concurrent background jobs ({self.settings.JOB_MAX_CONCURRENT_PER_USER}) reached. Please wait for an active job to finish.",
            )

    async def shutdown(self) -> None:
        for task in list(self._tasks):
            task.cancel()
        if self._tasks:
            await asyncio.gather(*self._tasks, return_exceptions=True)
        self._tasks.clear()

    def active_local_tasks(self) -> int:
        return len(self._tasks)

    async def _run_with_retries(
        self,
        user_id: str,
        job_id: str,
        repo: DataRepository,
        coro_factory,
    ) -> None:
        async with self._semaphore:
            attempt = 0
            while True:
                attempt += 1
                claimed = await asyncio.to_thread(
                    repo.claim_job,
                    job_id,
                    self._worker_id,
                    self.settings.JOB_LEASE_SECONDS,
                )
                if claimed is None:
                    # Already claimed, completed, cancelled, or exceeded lease retries
                    return
                try:
                    await asyncio.wait_for(
                        coro_factory(),
                        timeout=self.settings.JOB_TIMEOUT_SECONDS,
                    )
                    return
                except PermanentJobError:
                    return
                except asyncio.TimeoutError:
                    repo.update_job(
                        user_id,
                        job_id,
                        status_val="failed",
                        stage_id="failed",
                        stage_label="Operation timed out",
                        safe_error_message="Job timed out before completion. Please retry.",
                        retry_count=attempt - 1,
                        completed_at=_now_iso(),
                    )
                    return
                except Exception as exc:
                    if attempt >= self.settings.JOB_MAX_RETRIES:
                        repo.update_job(
                            user_id,
                            job_id,
                            status_val="failed",
                            stage_id="failed",
                            stage_label="Background job failed",
                            safe_error_message=_safe_err(exc),
                            retry_count=attempt - 1,
                            completed_at=_now_iso(),
                        )
                        return
                    backoff = min(8.0, float(2 ** (attempt - 1)))
                    repo.update_job(
                        user_id,
                        job_id,
                        status_val="queued",
                        stage_id="retrying",
                        stage_label=f"Retrying ({attempt}/{self.settings.JOB_MAX_RETRIES})...",
                        retry_count=attempt,
                    )
                    await asyncio.sleep(backoff)

    def _spawn_local(self, user_id: str, job_id: str, repo: DataRepository, coro_factory) -> None:
        task = asyncio.create_task(self._run_with_retries(user_id, job_id, repo, coro_factory))
        self._tasks.add(task)
        task.add_done_callback(self._tasks.discard)

    async def submit_dataset_import(
        self,
        *,
        user_id: str,
        user_token: str | None,
        content: bytes,
        filename: str,
        name: str | None,
        repo: DataRepository,
        storage: ObjectStorage,
        df_to_parquet_fn,
    ) -> JobRecord:
        safe_name = sanitize_filename(filename or "dataset.csv")
        if len(content) > self.settings.max_upload_bytes:
            raise HTTPException(
                status_code=400,
                detail=f"File exceeds maximum allowed size of {self.settings.MAX_UPLOAD_SIZE_MB} MB.",
            )
        fmt = safe_name.rsplit(".", 1)[-1].lower() if "." in safe_name else ""
        if fmt not in ("csv", "xlsx", "json"):
            raise HTTPException(status_code=400, detail="Unsupported file type. Allowed: CSV, XLSX, JSON.")

        content_hash = hashlib.sha256(content).hexdigest()[:16]
        idem_key = self.build_idempotency_key("dataset_import", user_id, safe_name, content_hash)
        existing = repo.find_active_idempotent_job(user_id, "dataset_import", idem_key)
        if existing:
            return existing

        self._check_user_concurrency(repo, user_id)

        dataset_id = str(uuid.uuid4())
        raw_path = f"{user_id}/{dataset_id}/raw.{fmt}"
        display_name = (name or safe_name.rsplit(".", 1)[0]).strip()[:120] or "Untitled Dataset"
        await asyncio.to_thread(storage.put_bytes, raw_path, content, "application/octet-stream")

        job = repo.create_job(
            user_id=user_id,
            job_type="dataset_import",
            idempotency_key=idem_key,
            stage_id="queued",
            stage_label="Queued dataset processing",
        )
        observability.record_job_event("queued")

        scoped_repo, scoped_storage = _bind_scope(repo, storage, user_token)
        self._spawn_local(
            user_id,
            job.id,
            scoped_repo,
            lambda: execute_dataset_import_job(
                job_id=job.id,
                user_id=user_id,
                dataset_id=dataset_id,
                raw_storage_path=raw_path,
                display_name=display_name,
                original_filename=safe_name,
                fmt=fmt,
                file_size_bytes=len(content),
                settings=self.settings,
                repo=scoped_repo,
                storage=scoped_storage,
                infra=self.infra,
                df_to_parquet_fn=df_to_parquet_fn,
                user_token=user_token,
            ),
        )
        return job

    async def submit_dashboard_generate(
        self,
        *,
        user_id: str,
        user_token: str | None,
        dataset_id: str,
        prompt: str,
        repo: DataRepository,
        storage: ObjectStorage,
        parquet_to_df_fn,
    ) -> JobRecord:
        repo.get_dataset(user_id, dataset_id)
        idem_key = self.build_idempotency_key("dashboard_generate", user_id, dataset_id, prompt.strip())
        existing = repo.find_active_idempotent_job(user_id, "dashboard_generate", idem_key)
        if existing:
            return existing

        self._check_user_concurrency(repo, user_id)

        job = repo.create_job(
            user_id=user_id,
            job_type="dashboard_generate",
            idempotency_key=idem_key,
            related_dataset_id=dataset_id,
            stage_id="queued",
            stage_label="Queued AI dashboard planning",
        )
        observability.record_job_event("queued")

        scoped_repo, scoped_storage = _bind_scope(repo, storage, user_token)
        self._spawn_local(
            user_id,
            job.id,
            scoped_repo,
            lambda: execute_dashboard_generate_job(
                job_id=job.id,
                user_id=user_id,
                dataset_id=dataset_id,
                prompt=prompt,
                settings=self.settings,
                repo=scoped_repo,
                storage=scoped_storage,
                infra=self.infra,
                parquet_to_df_fn=parquet_to_df_fn,
                user_token=user_token,
            ),
        )
        return job

    async def submit_report_export(
        self,
        *,
        user_id: str,
        user_token: str | None,
        dashboard_id: str,
        export_format: str,
        title: str | None,
        include_ai_summary: bool,
        repo: DataRepository,
        storage: ObjectStorage,
        parquet_to_df_fn,
    ) -> JobRecord:
        dash = repo.get_dashboard(user_id, dashboard_id)
        idem_key = self.build_idempotency_key(
            "report_export", user_id, dashboard_id, export_format, str(dash.current_version)
        )
        existing = repo.find_active_idempotent_job(user_id, "report_export", idem_key)
        if existing:
            return existing

        self._check_user_concurrency(repo, user_id)

        job = repo.create_job(
            user_id=user_id,
            job_type="report_export",
            idempotency_key=idem_key,
            related_dataset_id=dash.dataset_id,
            related_dashboard_id=dashboard_id,
            stage_id="queued",
            stage_label="Queued report export",
        )
        observability.record_job_event("queued")

        scoped_repo, scoped_storage = _bind_scope(repo, storage, user_token)
        self._spawn_local(
            user_id,
            job.id,
            scoped_repo,
            lambda: execute_report_export_job(
                job_id=job.id,
                user_id=user_id,
                dashboard_id=dashboard_id,
                export_format=export_format,
                title=title,
                include_ai_summary=include_ai_summary,
                settings=self.settings,
                repo=scoped_repo,
                storage=scoped_storage,
                parquet_to_df_fn=parquet_to_df_fn,
                user_token=user_token,
            ),
        )
        return job
