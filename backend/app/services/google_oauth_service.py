from datetime import datetime, timedelta, timezone
from urllib.parse import urlencode

import httpx
import jwt
from fastapi import HTTPException, status

from app.core.config import Settings
from app.core.security import JWT_ALGORITHM, get_or_create_local_jwt_secret

GOOGLE_AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth"
GOOGLE_TOKEN_URL = "https://oauth2.googleapis.com/token"
GOOGLE_USERINFO_URL = "https://openidconnect.googleapis.com/v1/userinfo"


def create_oauth_state(settings: Settings, frontend_origin: str | None = None) -> str:
    now = datetime.now(timezone.utc)
    safe_origin = settings.FRONTEND_APP_URL.rstrip("/")
    if frontend_origin and frontend_origin.rstrip("/") in settings.allowed_origins_list:
        safe_origin = frontend_origin.rstrip("/")
    payload = {
        "purpose": "google_oauth",
        "origin": safe_origin,
        "iat": int(now.timestamp()),
        "exp": int((now + timedelta(minutes=10)).timestamp()),
    }
    secret = get_or_create_local_jwt_secret(settings)
    return jwt.encode(payload, secret, algorithm=JWT_ALGORITHM)


def verify_oauth_state(state: str, settings: Settings) -> str:
    secret = get_or_create_local_jwt_secret(settings)
    try:
        claims = jwt.decode(state, secret, algorithms=[JWT_ALGORITHM])
    except jwt.PyJWTError as exc:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Invalid or expired OAuth state parameter.",
        ) from exc
    if claims.get("purpose") != "google_oauth":
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Invalid OAuth state purpose.",
        )
    origin = str(claims.get("origin") or settings.FRONTEND_APP_URL).rstrip("/")
    if origin not in settings.allowed_origins_list:
        origin = settings.FRONTEND_APP_URL.rstrip("/")
    return origin


def build_google_authorize_url(settings: Settings, frontend_origin: str | None = None) -> str:
    if not settings.google_oauth_configured:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Google OAuth is not configured on the server. Set GOOGLE_OAUTH_CLIENT_ID and GOOGLE_OAUTH_CLIENT_SECRET in backend/.env.",
        )
    params = {
        "client_id": settings.GOOGLE_OAUTH_CLIENT_ID.strip(),
        "redirect_uri": settings.GOOGLE_OAUTH_REDIRECT_URI.strip(),
        "response_type": "code",
        "scope": "openid email profile",
        "access_type": "online",
        "prompt": "select_account",
        "state": create_oauth_state(settings, frontend_origin=frontend_origin),
    }
    return f"{GOOGLE_AUTH_URL}?{urlencode(params)}"


async def exchange_google_code(code: str, settings: Settings) -> tuple[str, str, str | None, str]:
    """Exchange Google authorization code server-side and return verified (email, full_name, id_token, avatar_url)."""
    if not settings.google_oauth_configured:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Google OAuth credentials are not configured.",
        )

    token_data = {
        "code": code,
        "client_id": settings.GOOGLE_OAUTH_CLIENT_ID.strip(),
        "client_secret": settings.GOOGLE_OAUTH_CLIENT_SECRET.strip(),
        "redirect_uri": settings.GOOGLE_OAUTH_REDIRECT_URI.strip(),
        "grant_type": "authorization_code",
    }
    try:
        async with httpx.AsyncClient(timeout=15.0) as client:
            token_resp = await client.post(GOOGLE_TOKEN_URL, data=token_data)
            if token_resp.status_code >= 400:
                raise HTTPException(
                    status_code=status.HTTP_401_UNAUTHORIZED,
                    detail="Google rejected the authorization code exchange.",
                )
            token_json = token_resp.json()
            access_token = token_json.get("access_token")
            id_token = token_json.get("id_token")
            if not access_token:
                raise HTTPException(
                    status_code=status.HTTP_401_UNAUTHORIZED,
                    detail="Google OAuth response did not contain an access token.",
                )

            info_resp = await client.get(
                GOOGLE_USERINFO_URL,
                headers={"Authorization": f"Bearer {access_token}"},
            )
            if info_resp.status_code >= 400:
                raise HTTPException(
                    status_code=status.HTTP_401_UNAUTHORIZED,
                    detail="Unable to retrieve verified Google profile.",
                )
            info = info_resp.json()
    except httpx.HTTPError as exc:
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail="Unable to communicate with Google OAuth service.",
        ) from exc

    email = str(info.get("email") or "").strip().lower()
    email_verified = bool(info.get("email_verified", False))
    full_name = str(info.get("name") or email.split("@")[0]).strip()
    avatar_url = str(info.get("picture") or "").strip()
    if not email or not email_verified:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Google account must have a verified email address.",
        )
    return email, full_name, str(id_token) if id_token else None, avatar_url


async def verify_supabase_oauth_user(access_token: str, settings: Settings) -> tuple[str, str]:
    """Verify a Supabase OAuth user access_token against Supabase Auth and return (email, full_name)."""
    if not settings.SUPABASE_URL.strip() or not settings.SUPABASE_ANON_KEY.strip():
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Supabase Auth is not configured on the backend.",
        )
    try:
        async with httpx.AsyncClient(timeout=12.0) as client:
            resp = await client.get(
                f"{settings.SUPABASE_URL.rstrip('/')}/auth/v1/user",
                headers={
                    "apikey": settings.SUPABASE_ANON_KEY.strip(),
                    "Authorization": f"Bearer {access_token}",
                },
            )
        if resp.status_code >= 400:
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail="Invalid or expired Supabase OAuth session.",
            )
        user_data = resp.json()
    except httpx.HTTPError as exc:
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail="Unable to verify Supabase OAuth session.",
        ) from exc

    email = str(user_data.get("email") or "").strip().lower()
    meta = user_data.get("user_metadata") or {}
    full_name = str(meta.get("full_name") or meta.get("name") or email.split("@")[0]).strip()
    if not email:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="OAuth user profile missing email.",
        )
    return email, full_name
