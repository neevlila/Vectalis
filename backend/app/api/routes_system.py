from dataclasses import asdict
from datetime import datetime, timezone
import hmac

from fastapi import APIRouter, Depends, Header, HTTPException, Response, status

from app.ai.provider_registry import ProviderRegistry
from app.api.deps import get_current_user, get_infra, get_job_coordinator
from app.core.config import Settings, get_settings
from app.schemas.auth import UserProfile
from app.services.infra_service import InfraService
from app.services.job_service import JobCoordinator
from app.services.observability_service import observability

router = APIRouter(tags=["system"])


@router.get("/health")
async def health_check(
    settings: Settings = Depends(get_settings),
    coordinator: JobCoordinator = Depends(get_job_coordinator),
) -> dict[str, object]:
    return {
        "status": "ok",
        "service": "nexus-bi-api",
        "environment": settings.APP_ENV,
        "rate_limiting": {
            "enabled": settings.RATE_LIMIT_ENABLED,
            "backend": settings.rate_limit_backend,
        },
        "worker": {
            "enabled": settings.WORKER_ENABLED,
            "active_local_tasks": coordinator.active_local_tasks(),
            "max_concurrency": settings.WORKER_MAX_CONCURRENCY,
            "max_concurrent_per_user": settings.JOB_MAX_CONCURRENT_PER_USER,
        },
    }


@router.get("/api/health")
def lightweight_api_health(
    response: Response,
    x_health_token: str | None = Header(default=None, alias="X-Health-Token"),
    settings: Settings = Depends(get_settings),
) -> dict[str, str]:
    """
    Lightweight keep-alive health check endpoint:
    - Zero database queries/writes
    - Zero AI or dataset operations
    - Zero sensitive config or internal diagnostics exposed
    """
    expected_secret = settings.HEALTH_CHECK_SECRET.strip()
    if expected_secret:
        provided = (x_health_token or "").strip()
        if not provided or not hmac.compare_digest(provided, expected_secret):
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail="Invalid health check authorization.",
            )

    response.headers["Cache-Control"] = "no-store"
    return {
        "status": "ok",
        "health": "healthy",
        "timestamp": datetime.now(timezone.utc).isoformat(),
        "version": "1.0.0",
    }


@router.get("/api/v1/system/capabilities")
def system_capabilities(settings: Settings = Depends(get_settings)) -> dict[str, object]:
    """Expose non-secret AI routing and integration readiness status to the frontend."""
    registry = ProviderRegistry(settings)
    return {
        "ai_primary_provider": settings.AI_PRIMARY_PROVIDER,
        "ai_fallback_provider": settings.AI_FALLBACK_PROVIDER,
        "ai_fallback_enabled": settings.AI_FALLBACK_ENABLED,
        "gemini_enabled": settings.gemini_configured,
        "gemini_model": settings.GEMINI_MODEL if settings.gemini_configured else "deterministic_fallback",
        "nvidia_bolt_enabled": settings.nvidia_bolt_configured,
        "nvidia_lightning_enabled": settings.nvidia_lightning_configured,
        "nvidia_super_vl_enabled": settings.nvidia_super_vl_configured,
        "nvidia_embed_enabled": settings.nvidia_embed_configured,
        "nvidia_rerank_enabled": settings.nvidia_configured,
        "nvidia_parse_enabled": settings.nvidia_parse_configured,
        "kumo_tabular_enabled": settings.kumo_tabular_configured,
        "google_oauth_enabled": settings.google_oauth_configured,
        "supabase_google_oauth_enabled": settings.supabase_google_oauth_configured,
        "providers": [asdict(p) for p in registry.list_capabilities()],
        "storage_mode": "supabase" if settings.supabase_configured else "local_sqlite",
        "worker_enabled": settings.WORKER_ENABLED,
        "rate_limit_enabled": settings.RATE_LIMIT_ENABLED,
        "rate_limit_backend": settings.rate_limit_backend,
        "max_upload_size_mb": settings.MAX_UPLOAD_SIZE_MB,
        "max_dataset_rows": settings.MAX_DATASET_ROWS,
    }


@router.get("/api/v1/system/metrics")
async def system_metrics(
    user: UserProfile = Depends(get_current_user),
    infra: InfraService = Depends(get_infra),
    coordinator: JobCoordinator = Depends(get_job_coordinator),
) -> dict[str, object]:
    """Authenticated operational metrics (latency, 429s, cache hit ratio, CPU/RAM, jobs)."""
    return {
        "api": observability.snapshot(),
        "cache_and_rate_limit": infra.status_summary(),
        "worker": {
            "active_local_tasks": coordinator.active_local_tasks(),
        },
    }
