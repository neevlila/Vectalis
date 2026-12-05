from pathlib import Path
from typing import Protocol

from supabase import Client, ClientOptions, create_client

from app.core.config import Settings
from app.core.security import safe_resolve_path


class ObjectStorage(Protocol):
    def put_bytes(self, storage_path: str, content: bytes, content_type: str = "application/octet-stream") -> None: ...
    def get_bytes(self, storage_path: str) -> bytes: ...
    def delete(self, storage_path: str) -> None: ...
    def create_signed_url(self, storage_path: str, expires_in: int = 300) -> str | None: ...


class LocalObjectStorage:
    """Private disk storage under data/storage/ with strict path-traversal defense."""

    def __init__(self, base_dir: Path) -> None:
        self.root = (base_dir / "storage").resolve()
        self.root.mkdir(parents=True, exist_ok=True)

    def put_bytes(self, storage_path: str, content: bytes, content_type: str = "application/octet-stream") -> None:
        target = safe_resolve_path(self.root, storage_path)
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_bytes(content)

    def get_bytes(self, storage_path: str) -> bytes:
        target = safe_resolve_path(self.root, storage_path)
        if not target.exists():
            raise FileNotFoundError(f"Stored object not found: {storage_path}")
        return target.read_bytes()

    def delete(self, storage_path: str) -> None:
        target = safe_resolve_path(self.root, storage_path)
        if target.exists() and target.is_file():
            target.unlink()

    def create_signed_url(self, storage_path: str, expires_in: int = 300) -> str | None:
        return None


class SupabaseObjectStorage:
    """Private Supabase Storage adapter enforcing user JWT ownership via Storage RLS."""

    def __init__(
        self,
        supabase_url: str,
        api_key: str,
        bucket: str,
        reports_bucket: str = "nexus-reports",
        user_token: str | None = None,
    ) -> None:
        self.supabase_url = supabase_url
        self.api_key = api_key
        self.bucket = bucket
        self.reports_bucket = reports_bucket
        self.user_token = user_token
        headers = {"Authorization": f"Bearer {user_token}"} if user_token else {}
        self.client: Client = create_client(
            supabase_url,
            api_key,
            options=ClientOptions(headers=headers, auto_refresh_token=False, persist_session=False),
        )

    def with_user_token(self, user_token: str) -> "SupabaseObjectStorage":
        return SupabaseObjectStorage(
            supabase_url=self.supabase_url,
            api_key=self.api_key,
            bucket=self.bucket,
            reports_bucket=self.reports_bucket,
            user_token=user_token,
        )

    def _resolve_bucket(self, storage_path: str) -> str:
        parts = storage_path.strip("/").split("/")
        if len(parts) >= 2 and parts[1] == "reports":
            return self.reports_bucket
        return self.bucket

    def put_bytes(self, storage_path: str, content: bytes, content_type: str = "application/octet-stream") -> None:
        bucket = self._resolve_bucket(storage_path)
        self.client.storage.from_(bucket).upload(
            path=storage_path,
            file=content,
            file_options={"content-type": content_type, "upsert": "true"},
        )

    def get_bytes(self, storage_path: str) -> bytes:
        bucket = self._resolve_bucket(storage_path)
        try:
            return self.client.storage.from_(bucket).download(storage_path)
        except Exception:
            if bucket != self.bucket:
                return self.client.storage.from_(self.bucket).download(storage_path)
            raise

    def delete(self, storage_path: str) -> None:
        bucket = self._resolve_bucket(storage_path)
        self.client.storage.from_(bucket).remove([storage_path])

    def create_signed_url(self, storage_path: str, expires_in: int = 300) -> str | None:
        bucket = self._resolve_bucket(storage_path)
        res = self.client.storage.from_(bucket).create_signed_url(storage_path, expires_in)
        if isinstance(res, dict):
            return res.get("signedURL") or res.get("signedUrl")
        return None


def build_object_storage(settings: Settings) -> ObjectStorage:
    if settings.supabase_configured:
        api_key = settings.SUPABASE_SERVICE_ROLE_KEY.strip() or settings.SUPABASE_ANON_KEY.strip()
        return SupabaseObjectStorage(
            supabase_url=settings.SUPABASE_URL,
            api_key=api_key,
            bucket=settings.SUPABASE_STORAGE_BUCKET,
            reports_bucket=settings.SUPABASE_REPORTS_BUCKET,
        )
    return LocalObjectStorage(settings.data_path)
