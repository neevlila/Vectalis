from pathlib import Path
from unittest.mock import AsyncMock, MagicMock, patch

import pytest
from fastapi.testclient import TestClient

from app.core.config import Settings, get_settings
from app.main import app
from app.services.google_oauth_service import create_oauth_state
from app.services.repository import LocalSQLiteRepository
from app.services.storage_service import LocalObjectStorage


def _build_client(tmp_path: Path, **overrides):
    settings = Settings(
        _env_file=None,
        APP_ENV="test",
        LOCAL_DATA_DIR=str(tmp_path),
        LOCAL_JWT_SECRET="test-only-jwt-secret-key-at-least-32-chars",
        FRONTEND_APP_URL="http://localhost:5173",
        SUPABASE_URL="https://example.supabase.co",
        SUPABASE_ANON_KEY="anon-key",
        **overrides,
    )
    repo = LocalSQLiteRepository(settings)
    storage = LocalObjectStorage(settings.data_path)
    from app.api import deps

    app.dependency_overrides[get_settings] = lambda: settings
    app.dependency_overrides[deps.get_repo] = lambda: repo
    app.dependency_overrides[deps.get_storage] = lambda: storage
    return TestClient(app), settings, repo


def test_google_login_requires_credentials(tmp_path: Path):
    client, _, _ = _build_client(tmp_path)
    try:
        resp = client.get("/api/v1/auth/google/login")
        assert resp.status_code == 503
    finally:
        app.dependency_overrides.clear()


def test_google_login_and_callback_flow_no_duplicate_profiles(tmp_path: Path):
    client, settings, repo = _build_client(
        tmp_path,
        GOOGLE_OAUTH_CLIENT_ID="google-client-id",
        GOOGLE_OAUTH_CLIENT_SECRET="google-client-secret",
    )
    try:
        # 1. Authorize URL contains client_id and signed state
        login_res = client.get("/api/v1/auth/google/login")
        assert login_res.status_code == 200
        auth_url = login_res.json()["auth_url"]
        assert "accounts.google.com/o/oauth2/v2/auth" in auth_url
        assert "client_id=google-client-id" in auth_url

        # 2. Cancelled OAuth redirects cleanly with error
        cancel_res = client.get(
            "/api/v1/auth/google/callback?error=access_denied", follow_redirects=False
        )
        assert cancel_res.status_code == 307
        assert "cancelled" in cancel_res.headers["location"].lower()

        # 3. Tampered state rejected cleanly
        bad_state = client.get(
            "/api/v1/auth/google/callback?code=abc&state=tampered", follow_redirects=False
        )
        assert bad_state.status_code == 307
        assert "error=" in bad_state.headers["location"]

        # 4. Valid code exchange creates profile and redirects with #token=
        valid_state = create_oauth_state(settings)
        token_mock = MagicMock()
        token_mock.status_code = 200
        token_mock.json.return_value = {"access_token": "goog-access"}

        userinfo_mock = MagicMock()
        userinfo_mock.status_code = 200
        userinfo_mock.json.return_value = {
            "email": "oauth.user@example.com",
            "email_verified": True,
            "name": "OAuth User",
        }

        with (
            patch("httpx.AsyncClient.post", new=AsyncMock(return_value=token_mock)),
            patch("httpx.AsyncClient.get", new=AsyncMock(return_value=userinfo_mock)),
        ):
            cb_res = client.get(
                f"/api/v1/auth/google/callback?code=authcode&state={valid_state}",
                follow_redirects=False,
            )
            assert cb_res.status_code == 307
            loc = cb_res.headers["location"]
            assert loc.startswith("http://localhost:5173/auth/callback#token=")
            jwt_token = loc.split("#token=", 1)[1]

            # Verify token works against /me
            me_res = client.get(
                "/api/v1/auth/me", headers={"Authorization": f"Bearer {jwt_token}"}
            )
            assert me_res.status_code == 200
            first_id = me_res.json()["id"]

            # Second Google login with same email returns SAME user id (no duplicates)
            state2 = create_oauth_state(settings)
            cb_res2 = client.get(
                f"/api/v1/auth/google/callback?code=authcode2&state={state2}",
                follow_redirects=False,
            )
            jwt2 = cb_res2.headers["location"].split("#token=", 1)[1]
            me_res2 = client.get(
                "/api/v1/auth/me", headers={"Authorization": f"Bearer {jwt2}"}
            )
            assert me_res2.json()["id"] == first_id
    finally:
        app.dependency_overrides.clear()


def test_supabase_oauth_token_exchange(tmp_path: Path):
    client, _, _ = _build_client(tmp_path)
    try:
        supa_user = MagicMock()
        supa_user.status_code = 200
        supa_user.json.return_value = {
            "email": "supa.google@example.com",
            "user_metadata": {"full_name": "Supa Google"},
        }
        with patch("httpx.AsyncClient.get", new=AsyncMock(return_value=supa_user)):
            res = client.post(
                "/api/v1/auth/oauth/supabase", json={"access_token": "supa-token-123"}
            )
            assert res.status_code == 200
            assert res.json()["user"]["email"] == "supa.google@example.com"
    finally:
        app.dependency_overrides.clear()
