import tempfile
from functools import lru_cache
from pathlib import Path

import duckdb
import pandas as pd
from fastapi import Depends, HTTPException, Request, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer

from app.ai.orchestrator import AIOrchestrator
from app.core.config import Settings, get_settings
from app.core.security import decode_access_token
from app.schemas.auth import UserProfile
from app.services.gemini_service import GeminiService
from app.services.infra_service import InfraService
from app.services.job_service import JobCoordinator
from app.services.repository import DataRepository, SupabaseRepository, build_repository
from app.services.storage_service import ObjectStorage, SupabaseObjectStorage, build_object_storage

bearer_scheme = HTTPBearer(auto_error=False)


@lru_cache
def _cached_repo() -> DataRepository:
    return build_repository(get_settings())


@lru_cache
def _cached_storage() -> ObjectStorage:
    return build_object_storage(get_settings())


@lru_cache
def _cached_infra() -> InfraService:
    return InfraService(get_settings())


@lru_cache
def _cached_job_coordinator() -> JobCoordinator:
    return JobCoordinator(get_settings(), _cached_infra())


def get_infra() -> InfraService:
    return _cached_infra()


def get_job_coordinator() -> JobCoordinator:
    return _cached_job_coordinator()


def get_user_token(
    credentials: HTTPAuthorizationCredentials | None = Depends(bearer_scheme),
) -> str | None:
    if credentials and credentials.scheme.lower() == "bearer":
        return credentials.credentials
    return None


def get_repo(
    credentials: HTTPAuthorizationCredentials | None = Depends(bearer_scheme),
) -> DataRepository:
    base = _cached_repo()
    if isinstance(base, SupabaseRepository) and credentials and credentials.scheme.lower() == "bearer":
        return base.with_user_token(credentials.credentials)
    return base


def get_storage(
    credentials: HTTPAuthorizationCredentials | None = Depends(bearer_scheme),
) -> ObjectStorage:
    base = _cached_storage()
    if isinstance(base, SupabaseObjectStorage) and credentials and credentials.scheme.lower() == "bearer":
        return base.with_user_token(credentials.credentials)
    return base


def get_orchestrator(settings: Settings = Depends(get_settings)) -> AIOrchestrator:
    return AIOrchestrator(settings)


def get_gemini_service(settings: Settings = Depends(get_settings)) -> GeminiService:
    return GeminiService(settings)


async def get_current_user(
    request: Request,
    credentials: HTTPAuthorizationCredentials | None = Depends(bearer_scheme),
    settings: Settings = Depends(get_settings),
    repo: DataRepository = Depends(get_repo),
    infra: InfraService = Depends(get_infra),
) -> UserProfile:
    if not credentials or credentials.scheme.lower() != "bearer":
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Authentication required.",
        )

    raw_token = credentials.credentials
    email_hint = ""
    full_name_hint = ""
    avatar_hint = ""
    user_id: str | None = None

    try:
        claims = decode_access_token(raw_token, settings)
        user_id = str(claims.get("sub") or "") or None
        email_hint = str(claims.get("email") or "")
    except HTTPException:
        if isinstance(repo, SupabaseRepository):
            # Fast cache hit keyed by SHA-256 of verified JWT avoids 530ms Supabase /auth/v1/user RTT on every call
            tok_key = infra.token_cache_key(raw_token)
            cached_claims = await infra.get_json(tok_key)
            if isinstance(cached_claims, dict) and cached_claims.get("sub"):
                user_id = str(cached_claims["sub"])
                email_hint = str(cached_claims.get("email") or "")
                full_name_hint = str(cached_claims.get("full_name") or "")
                avatar_hint = str(cached_claims.get("avatar_url") or "")
            else:
                user_id, email_hint, full_name_hint, avatar_hint = repo.verify_user_token(raw_token)
                await infra.set_json(
                    tok_key,
                    {
                        "sub": user_id,
                        "email": email_hint,
                        "full_name": full_name_hint,
                        "avatar_url": avatar_hint,
                    },
                    ttl_seconds=settings.CACHE_TTL_AUTH_SECONDS,
                )
        else:
            raise

    if not user_id:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid token subject.",
        )

    prof_key = infra.user_key(str(user_id), "profile")
    cached_prof = await infra.get_json(prof_key)
    if isinstance(cached_prof, dict):
        try:
            return UserProfile.model_validate(cached_prof)
        except Exception:
            pass

    profile = repo.get_profile(
        str(user_id),
        email_hint=email_hint,
        full_name_hint=full_name_hint,
        avatar_hint=avatar_hint,
    )
    if not profile:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="User profile does not exist.",
        )
    await infra.set_json(
        prof_key,
        profile.model_dump(mode="json"),
        ttl_seconds=settings.CACHE_TTL_AUTH_SECONDS,
    )
    return profile


def df_to_parquet_bytes(df: pd.DataFrame) -> bytes:
    """Serialize DataFrame safely to Parquet via DuckDB without pickle or pyarrow."""
    with tempfile.TemporaryDirectory() as tmpdir:
        out_path = Path(tmpdir) / "data.parquet"
        con = duckdb.connect(database=":memory:")
        try:
            con.register("tbl", df)
            con.execute(f"COPY tbl TO '{out_path.as_posix()}' (FORMAT PARQUET)")
        finally:
            con.close()
        return out_path.read_bytes()


def parquet_bytes_to_df(content: bytes) -> pd.DataFrame:
    """Load DataFrame safely from Parquet bytes via DuckDB."""
    with tempfile.TemporaryDirectory() as tmpdir:
        in_path = Path(tmpdir) / "data.parquet"
        in_path.write_bytes(content)
        con = duckdb.connect(database=":memory:")
        try:
            return con.execute(f"SELECT * FROM read_parquet('{in_path.as_posix()}')").df()
        finally:
            con.close()
