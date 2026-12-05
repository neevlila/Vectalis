from functools import lru_cache
from pathlib import Path
from typing import Literal
from pydantic import Field
from pydantic_settings import BaseSettings, SettingsConfigDict

BACKEND_DIR = Path(__file__).resolve().parents[2]


class Settings(BaseSettings):
    """Application settings loaded exclusively from environment / backend/.env."""

    model_config = SettingsConfigDict(
        env_file=str(BACKEND_DIR / ".env"),
        env_file_encoding="utf-8",
        extra="ignore",
    )

    APP_ENV: str = "development"
    LOG_LEVEL: str = "INFO"

    ALLOWED_ORIGINS: str = "http://localhost:5173,http://127.0.0.1:5173"
    MAX_UPLOAD_SIZE_MB: int = Field(default=10, ge=1, le=100)
    MAX_DATASET_ROWS: int = Field(default=100000, ge=100, le=1000000)

    LOCAL_JWT_SECRET: str = ""
    LOCAL_DATA_DIR: str = "data"
    FRONTEND_APP_URL: str = "http://localhost:5173"

    # Google OAuth 2.0 (server-side only; never expose Client Secret to frontend)
    GOOGLE_OAUTH_CLIENT_ID: str = ""
    GOOGLE_OAUTH_CLIENT_SECRET: str = ""
    GOOGLE_OAUTH_REDIRECT_URI: str = "http://localhost:8000/api/v1/auth/google/callback"
    SUPABASE_GOOGLE_OAUTH_ENABLED: bool = False

    # AI Routing
    AI_PRIMARY_PROVIDER: Literal["gemini", "nvidia_bolt"] = "gemini"
    AI_FALLBACK_PROVIDER: Literal["nvidia_bolt", "gemini", "none"] = "nvidia_bolt"
    AI_FALLBACK_ENABLED: bool = False

    # Primary AI Engine: Google Gemini
    GEMINI_API_KEY: str = ""
    GEMINI_MODEL: str = "gemini-2.5-flash"

    # Shared NVIDIA fallback key + per-model configs
    NVIDIA_API_KEY: str = ""

    NVIDIA_BOLT_ENABLED: bool = False
    NVIDIA_BOLT_MODEL: str = "nvidia/nemotron-3.5-bolt-e4b"
    NVIDIA_BOLT_URL: str = "https://integrate.api.nvidia.com/v1/chat/completions"
    NVIDIA_BOLT_API_KEY: str = ""

    NVIDIA_LIGHTNING_ENABLED: bool = False
    NVIDIA_LIGHTNING_MODEL: str = "nvidia/nemotron-3.5-lightning-30b-a3b"
    NVIDIA_LIGHTNING_URL: str = "https://integrate.api.nvidia.com/v1/chat/completions"
    NVIDIA_LIGHTNING_API_KEY: str = ""

    NVIDIA_SUPER_VL_ENABLED: bool = False
    NVIDIA_SUPER_VL_MODEL: str = "nvidia/nemotron-3.5-super-vl-120b-a12b"
    NVIDIA_SUPER_VL_URL: str = "https://integrate.api.nvidia.com/v1/chat/completions"
    NVIDIA_SUPER_VL_API_KEY: str = ""

    NVIDIA_EMBED_ENABLED: bool = False
    NVIDIA_EMBED_MODEL: str = "nvidia/nemotron-3.5-embed-1b"
    NVIDIA_EMBED_URL: str = "https://integrate.api.nvidia.com/v1/embeddings"
    NVIDIA_EMBED_API_KEY: str = ""

    NVIDIA_RERANK_ENABLED: bool = False
    NVIDIA_RERANK_MODEL: str = "nvidia/nemotron-3.5-rerank-1b"
    NVIDIA_RERANK_URL: str = (
        "https://ai.api.nvidia.com/v1/retrieval/nvidia/nemotron-3.5-rerank-1b/reranking"
    )
    NVIDIA_RERANK_API_KEY: str = ""

    NVIDIA_PARSE_ENABLED: bool = False
    NVIDIA_PARSE_MODEL: str = "nvidia/nemotron-3.5-parse"
    NVIDIA_PARSE_URL: str = "https://integrate.api.nvidia.com/v1/chat/completions"
    NVIDIA_PARSE_API_KEY: str = ""

    # Optional Predictive Analytics
    KUMO_TABULAR_ENABLED: bool = False
    KUMO_API_KEY: str = ""
    KUMO_API_URL: str = ""

    # Supabase
    SUPABASE_URL: str = ""
    SUPABASE_SERVICE_ROLE_KEY: str = ""
    SUPABASE_ANON_KEY: str = ""
    SUPABASE_JWT_SECRET: str = ""
    SUPABASE_STORAGE_BUCKET: str = "nexus-datasets"
    SUPABASE_REPORTS_BUCKET: str = "nexus-reports"
    DATABASE_URL: str = ""

    # Keep-Alive Health Check (optional shared secret header when configured)
    HEALTH_CHECK_SECRET: str = ""

    # Caching (In-process bounded TTL cache, zero Redis)
    CACHE_TTL_AUTH_SECONDS: int = Field(default=120, ge=10, le=900)
    CACHE_TTL_METADATA_SECONDS: int = Field(default=300, ge=10, le=3600)
    CACHE_TTL_COMPUTE_SECONDS: int = Field(default=180, ge=10, le=3600)

    # Atomic Rate Limiting (PostgreSQL RPC / SQLite, per 60s window)
    RATE_LIMIT_ENABLED: bool = True
    RATE_LIMIT_WINDOW_SECONDS: int = Field(default=60, ge=10, le=3600)
    RATE_LIMIT_GENERAL: int = Field(default=120, ge=5, le=10000)
    RATE_LIMIT_AUTH: int = Field(default=20, ge=3, le=1000)
    RATE_LIMIT_UPLOAD: int = Field(default=15, ge=2, le=500)
    RATE_LIMIT_AI: int = Field(default=25, ge=2, le=500)
    RATE_LIMIT_REPORT: int = Field(default=15, ge=2, le=500)
    RATE_LIMIT_JOB: int = Field(default=90, ge=10, le=2000)

    # Background Worker (Durable Supabase / SQLite Jobs)
    WORKER_ENABLED: bool = True
    WORKER_MAX_CONCURRENCY: int = Field(default=4, ge=1, le=32)
    JOB_MAX_RETRIES: int = Field(default=3, ge=1, le=10)
    JOB_TIMEOUT_SECONDS: int = Field(default=120, ge=15, le=600)
    JOB_MAX_CONCURRENT_PER_USER: int = Field(default=3, ge=1, le=20)
    JOB_LEASE_SECONDS: int = Field(default=120, ge=30, le=600)

    @property
    def rate_limit_backend(self) -> str:
        return "supabase_postgres" if self.supabase_configured else "sqlite_atomic"

    def resolve_nvidia_key(self, service_key: str) -> str:
        return service_key.strip() or self.NVIDIA_API_KEY.strip()

    @property
    def allowed_origins_list(self) -> list[str]:
        return [o.strip() for o in self.ALLOWED_ORIGINS.split(",") if o.strip()]

    @property
    def data_path(self) -> Path:
        p = Path(self.LOCAL_DATA_DIR)
        if not p.is_absolute():
            p = BACKEND_DIR / p
        p.mkdir(parents=True, exist_ok=True)
        return p

    @property
    def supabase_configured(self) -> bool:
        return bool(self.SUPABASE_URL.strip() and self.SUPABASE_ANON_KEY.strip())

    @property
    def has_supabase_admin(self) -> bool:
        return bool(self.supabase_configured and self.SUPABASE_SERVICE_ROLE_KEY.strip())

    @property
    def gemini_configured(self) -> bool:
        return bool(self.GEMINI_API_KEY.strip())

    @property
    def nvidia_bolt_configured(self) -> bool:
        return bool(self.NVIDIA_BOLT_ENABLED and self.resolve_nvidia_key(self.NVIDIA_BOLT_API_KEY))

    @property
    def nvidia_lightning_configured(self) -> bool:
        return bool(self.NVIDIA_LIGHTNING_ENABLED and self.resolve_nvidia_key(self.NVIDIA_LIGHTNING_API_KEY))

    @property
    def nvidia_super_vl_configured(self) -> bool:
        return bool(self.NVIDIA_SUPER_VL_ENABLED and self.resolve_nvidia_key(self.NVIDIA_SUPER_VL_API_KEY))

    @property
    def nvidia_embed_configured(self) -> bool:
        return bool(self.NVIDIA_EMBED_ENABLED and self.resolve_nvidia_key(self.NVIDIA_EMBED_API_KEY))

    @property
    def nvidia_configured(self) -> bool:
        return bool(self.NVIDIA_RERANK_ENABLED and self.resolve_nvidia_key(self.NVIDIA_RERANK_API_KEY))

    @property
    def nvidia_parse_configured(self) -> bool:
        return bool(self.NVIDIA_PARSE_ENABLED and self.resolve_nvidia_key(self.NVIDIA_PARSE_API_KEY))

    @property
    def kumo_tabular_configured(self) -> bool:
        return bool(self.KUMO_TABULAR_ENABLED and self.KUMO_API_KEY.strip() and self.KUMO_API_URL.strip())

    @property
    def google_oauth_configured(self) -> bool:
        return bool(self.GOOGLE_OAUTH_CLIENT_ID.strip() and self.GOOGLE_OAUTH_CLIENT_SECRET.strip())

    @property
    def supabase_google_oauth_configured(self) -> bool:
        return bool(self.SUPABASE_GOOGLE_OAUTH_ENABLED and self.SUPABASE_URL.strip() and self.SUPABASE_ANON_KEY.strip())

    @property
    def max_upload_bytes(self) -> int:
        return self.MAX_UPLOAD_SIZE_MB * 1024 * 1024


@lru_cache
def get_settings() -> Settings:
    return Settings()
