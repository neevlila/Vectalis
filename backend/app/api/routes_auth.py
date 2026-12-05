from urllib.parse import urlencode

from fastapi import APIRouter, Depends, HTTPException, Query, Request, status
from fastapi.responses import RedirectResponse
from pydantic import BaseModel

from app.api.deps import get_current_user, get_infra, get_repo, get_user_token
from app.core.config import Settings, get_settings
from app.schemas.auth import (
    AuthResponse,
    LoginRequest,
    ProfileUpdateRequest,
    RefreshTokenRequest,
    SignupRequest,
    UserProfile,
)
from app.services.google_oauth_service import (
    build_google_authorize_url,
    exchange_google_code,
    verify_oauth_state,
    verify_supabase_oauth_user,
)
from app.services.infra_service import InfraService
from app.services.repository import DataRepository, SupabaseRepository

router = APIRouter(prefix="/api/v1/auth", tags=["auth"])


class SupabaseOAuthExchangeRequest(BaseModel):
    access_token: str


@router.post("/signup", response_model=AuthResponse, status_code=status.HTTP_201_CREATED)
async def signup(
    payload: SignupRequest,
    request: Request,
    repo: DataRepository = Depends(get_repo),
    infra: InfraService = Depends(get_infra),
) -> AuthResponse:
    client_ip = request.client.host if request.client else "unknown"
    await infra.enforce_rate_limit("auth", f"signup:{client_ip}", repo=repo)
    return repo.signup(payload.email, payload.password, payload.full_name)


@router.post("/login", response_model=AuthResponse)
async def login(
    payload: LoginRequest,
    request: Request,
    repo: DataRepository = Depends(get_repo),
    infra: InfraService = Depends(get_infra),
) -> AuthResponse:
    client_ip = request.client.host if request.client else "unknown"
    await infra.enforce_rate_limit("auth", f"login:{client_ip}", repo=repo)
    return repo.login(payload.email, payload.password)


@router.get("/google/login")
async def google_login(
    request: Request,
    frontend_origin: str | None = Query(default=None),
    settings: Settings = Depends(get_settings),
    repo: DataRepository = Depends(get_repo),
    infra: InfraService = Depends(get_infra),
) -> dict[str, str]:
    client_ip = request.client.host if request.client else "unknown"
    await infra.enforce_rate_limit("auth", f"oauth:{client_ip}", repo=repo)
    origin_hint = frontend_origin or request.headers.get("origin")
    return {"auth_url": build_google_authorize_url(settings, frontend_origin=origin_hint)}


@router.get("/google/callback")
async def google_callback(
    code: str | None = Query(default=None),
    state: str | None = Query(default=None),
    error: str | None = Query(default=None),
    settings: Settings = Depends(get_settings),
    repo: DataRepository = Depends(get_repo),
) -> RedirectResponse:
    frontend_base = settings.FRONTEND_APP_URL.rstrip("/")
    if state:
        try:
            frontend_base = verify_oauth_state(state, settings)
        except HTTPException:
            pass

    if error:
        msg = "Google sign-in was cancelled." if error == "access_denied" else f"Google sign-in failed ({error})."
        return RedirectResponse(url=f"{frontend_base}/auth/callback?{urlencode({'error': msg})}")

    if not code or not state:
        return RedirectResponse(
            url=f"{frontend_base}/auth/callback?{urlencode({'error': 'Missing Google OAuth authorization parameters.'})}"
        )

    try:
        frontend_base = verify_oauth_state(state, settings)
        email, full_name, google_id_token, avatar_url = await exchange_google_code(code, settings)
        auth_res = repo.upsert_oauth_user(
            email=email,
            full_name=full_name,
            google_id_token=google_id_token,
            avatar_url=avatar_url,
        )
    except HTTPException as exc:
        return RedirectResponse(
            url=f"{frontend_base}/auth/callback?{urlencode({'error': str(exc.detail)})}"
        )

    frag = f"token={auth_res.access_token}"
    if auth_res.refresh_token:
        frag = f"{frag}&refresh_token={auth_res.refresh_token}"
    return RedirectResponse(url=f"{frontend_base}/auth/callback#{frag}")


@router.post("/oauth/supabase", response_model=AuthResponse)
async def supabase_oauth_exchange(
    payload: SupabaseOAuthExchangeRequest,
    request: Request,
    settings: Settings = Depends(get_settings),
    repo: DataRepository = Depends(get_repo),
    infra: InfraService = Depends(get_infra),
) -> AuthResponse:
    client_ip = request.client.host if request.client else "unknown"
    await infra.enforce_rate_limit("auth", f"oauth_supa:{client_ip}", repo=repo)
    if isinstance(repo, SupabaseRepository):
        return repo.upsert_oauth_user(
            email="",
            full_name="",
            supabase_access_token=payload.access_token,
        )
    email, full_name = await verify_supabase_oauth_user(payload.access_token, settings)
    return repo.upsert_oauth_user(email=email, full_name=full_name)


@router.post("/refresh", response_model=AuthResponse)
async def refresh_auth_session(
    payload: RefreshTokenRequest,
    request: Request,
    repo: DataRepository = Depends(get_repo),
    infra: InfraService = Depends(get_infra),
) -> AuthResponse:
    client_ip = request.client.host if request.client else "unknown"
    await infra.enforce_rate_limit("auth", f"refresh:{client_ip}", repo=repo)
    if isinstance(repo, SupabaseRepository):
        return repo.refresh_session(payload.refresh_token)
    raise HTTPException(
        status_code=status.HTTP_400_BAD_REQUEST,
        detail="Session refresh is only required when using Supabase Auth.",
    )


@router.post("/logout")
async def logout(
    user: UserProfile = Depends(get_current_user),
    token: str | None = Depends(get_user_token),
    infra: InfraService = Depends(get_infra),
) -> dict[str, str]:
    if token:
        await infra.delete_pattern(infra.token_cache_key(token))
    await infra.invalidate_user_profile(user.id)
    return {"status": "logged_out", "user_id": user.id}


@router.get("/me", response_model=UserProfile)
def get_me(user: UserProfile = Depends(get_current_user)) -> UserProfile:
    return user


@router.patch("/me", response_model=UserProfile)
async def update_me(
    payload: ProfileUpdateRequest,
    user: UserProfile = Depends(get_current_user),
    repo: DataRepository = Depends(get_repo),
    infra: InfraService = Depends(get_infra),
) -> UserProfile:
    updated = repo.update_profile(
        user.id,
        payload.full_name,
        payload.theme,
        payload.allow_dataset_deletion,
    )
    await infra.invalidate_user_profile(user.id)
    return updated
