from contextlib import asynccontextmanager
import logging
import time
import uuid

from fastapi import FastAPI, Request, status
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse

from app.api.deps import get_infra, get_job_coordinator
from app.api.routes_ai import router as ai_router
from app.api.routes_auth import router as auth_router
from app.api.routes_dashboards import router as dashboards_router
from app.api.routes_datasets import router as datasets_router
from app.api.routes_jobs import router as jobs_router
from app.api.routes_reports import router as reports_router
from app.api.routes_system import router as system_router
from app.core.config import get_settings
from app.services.observability_service import observability

settings = get_settings()

logging.basicConfig(
    level=getattr(logging, settings.LOG_LEVEL.upper(), logging.INFO),
    format="%(asctime)s %(levelname)s [%(name)s] %(message)s",
)
logger = logging.getLogger("vectalis.api")


@asynccontextmanager
async def lifespan(_app: FastAPI):
    infra = get_infra()
    yield
    await get_job_coordinator().shutdown()
    await infra.close()


app = FastAPI(
    title="VECTALIS API",
    description="VECTALIS — Turn data into direction. AI-Powered Analytics & Business Intelligence Platform",
    version="1.0.0",
    docs_url="/docs" if settings.APP_ENV != "production" else None,
    redoc_url=None,
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.allowed_origins_list,
    allow_credentials=True,
    allow_methods=["GET", "POST", "PATCH", "DELETE", "OPTIONS"],
    allow_headers=["Authorization", "Content-Type"],
)


@app.middleware("http")
async def request_timing_and_security_headers(request: Request, call_next):
    request_id = request.headers.get("X-Request-ID") or uuid.uuid4().hex[:12]
    started = time.perf_counter()

    # Fast local atomic IP rate-limit guard on /api/ routes (skips /health, /api/health, and static capabilities)
    if (
        request.url.path.startswith("/api/")
        and request.url.path not in ("/api/health", "/api/v1/system/capabilities")
        and settings.APP_ENV != "test"
    ):
        client_ip = request.client.host if request.client else "unknown"
        decision = await get_infra().check_rate_limit("general", f"ip:{client_ip}", local_only=True)
        if not decision.allowed:
            observability.record_request(request.url.path, 429, (time.perf_counter() - started) * 1000)
            return JSONResponse(
                status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                content={"detail": "Too many requests from this client. Please slow down."},
                headers={
                    "Retry-After": str(decision.retry_after),
                    "X-Request-ID": request_id,
                    "X-RateLimit-Backend": decision.backend,
                },
            )

    response = await call_next(request)
    duration_ms = round((time.perf_counter() - started) * 1000, 2)
    observability.record_request(request.url.path, response.status_code, duration_ms)

    response.headers["X-Content-Type-Options"] = "nosniff"
    response.headers["X-Frame-Options"] = "DENY"
    response.headers["Referrer-Policy"] = "strict-origin-when-cross-origin"
    response.headers["X-Request-ID"] = request_id
    response.headers["X-Process-Time-Ms"] = str(duration_ms)

    if duration_ms >= 1000:
        logger.info(
            "slow_request request_id=%s method=%s path=%s status=%s duration_ms=%.2f",
            request_id,
            request.method,
            request.url.path,
            response.status_code,
            duration_ms,
        )
    return response


@app.exception_handler(Exception)
async def safe_unhandled_exception_handler(request: Request, exc: Exception):
    logger.exception("Unhandled server error on %s", request.url.path)
    return JSONResponse(
        status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
        content={"detail": "An unexpected internal error occurred."},
    )


app.include_router(system_router)
app.include_router(auth_router)
app.include_router(datasets_router)
app.include_router(dashboards_router)
app.include_router(ai_router)
app.include_router(reports_router)
app.include_router(jobs_router)
