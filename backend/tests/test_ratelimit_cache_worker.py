import asyncio
import time
import uuid
from datetime import datetime, timezone
from pathlib import Path
from unittest.mock import MagicMock

import pytest
from fastapi import HTTPException
from httpx import ASGITransport, AsyncClient

from app.api import deps
from app.core.config import Settings
from app.main import app
from app.schemas.auth import UserProfile
from app.services.infra_service import InfraService, RateLimitDecision
from app.services.job_service import JobCoordinator
from app.services.repository import LocalSQLiteRepository


@pytest.fixture
def temp_settings(tmp_path: Path) -> Settings:
    data_dir = tmp_path / "vectalis_test_data"
    data_dir.mkdir(parents=True, exist_ok=True)
    return Settings(
        APP_ENV="test",
        LOCAL_DATA_DIR=str(data_dir),
        SUPABASE_URL="",
        SUPABASE_ANON_KEY="",
        SUPABASE_SERVICE_ROLE_KEY="",
        RATE_LIMIT_ENABLED=True,
        RATE_LIMIT_WINDOW_SECONDS=10,
        RATE_LIMIT_GENERAL=5,
        RATE_LIMIT_AUTH=3,
        RATE_LIMIT_UPLOAD=2,
        RATE_LIMIT_AI=4,
        RATE_LIMIT_REPORT=2,
        RATE_LIMIT_JOB=10,
        WORKER_ENABLED=True,
        WORKER_MAX_CONCURRENCY=2,
        JOB_MAX_CONCURRENT_PER_USER=2,
        JOB_LEASE_SECONDS=30,
        JOB_MAX_RETRIES=2,
    )


@pytest.mark.asyncio
async def test_bounded_cache_ttl_invalidation_and_user_isolation(temp_settings: Settings):
    infra = InfraService(temp_settings)

    # 1. TTL and versioned key test
    u1 = str(uuid.uuid4())
    u2 = str(uuid.uuid4())
    k1 = infra.user_key(u1, "dashboards", "all")
    k2 = infra.user_key(u2, "dashboards", "all")

    await infra.set_json(k1, {"dashboards": ["d1", "d2"]}, ttl_seconds=1)
    await infra.set_json(k2, {"dashboards": ["d3"]}, ttl_seconds=10)

    assert await infra.get_json(k1) == {"dashboards": ["d1", "d2"]}
    assert await infra.get_json(k2) == {"dashboards": ["d3"]}

    # Invalidate user 1 only
    await infra.invalidate_dashboard(u1)
    assert await infra.get_json(k1) is None
    assert await infra.get_json(k2) == {"dashboards": ["d3"]}

    # 2. Parquet cache test
    infra.set_cached_parquet(u1, "ds1/working.parquet", b"parquet-bytes-u1")
    infra.set_cached_parquet(u2, "ds1/working.parquet", b"parquet-bytes-u2")

    assert infra.get_cached_parquet(u1, "ds1/working.parquet") == b"parquet-bytes-u1"
    assert infra.get_cached_parquet(u2, "ds1/working.parquet") == b"parquet-bytes-u2"

    await infra.invalidate_dataset(u1, "ds1")
    assert infra.get_cached_parquet(u1, "ds1/working.parquet") is None
    assert infra.get_cached_parquet(u2, "ds1/working.parquet") == b"parquet-bytes-u2"

    # 3. Expiration test
    await infra.set_json("short_lived", {"value": 42}, ttl_seconds=1)
    assert await infra.get_json("short_lived") == {"value": 42}
    time.sleep(1.1)
    assert await infra.get_json("short_lived") is None

    await infra.close()


@pytest.mark.asyncio
async def test_sqlite_atomic_rate_limiting_and_concurrency(temp_settings: Settings):
    infra = InfraService(temp_settings)

    # 1. Sequential calls within limit
    d1 = await infra.check_rate_limit("upload", "user:test-u1", limit_override=3)
    assert d1.allowed is True
    assert d1.remaining == 2
    assert d1.backend == "sqlite_atomic"

    d2 = await infra.check_rate_limit("upload", "user:test-u1", limit_override=3)
    assert d2.allowed is True
    assert d2.remaining == 1

    d3 = await infra.check_rate_limit("upload", "user:test-u1", limit_override=3)
    assert d3.allowed is True
    assert d3.remaining == 0

    d4 = await infra.check_rate_limit("upload", "user:test-u1", limit_override=3)
    assert d4.allowed is False
    assert d4.remaining == 0
    assert d4.retry_after >= 1

    # 2. User isolation: user:test-u2 should not be blocked
    d_u2 = await infra.check_rate_limit("upload", "user:test-u2", limit_override=3)
    assert d_u2.allowed is True

    # 3. Enforce raises HTTPException 429
    with pytest.raises(HTTPException) as exc_info:
        await infra.enforce_rate_limit("upload", "user:test-u1", limit_override=3)
    assert exc_info.value.status_code == 429
    assert "Retry-After" in exc_info.value.headers

    # 4. High concurrency race test: 20 parallel checks on a limit of 5
    concurrency_target = "user:race-test"

    async def call_limit():
        return await infra.check_rate_limit("general", concurrency_target, limit_override=5)

    results = await asyncio.gather(*[call_limit() for _ in range(20)])
    allowed_count = sum(1 for r in results if r.allowed)
    blocked_count = sum(1 for r in results if not r.allowed)

    assert allowed_count == 5
    assert blocked_count == 15

    await infra.close()


@pytest.mark.asyncio
async def test_durable_job_leases_atomic_claiming_and_concurrency_cap(temp_settings: Settings):
    repo = LocalSQLiteRepository(temp_settings)
    infra = InfraService(temp_settings)
    coordinator = JobCoordinator(temp_settings, infra)

    # Setup test profile in SQLite repo
    auth_res = repo.signup(f"test-{uuid.uuid4().hex[:8]}@example.com", "Password123!", "Test User")
    uid = auth_res.user.id

    # 1. Create jobs
    j1 = repo.create_job(uid, "dataset_import", stage_id="queued", stage_label="Queued")
    j2 = repo.create_job(uid, "dashboard_generate", stage_id="queued", stage_label="Queued")

    assert repo.count_active_jobs(uid) == 2

    # 2. Per-user concurrency limit
    with pytest.raises(HTTPException) as exc_info:
        coordinator._check_user_concurrency(repo, uid)
    assert exc_info.value.status_code == 429
    assert "Maximum concurrent background jobs" in str(exc_info.value.detail)

    # 3. Atomic claim job
    claimed = repo.claim_job(j1.id, worker_id="worker-alpha", lease_seconds=30)
    assert claimed is not None
    assert claimed.status == "processing"
    assert claimed.worker_id == "worker-alpha"
    assert claimed.lease_expires_at is not None

    # Cannot double claim active lease
    double_claim = repo.claim_job(j1.id, worker_id="worker-beta", lease_seconds=30)
    assert double_claim is None

    # 4. Simulate lease expiration and reclaim
    past_ts = "2020-01-01T00:00:00+00:00"
    repo.update_job(uid, j1.id, lease_expires_at=past_ts)
    reclaimed_count = repo.reclaim_expired_jobs(uid)
    assert reclaimed_count == 1

    requeued_j1 = repo.get_job(uid, j1.id)
    assert requeued_j1.status == "queued"
    assert requeued_j1.retry_count == 1
    assert requeued_j1.worker_id is None

    # Complete j1 to free up quota
    repo.update_job(uid, j1.id, status_val="completed", completed_at=datetime.now(timezone.utc).isoformat())
    assert repo.count_active_jobs(uid) == 1

    # Now concurrency check passes
    coordinator._check_user_concurrency(repo, uid)

    await coordinator.shutdown()
    await infra.close()


@pytest.mark.asyncio
async def test_api_system_routes_zero_redis(temp_settings: Settings):
    repo = LocalSQLiteRepository(temp_settings)
    infra = InfraService(temp_settings)
    coordinator = JobCoordinator(temp_settings, infra)

    app.dependency_overrides[deps.get_settings] = lambda: temp_settings
    app.dependency_overrides[deps.get_repo] = lambda: repo
    app.dependency_overrides[deps.get_infra] = lambda: infra
    app.dependency_overrides[deps.get_job_coordinator] = lambda: coordinator

    try:
        transport = ASGITransport(app=app)
        async with AsyncClient(transport=transport, base_url="http://test") as client:
            # 1. /health has NO redis key
            res = await client.get("/health")
            assert res.status_code == 200
            data = res.json()
            assert data["status"] == "ok"
            assert "redis" not in data
            assert data["rate_limiting"]["enabled"] is True
            assert data["worker"]["enabled"] is True

            # 2. /api/v1/system/capabilities has rate_limit_backend and NO redis_enabled
            res_cap = await client.get("/api/v1/system/capabilities")
            assert res_cap.status_code == 200
            cap_data = res_cap.json()
            assert "redis_enabled" not in cap_data
            assert "rate_limit_backend" in cap_data
            assert cap_data["rate_limit_backend"] == "sqlite_atomic"

            # 3. Lightweight /api/health returns minimal status with no diagnostics/secrets
            res_api_health = await client.get("/api/health")
            assert res_api_health.status_code == 200
            assert res_api_health.headers.get("cache-control") == "no-store"
            h_data = res_api_health.json()
            assert set(h_data.keys()) == {"status", "health", "timestamp", "version"}
            assert h_data["status"] == "ok"
            assert h_data["health"] == "healthy"
            assert h_data["version"] == "1.0.0"

            # 4. Optional HEALTH_CHECK_SECRET rejects unauthenticated/query requests cleanly
            secret_settings = temp_settings.model_copy(update={"HEALTH_CHECK_SECRET": "keepalive-secret-123"})
            app.dependency_overrides[deps.get_settings] = lambda: secret_settings

            unauth_health = await client.get("/api/health")
            assert unauth_health.status_code == 401

            query_leak_health = await client.get("/api/health?secret=keepalive-secret-123")
            assert query_leak_health.status_code == 401

            auth_health = await client.get("/api/health", headers={"X-Health-Token": "keepalive-secret-123"})
            assert auth_health.status_code == 200
            assert auth_health.json()["health"] == "healthy"
    finally:
        app.dependency_overrides.clear()
        await coordinator.shutdown()
        await infra.close()


@pytest.mark.asyncio
async def test_supabase_postgres_rate_limit_rpc_routing(temp_settings: Settings):
    infra = InfraService(temp_settings)

    class _MockSupaRepo:
        admin = object()

        def __init__(self) -> None:
            self.calls: list[tuple[object, str, int, int]] = []

        def _db(self):
            return "user_jwt_client"

        def rpc_rate_limit(self, client, key: str, limit: int, window_seconds: int):
            self.calls.append((client, key, limit, window_seconds))
            return {"allowed": True, "current_count": 1, "remaining": limit - 1, "retry_after_seconds": 0}

    mock_repo = _MockSupaRepo()
    d_user = await infra.check_rate_limit("ai", "user:abc-123", repo=mock_repo)
    assert d_user.allowed is True
    assert d_user.backend == "supabase_postgres"
    assert mock_repo.calls[0][0] == "user_jwt_client"
    assert mock_repo.calls[0][1] == "u:abc-123:ai"

    d_ip = await infra.check_rate_limit("auth", "login:127.0.0.1", repo=mock_repo)
    assert d_ip.allowed is True
    assert d_ip.backend == "supabase_postgres"
    assert mock_repo.calls[1][0] is mock_repo.admin
    assert mock_repo.calls[1][1] == "ip:auth:login:127.0.0.1"

    await infra.close()
