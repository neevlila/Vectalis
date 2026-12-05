import uuid
from datetime import datetime, timezone

from fastapi import APIRouter, Depends, File, Form, HTTPException, Query, UploadFile, status
from fastapi.responses import JSONResponse

from app.ai.orchestrator import AIOrchestrator
from app.api.deps import (
    df_to_parquet_bytes,
    get_current_user,
    get_infra,
    get_job_coordinator,
    get_orchestrator,
    get_repo,
    get_storage,
    get_user_token,
    parquet_bytes_to_df,
)
from app.core.config import Settings, get_settings
from app.core.security import sanitize_filename
from app.engines.analytics_engine import compute_dataset_insights
from app.engines.ingestion_engine import (
    DatasetValidationError,
    apply_cleaning_action,
    get_dataset_preview,
    load_dataframe_from_bytes,
    parse_and_profile_dataset,
    profile_dataframe,
)
from app.schemas.auth import UserProfile
from app.schemas.dataset import (
    CleanDatasetRequest,
    CleaningEvent,
    DatasetDependentsResponse,
    DatasetInsightsResponse,
    DatasetMetadata,
    DatasetPreviewResponse,
)
from app.schemas.job import JobRecord
from app.services.job_service import JobCoordinator
from app.services.infra_service import InfraService
from app.services.repository import DataRepository
from app.services.storage_service import ObjectStorage

router = APIRouter(prefix="/api/v1/datasets", tags=["datasets"])


def _working_path(raw_storage_path: str) -> str:
    parent = raw_storage_path.rsplit("/", 1)[0]
    return f"{parent}/working.parquet"


def _load_working_bytes(
    user_id: str,
    raw_storage_path: str,
    storage: ObjectStorage,
    infra: InfraService,
) -> bytes:
    w_path = _working_path(raw_storage_path)
    cached = infra.get_cached_parquet(user_id, w_path)
    if cached is not None:
        return cached
    content = storage.get_bytes(w_path)
    infra.set_cached_parquet(user_id, w_path, content)
    return content


@router.get("", response_model=list[DatasetMetadata])
async def list_datasets(
    search: str = Query(default="", max_length=100),
    sort: str = Query(default="newest"),
    user: UserProfile = Depends(get_current_user),
    settings: Settings = Depends(get_settings),
    repo: DataRepository = Depends(get_repo),
    infra: InfraService = Depends(get_infra),
) -> list[DatasetMetadata]:
    cache_key = infra.user_key(user.id, "datasets", "all")
    cached = await infra.get_json(cache_key)
    if isinstance(cached, list):
        items = [DatasetMetadata.model_validate(d) for d in cached]
    else:
        items = repo.list_datasets(user.id)
        await infra.set_json(
            cache_key,
            [d.model_dump(mode="json") for d in items],
            ttl_seconds=settings.CACHE_TTL_METADATA_SECONDS,
        )

    if search.strip():
        q = search.strip().lower()
        items = [d for d in items if q in d.name.lower() or q in d.original_filename.lower()]
    if sort == "name":
        items.sort(key=lambda d: d.name.lower())
    elif sort == "rows":
        items.sort(key=lambda d: d.row_count, reverse=True)
    return items


@router.post("/upload", response_model=DatasetMetadata | JobRecord, status_code=status.HTTP_201_CREATED)
async def upload_dataset(
    file: UploadFile = File(...),
    name: str | None = Form(default=None),
    async_job: bool = Query(default=False),
    user: UserProfile = Depends(get_current_user),
    user_token: str | None = Depends(get_user_token),
    settings: Settings = Depends(get_settings),
    repo: DataRepository = Depends(get_repo),
    storage: ObjectStorage = Depends(get_storage),
    infra: InfraService = Depends(get_infra),
    coordinator: JobCoordinator = Depends(get_job_coordinator),
):
    await infra.enforce_rate_limit("upload", f"user:{user.id}", repo=repo)
    content = await file.read()

    if async_job:
        job = await coordinator.submit_dataset_import(
            user_id=user.id,
            user_token=user_token,
            content=content,
            filename=file.filename or "dataset.csv",
            name=name,
            repo=repo,
            storage=storage,
            df_to_parquet_fn=df_to_parquet_bytes,
        )
        return JSONResponse(status_code=status.HTTP_202_ACCEPTED, content=job.model_dump(mode="json"))

    safe_name = sanitize_filename(file.filename or "dataset.csv")
    try:
        df, columns, quality = parse_and_profile_dataset(
            content=content,
            filename=safe_name,
            max_bytes=settings.max_upload_bytes,
            max_rows=settings.MAX_DATASET_ROWS,
        )
    except DatasetValidationError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc

    dataset_id = str(uuid.uuid4())
    fmt = safe_name.rsplit(".", 1)[-1].lower()
    raw_path = f"{user.id}/{dataset_id}/raw.{fmt}"
    working_path = f"{user.id}/{dataset_id}/working.parquet"

    pq_bytes = df_to_parquet_bytes(df)
    storage.put_bytes(raw_path, content, content_type=file.content_type or "application/octet-stream")
    storage.put_bytes(working_path, pq_bytes, content_type="application/octet-stream")
    infra.set_cached_parquet(user.id, working_path, pq_bytes)

    display_name = (name or safe_name.rsplit(".", 1)[0]).strip()[:120] or "Untitled Dataset"
    created = repo.create_dataset(
        dataset_id=dataset_id,
        user_id=user.id,
        name=display_name,
        original_filename=safe_name,
        file_format=fmt,
        file_size_bytes=len(content),
        storage_path=raw_path,
        row_count=len(df),
        column_count=len(columns),
        columns=columns,
        quality=quality,
    )
    await infra.invalidate_dataset(user.id, created.id)
    return created


@router.get("/{dataset_id}", response_model=DatasetMetadata)
async def get_dataset(
    dataset_id: str,
    user: UserProfile = Depends(get_current_user),
    settings: Settings = Depends(get_settings),
    repo: DataRepository = Depends(get_repo),
    infra: InfraService = Depends(get_infra),
) -> DatasetMetadata:
    cache_key = infra.user_key(user.id, "ds", dataset_id, "meta")
    cached = await infra.get_json(cache_key)
    if isinstance(cached, dict):
        return DatasetMetadata.model_validate(cached)
    meta, _ = repo.get_dataset(user.id, dataset_id)
    await infra.set_json(
        cache_key, meta.model_dump(mode="json"), ttl_seconds=settings.CACHE_TTL_METADATA_SECONDS
    )
    return meta


@router.get("/{dataset_id}/preview", response_model=DatasetPreviewResponse)
def preview_dataset(
    dataset_id: str,
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=25, ge=1, le=100),
    user: UserProfile = Depends(get_current_user),
    repo: DataRepository = Depends(get_repo),
    storage: ObjectStorage = Depends(get_storage),
    infra: InfraService = Depends(get_infra),
) -> DatasetPreviewResponse:
    _, raw_path = repo.get_dataset(user.id, dataset_id)
    pq_bytes = _load_working_bytes(user.id, raw_path, storage, infra)
    df = parquet_bytes_to_df(pq_bytes)
    return get_dataset_preview(df, dataset_id, page=page, page_size=page_size)


@router.post("/{dataset_id}/clean", response_model=DatasetMetadata)
async def clean_dataset(
    dataset_id: str,
    payload: CleanDatasetRequest,
    user: UserProfile = Depends(get_current_user),
    settings: Settings = Depends(get_settings),
    repo: DataRepository = Depends(get_repo),
    storage: ObjectStorage = Depends(get_storage),
    infra: InfraService = Depends(get_infra),
) -> DatasetMetadata:
    meta, raw_path = repo.get_dataset(user.id, dataset_id)
    w_path = _working_path(raw_path)

    if payload.action == "revert_to_raw":
        raw_bytes = storage.get_bytes(raw_path)
        df, _, col_warnings = load_dataframe_from_bytes(
            raw_bytes, meta.original_filename, settings.max_upload_bytes, settings.MAX_DATASET_ROWS
        )
        columns, quality = profile_dataframe(df, initial_warnings=col_warnings)
        pq_bytes = df_to_parquet_bytes(df)
        storage.put_bytes(w_path, pq_bytes)
        updated = repo.update_dataset_profile(
            user_id=user.id,
            dataset_id=dataset_id,
            row_count=len(df),
            column_count=len(columns),
            columns=columns,
            quality=quality,
            cleaning_history=[],
        )
        await infra.invalidate_dataset(user.id, dataset_id)
        infra.set_cached_parquet(user.id, w_path, pq_bytes)
        return updated

    current_df = parquet_bytes_to_df(_load_working_bytes(user.id, raw_path, storage, infra))
    rows_before = len(current_df)
    try:
        cleaned_df = apply_cleaning_action(current_df, payload.action, column=payload.column)
    except DatasetValidationError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc

    columns, quality = profile_dataframe(cleaned_df)
    pq_bytes = df_to_parquet_bytes(cleaned_df)
    storage.put_bytes(w_path, pq_bytes)

    history = list(meta.cleaning_history)
    history.append(
        CleaningEvent(
            id=str(uuid.uuid4()),
            action=payload.action,
            column=payload.column,
            rows_before=rows_before,
            rows_after=len(cleaned_df),
            applied_at=datetime.now(timezone.utc),
        )
    )
    updated = repo.update_dataset_profile(
        user_id=user.id,
        dataset_id=dataset_id,
        row_count=len(cleaned_df),
        column_count=len(columns),
        columns=columns,
        quality=quality,
        cleaning_history=history,
    )
    await infra.invalidate_dataset(user.id, dataset_id)
    infra.set_cached_parquet(user.id, w_path, pq_bytes)
    return updated


@router.post("/{dataset_id}/insights", response_model=DatasetInsightsResponse)
async def get_dataset_insights(
    dataset_id: str,
    query: str = Query(default="key business insights, trends, anomalies, and drivers", max_length=300),
    user: UserProfile = Depends(get_current_user),
    settings: Settings = Depends(get_settings),
    repo: DataRepository = Depends(get_repo),
    storage: ObjectStorage = Depends(get_storage),
    orchestrator: AIOrchestrator = Depends(get_orchestrator),
    infra: InfraService = Depends(get_infra),
) -> DatasetInsightsResponse:
    meta, raw_path = repo.get_dataset(user.id, dataset_id)
    q_hash = infra.hash_payload({"q": query, "updated": str(meta.updated_at)})
    cache_key = infra.user_key(user.id, "ds", dataset_id, "insights", q_hash)
    cached = await infra.get_json(cache_key)
    if isinstance(cached, dict):
        return DatasetInsightsResponse.model_validate(cached)

    df = parquet_bytes_to_df(_load_working_bytes(user.id, raw_path, storage, infra))
    insights = compute_dataset_insights(dataset_id, df, meta.columns)
    if insights.key_findings:
        ranked, _, reranked = await orchestrator.retrieve_and_rerank_context(
            query, insights.key_findings, top_k=len(insights.key_findings)
        )
        insights = insights.model_copy(
            update={"key_findings": ranked, "reranked_by_nvidia": reranked}
        )
    await infra.set_json(
        cache_key, insights.model_dump(mode="json"), ttl_seconds=settings.CACHE_TTL_COMPUTE_SECONDS
    )
    return insights


@router.get("/{dataset_id}/dependents", response_model=DatasetDependentsResponse)
def get_dataset_dependents(
    dataset_id: str,
    user: UserProfile = Depends(get_current_user),
    repo: DataRepository = Depends(get_repo),
) -> DatasetDependentsResponse:
    return repo.get_dataset_dependents(user.id, dataset_id)


@router.delete("/{dataset_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_dataset(
    dataset_id: str,
    user: UserProfile = Depends(get_current_user),
    repo: DataRepository = Depends(get_repo),
    storage: ObjectStorage = Depends(get_storage),
    infra: InfraService = Depends(get_infra),
) -> None:
    if not user.allow_dataset_deletion:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Dataset deletion is currently disabled in your Settings permissions.",
        )

    raw_path, report_paths = repo.delete_dataset(user.id, dataset_id)
    await infra.invalidate_dataset(user.id, dataset_id)
    for path in (raw_path, _working_path(raw_path), *report_paths):
        try:
            storage.delete(path)
        except Exception:
            pass
