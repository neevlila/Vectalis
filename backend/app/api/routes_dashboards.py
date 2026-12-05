from fastapi import APIRouter, Depends, Query, status
from fastapi.responses import JSONResponse

from app.api.deps import (
    get_current_user,
    get_gemini_service,
    get_job_coordinator,
    get_infra,
    get_repo,
    get_storage,
    get_user_token,
    parquet_bytes_to_df,
)
from app.api.routes_datasets import _load_working_bytes
from app.core.config import Settings, get_settings
from app.engines.analytics_engine import compute_dashboard_payload, validate_dashboard_spec
from app.schemas.auth import UserProfile
from app.schemas.dashboard import (
    CreateDashboardRequest,
    DashboardRecord,
    DashboardVersionRecord,
    DashboardWithDataResponse,
    GenerateDashboardRequest,
    QueryDashboardRequest,
    UpdateDashboardRequest,
)
from app.schemas.job import JobRecord
from app.services.gemini_service import GeminiService
from app.services.job_service import JobCoordinator
from app.services.infra_service import InfraService
from app.services.repository import DataRepository
from app.services.storage_service import ObjectStorage

router = APIRouter(prefix="/api/v1/dashboards", tags=["dashboards"])


@router.get("", response_model=list[DashboardRecord])
async def list_dashboards(
    search: str = Query(default="", max_length=100),
    user: UserProfile = Depends(get_current_user),
    settings: Settings = Depends(get_settings),
    repo: DataRepository = Depends(get_repo),
    infra: InfraService = Depends(get_infra),
) -> list[DashboardRecord]:
    cache_key = infra.user_key(user.id, "dashboards", "all")
    cached = await infra.get_json(cache_key)
    if isinstance(cached, list):
        items = [DashboardRecord.model_validate(d) for d in cached]
    else:
        items = repo.list_dashboards(user.id)
        await infra.set_json(
            cache_key,
            [d.model_dump(mode="json") for d in items],
            ttl_seconds=settings.CACHE_TTL_METADATA_SECONDS,
        )

    if search.strip():
        q = search.strip().lower()
        items = [d for d in items if q in d.title.lower() or q in d.description.lower()]
    return items


@router.post("", response_model=DashboardWithDataResponse, status_code=status.HTTP_201_CREATED)
async def create_dashboard(
    payload: CreateDashboardRequest,
    user: UserProfile = Depends(get_current_user),
    repo: DataRepository = Depends(get_repo),
    storage: ObjectStorage = Depends(get_storage),
    infra: InfraService = Depends(get_infra),
) -> DashboardWithDataResponse:
    ds_meta, raw_path = repo.get_dataset(user.id, payload.dataset_id)
    df = parquet_bytes_to_df(_load_working_bytes(user.id, raw_path, storage, infra))
    validated_spec = validate_dashboard_spec(payload.spec, ds_meta.columns)
    record = repo.create_dashboard(
        user_id=user.id,
        dataset_id=ds_meta.id,
        title=validated_spec.title,
        description=validated_spec.description,
        spec=validated_spec,
    )
    await infra.invalidate_dashboard(user.id, record.id)
    computed = compute_dashboard_payload(df, ds_meta.columns, validated_spec)
    return DashboardWithDataResponse(dashboard=record, data=computed, ai_mode="manual")


@router.post("/generate", response_model=DashboardWithDataResponse | JobRecord, status_code=status.HTTP_201_CREATED)
async def generate_dashboard(
    payload: GenerateDashboardRequest,
    async_job: bool = Query(default=False),
    user: UserProfile = Depends(get_current_user),
    user_token: str | None = Depends(get_user_token),
    settings: Settings = Depends(get_settings),
    repo: DataRepository = Depends(get_repo),
    storage: ObjectStorage = Depends(get_storage),
    gemini: GeminiService = Depends(get_gemini_service),
    infra: InfraService = Depends(get_infra),
    coordinator: JobCoordinator = Depends(get_job_coordinator),
):
    await infra.enforce_rate_limit("ai", f"user:{user.id}", repo=repo)

    if async_job:
        job = await coordinator.submit_dashboard_generate(
            user_id=user.id,
            user_token=user_token,
            dataset_id=payload.dataset_id,
            prompt=payload.prompt,
            repo=repo,
            storage=storage,
            parquet_to_df_fn=parquet_bytes_to_df,
        )
        return JSONResponse(status_code=status.HTTP_202_ACCEPTED, content=job.model_dump(mode="json"))

    ds_meta, raw_path = repo.get_dataset(user.id, payload.dataset_id)
    df = parquet_bytes_to_df(_load_working_bytes(user.id, raw_path, storage, infra))

    spec, ai_mode = await gemini.plan_dashboard(payload.prompt, ds_meta.columns, ds_meta.quality)
    record = repo.create_dashboard(
        user_id=user.id,
        dataset_id=ds_meta.id,
        title=spec.title,
        description=spec.description,
        spec=spec,
    )
    computed = compute_dashboard_payload(df, ds_meta.columns, spec)
    resp = DashboardWithDataResponse(dashboard=record, data=computed, ai_mode=ai_mode)
    await infra.invalidate_dashboard(user.id, record.id)
    await infra.set_json(
        infra.user_key(user.id, "dash", record.id, "full"),
        resp.model_dump(mode="json"),
        ttl_seconds=settings.CACHE_TTL_COMPUTE_SECONDS,
    )
    return resp


@router.get("/{dashboard_id}", response_model=DashboardWithDataResponse)
async def get_dashboard(
    dashboard_id: str,
    user: UserProfile = Depends(get_current_user),
    settings: Settings = Depends(get_settings),
    repo: DataRepository = Depends(get_repo),
    storage: ObjectStorage = Depends(get_storage),
    infra: InfraService = Depends(get_infra),
) -> DashboardWithDataResponse:
    cache_key = infra.user_key(user.id, "dash", dashboard_id, "full")
    cached = await infra.get_json(cache_key)
    if isinstance(cached, dict):
        return DashboardWithDataResponse.model_validate(cached)

    dash = repo.get_dashboard(user.id, dashboard_id)
    ds_meta, raw_path = repo.get_dataset(user.id, dash.dataset_id)
    df = parquet_bytes_to_df(_load_working_bytes(user.id, raw_path, storage, infra))
    computed = compute_dashboard_payload(df, ds_meta.columns, dash.spec)
    resp = DashboardWithDataResponse(dashboard=dash, data=computed)
    await infra.set_json(
        cache_key, resp.model_dump(mode="json"), ttl_seconds=settings.CACHE_TTL_COMPUTE_SECONDS
    )
    return resp


@router.post("/{dashboard_id}/query", response_model=DashboardWithDataResponse)
async def query_dashboard(
    dashboard_id: str,
    payload: QueryDashboardRequest,
    user: UserProfile = Depends(get_current_user),
    settings: Settings = Depends(get_settings),
    repo: DataRepository = Depends(get_repo),
    storage: ObjectStorage = Depends(get_storage),
    infra: InfraService = Depends(get_infra),
) -> DashboardWithDataResponse:
    dash = repo.get_dashboard(user.id, dashboard_id)
    q_hash = infra.hash_payload(payload.model_dump(mode="json"))
    cache_key = infra.user_key(
        user.id, "dash", dashboard_id, "query", str(dash.current_version), q_hash
    )
    cached = await infra.get_json(cache_key)
    if isinstance(cached, dict):
        return DashboardWithDataResponse.model_validate(cached)

    ds_meta, raw_path = repo.get_dataset(user.id, dash.dataset_id)
    df = parquet_bytes_to_df(_load_working_bytes(user.id, raw_path, storage, infra))
    computed = compute_dashboard_payload(
        df,
        ds_meta.columns,
        dash.spec,
        override_filters=payload.filters,
        date_from=payload.date_from,
        date_to=payload.date_to,
    )
    resp = DashboardWithDataResponse(dashboard=dash, data=computed)
    await infra.set_json(
        cache_key, resp.model_dump(mode="json"), ttl_seconds=settings.CACHE_TTL_COMPUTE_SECONDS
    )
    return resp


@router.patch("/{dashboard_id}", response_model=DashboardWithDataResponse)
async def update_dashboard(
    dashboard_id: str,
    payload: UpdateDashboardRequest,
    user: UserProfile = Depends(get_current_user),
    settings: Settings = Depends(get_settings),
    repo: DataRepository = Depends(get_repo),
    storage: ObjectStorage = Depends(get_storage),
    infra: InfraService = Depends(get_infra),
) -> DashboardWithDataResponse:
    existing = repo.get_dashboard(user.id, dashboard_id)

    ds_cache_key = infra.user_key(user.id, "ds", existing.dataset_id, "meta_path")
    cached_ds = await infra.get_json(ds_cache_key)
    if isinstance(cached_ds, dict) and "meta" in cached_ds and "raw_path" in cached_ds:
        from app.schemas.dataset import DatasetMetadata

        ds_meta = DatasetMetadata.model_validate(cached_ds["meta"])
        raw_path = str(cached_ds["raw_path"])
    else:
        ds_meta, raw_path = repo.get_dataset(user.id, existing.dataset_id)
        await infra.set_json(
            ds_cache_key,
            {"meta": ds_meta.model_dump(mode="json"), "raw_path": raw_path},
            ttl_seconds=settings.CACHE_TTL_METADATA_SECONDS,
        )

    validated_spec = (
        validate_dashboard_spec(payload.spec, ds_meta.columns)
        if payload.spec is not None
        else existing.spec
    )
    updated = repo.update_dashboard(
        user_id=user.id,
        dashboard_id=dashboard_id,
        title=payload.title,
        description=payload.description,
        spec=validated_spec,
        change_summary=payload.change_summary,
        existing=existing,
    )
    df = parquet_bytes_to_df(_load_working_bytes(user.id, raw_path, storage, infra))
    computed = compute_dashboard_payload(df, ds_meta.columns, updated.spec)
    resp = DashboardWithDataResponse(dashboard=updated, data=computed)
    await infra.invalidate_dashboard(user.id, dashboard_id)
    await infra.set_json(
        infra.user_key(user.id, "dash", dashboard_id, "full"),
        resp.model_dump(mode="json"),
        ttl_seconds=settings.CACHE_TTL_COMPUTE_SECONDS,
    )
    return resp


@router.post("/{dashboard_id}/duplicate", response_model=DashboardWithDataResponse, status_code=status.HTTP_201_CREATED)
async def duplicate_dashboard(
    dashboard_id: str,
    user: UserProfile = Depends(get_current_user),
    repo: DataRepository = Depends(get_repo),
    storage: ObjectStorage = Depends(get_storage),
    infra: InfraService = Depends(get_infra),
) -> DashboardWithDataResponse:
    existing = repo.get_dashboard(user.id, dashboard_id)
    ds_meta, raw_path = repo.get_dataset(user.id, existing.dataset_id)
    copy_title = f"{existing.title} (Copy)"[:120]
    copy_spec = existing.spec.model_copy(update={"title": copy_title})
    created = repo.create_dashboard(
        user_id=user.id,
        dataset_id=existing.dataset_id,
        title=copy_title,
        description=existing.description,
        spec=copy_spec,
    )
    await infra.invalidate_dashboard(user.id, created.id)
    df = parquet_bytes_to_df(_load_working_bytes(user.id, raw_path, storage, infra))
    computed = compute_dashboard_payload(df, ds_meta.columns, created.spec)
    return DashboardWithDataResponse(dashboard=created, data=computed)


@router.get("/{dashboard_id}/versions", response_model=list[DashboardVersionRecord])
def list_versions(
    dashboard_id: str,
    user: UserProfile = Depends(get_current_user),
    repo: DataRepository = Depends(get_repo),
) -> list[DashboardVersionRecord]:
    repo.get_dashboard(user.id, dashboard_id)
    return repo.list_dashboard_versions(user.id, dashboard_id)


@router.delete("/{dashboard_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_dashboard(
    dashboard_id: str,
    user: UserProfile = Depends(get_current_user),
    repo: DataRepository = Depends(get_repo),
    infra: InfraService = Depends(get_infra),
) -> None:
    repo.delete_dashboard(user.id, dashboard_id)
    await infra.invalidate_dashboard(user.id, dashboard_id)
