import asyncio
import hashlib
import json
import logging
import math
import sqlite3
import threading
import time
from collections import OrderedDict
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Literal

from fastapi import HTTPException, status

from app.core.config import Settings

logger = logging.getLogger("vectalis.infra")

CACHE_VERSION = "v1"
RateLimitClass = Literal["general", "auth", "upload", "ai", "report", "job"]


@dataclass
class RateLimitDecision:
    allowed: bool
    limit: int
    remaining: int
    retry_after: int
    backend: str


class _BoundedTTLCache:
    """Thread-safe bounded LRU + TTL in-memory cache."""

    def __init__(self, max_entries: int = 512, max_bytes: int = 64 * 1024 * 1024) -> None:
        self._lock = threading.Lock()
        self._items: OrderedDict[str, tuple[float, Any, int]] = OrderedDict()
        self._max_entries = max_entries
        self._max_bytes = max_bytes
        self._current_bytes = 0

    def get(self, key: str) -> Any | None:
        now = time.monotonic()
        with self._lock:
            entry = self._items.get(key)
            if entry is None:
                return None
            exp, val, size = entry
            if exp <= now:
                self._items.pop(key, None)
                self._current_bytes = max(0, self._current_bytes - size)
                return None
            self._items.move_to_end(key)
            return val

    def set(self, key: str, value: Any, ttl_seconds: int, size_bytes: int = 0) -> None:
        exp = time.monotonic() + max(1, ttl_seconds)
        with self._lock:
            if key in self._items:
                _, _, old_sz = self._items.pop(key)
                self._current_bytes = max(0, self._current_bytes - old_sz)
            while (
                len(self._items) >= self._max_entries
                or (size_bytes > 0 and self._current_bytes + size_bytes > self._max_bytes and self._items)
            ):
                _, (_, _, evicted_sz) = self._items.popitem(last=False)
                self._current_bytes = max(0, self._current_bytes - evicted_sz)
            if size_bytes <= self._max_bytes:
                self._items[key] = (exp, value, size_bytes)
                self._current_bytes += size_bytes

    def delete(self, key: str) -> None:
        with self._lock:
            entry = self._items.pop(key, None)
            if entry is not None:
                self._current_bytes = max(0, self._current_bytes - entry[2])

    def delete_prefix(self, prefix: str) -> int:
        with self._lock:
            keys = [k for k in self._items if k.startswith(prefix)]
            for k in keys:
                entry = self._items.pop(k, None)
                if entry is not None:
                    self._current_bytes = max(0, self._current_bytes - entry[2])
            return len(keys)

    def clear(self) -> None:
        with self._lock:
            self._items.clear()
            self._current_bytes = 0


class InfraService:
    """
    Zero-cost, Redis-free infrastructure service for:
    - Bounded in-process TTL/LRU caching (JSON metadata + Parquet bytes, user-isolated)
    - Concurrency-safe PostgreSQL (Supabase RPC) + atomic SQLite rate limiting
    - Cache telemetry & health summaries
    """

    def __init__(self, settings: Settings) -> None:
        self.settings = settings
        self._json_cache = _BoundedTTLCache(max_entries=512, max_bytes=16 * 1024 * 1024)
        self._parquet_cache = _BoundedTTLCache(max_entries=32, max_bytes=64 * 1024 * 1024)
        self._sqlite_lock = threading.Lock()
        self._rl_db_path = Path(settings.data_path) / "rate_limits.db"
        self._init_sqlite_rl()
        self.cache_hits = 0
        self.cache_misses = 0
        self.rate_limit_blocks = 0

    def _connect_sqlite(self) -> sqlite3.Connection:
        conn = sqlite3.connect(self._rl_db_path, timeout=5.0, isolation_level=None)
        conn.row_factory = sqlite3.Row
        return conn

    def _init_sqlite_rl(self) -> None:
        with self._sqlite_lock:
            with self._connect_sqlite() as conn:
                conn.execute("PRAGMA journal_mode=WAL;")
                conn.execute(
                    """
                    CREATE TABLE IF NOT EXISTS api_rate_limits (
                        rate_key TEXT PRIMARY KEY,
                        window_started_at REAL NOT NULL,
                        request_count INTEGER NOT NULL DEFAULT 0,
                        updated_at REAL NOT NULL
                    );
                    """
                )

    async def close(self) -> None:
        self._json_cache.clear()
        self._parquet_cache.clear()

    # ── User-Isolated Versioned Keys ───────────────────────────────────────────
    @staticmethod
    def token_cache_key(token: str) -> str:
        digest = hashlib.sha256(token.encode("utf-8")).hexdigest()[:32]
        return f"{CACHE_VERSION}:auth:{digest}"

    @staticmethod
    def user_key(user_id: str, *parts: str) -> str:
        safe_parts = ":".join(str(p).replace(":", "_") for p in parts)
        return f"{CACHE_VERSION}:u:{user_id}:{safe_parts}"

    @staticmethod
    def hash_payload(payload: Any) -> str:
        raw = json.dumps(payload, sort_keys=True, default=str)
        return hashlib.sha256(raw.encode("utf-8")).hexdigest()[:16]

    # ── Bounded TTL Cache Operations ───────────────────────────────────────────
    async def get_json(self, key: str) -> Any | None:
        val = self._json_cache.get(key)
        if val is not None:
            self.cache_hits += 1
            return val
        self.cache_misses += 1
        return None

    async def set_json(self, key: str, value: Any, ttl_seconds: int) -> None:
        encoded = json.dumps(value, default=str)
        self._json_cache.set(key, value, ttl_seconds=ttl_seconds, size_bytes=len(encoded))

    async def delete_pattern(self, prefix: str) -> None:
        self._json_cache.delete_prefix(prefix)

    async def invalidate_dataset(self, user_id: str, dataset_id: str | None = None) -> None:
        await self.delete_pattern(self.user_key(user_id, "datasets"))
        await self.delete_pattern(self.user_key(user_id, "dashboards"))
        await self.delete_pattern(self.user_key(user_id, "dash"))
        if dataset_id:
            await self.delete_pattern(self.user_key(user_id, "ds", dataset_id))
            self._parquet_cache.delete_prefix(self.user_key(user_id, "parquet", dataset_id))
        else:
            self._parquet_cache.delete_prefix(self.user_key(user_id, "parquet"))

    async def invalidate_dashboard(self, user_id: str, dashboard_id: str | None = None) -> None:
        await self.delete_pattern(self.user_key(user_id, "dashboards"))
        if dashboard_id:
            await self.delete_pattern(self.user_key(user_id, "dash", dashboard_id))

    async def invalidate_user_profile(self, user_id: str) -> None:
        await self.delete_pattern(self.user_key(user_id, "profile"))

    def get_cached_parquet(self, user_id: str, storage_path: str) -> bytes | None:
        key = self.user_key(user_id, "parquet", storage_path)
        val = self._parquet_cache.get(key)
        if val is not None:
            self.cache_hits += 1
            return val
        return None

    def set_cached_parquet(self, user_id: str, storage_path: str, content: bytes) -> None:
        if len(content) > 16 * 1024 * 1024:
            return
        key = self.user_key(user_id, "parquet", storage_path)
        self._parquet_cache.set(key, content, ttl_seconds=self.settings.CACHE_TTL_COMPUTE_SECONDS, size_bytes=len(content))

    # ── Concurrency-Safe Rate Limiting (PostgreSQL RPC + SQLite Atomic) ────────
    def _limit_for_class(self, op_class: RateLimitClass) -> int:
        mapping = {
            "general": self.settings.RATE_LIMIT_GENERAL,
            "auth": self.settings.RATE_LIMIT_AUTH,
            "upload": self.settings.RATE_LIMIT_UPLOAD,
            "ai": self.settings.RATE_LIMIT_AI,
            "report": self.settings.RATE_LIMIT_REPORT,
            "job": self.settings.RATE_LIMIT_JOB,
        }
        return mapping.get(op_class, self.settings.RATE_LIMIT_GENERAL)

    @staticmethod
    def _format_rate_key(op_class: RateLimitClass, subject: str) -> tuple[str, bool]:
        """Return (rate_key, is_user_scoped). User keys match Postgres RLS `u:<uid>:<op_class>`."""
        if subject.startswith("user:"):
            uid = subject.split(":", 1)[1].strip()
            return f"u:{uid}:{op_class}", True
        return f"ip:{op_class}:{subject}", False

    def _sqlite_atomic_rate_limit(self, rl_key: str, limit: int, window_seconds: int) -> RateLimitDecision:
        now = time.time()
        with self._sqlite_lock:
            with self._connect_sqlite() as conn:
                conn.execute("BEGIN IMMEDIATE")
                try:
                    row = conn.execute(
                        "SELECT window_started_at, request_count FROM api_rate_limits WHERE rate_key = ?",
                        (rl_key,),
                    ).fetchone()
                    if row is None or (float(row["window_started_at"]) + window_seconds) <= now:
                        window_start = now
                        count = 1
                        conn.execute(
                            """
                            INSERT INTO api_rate_limits (rate_key, window_started_at, request_count, updated_at)
                            VALUES (?, ?, 1, ?)
                            ON CONFLICT(rate_key) DO UPDATE SET
                                window_started_at = excluded.window_started_at,
                                request_count = 1,
                                updated_at = excluded.updated_at
                            """,
                            (rl_key, window_start, now),
                        )
                    else:
                        window_start = float(row["window_started_at"])
                        prev = int(row["request_count"])
                        count = (limit + 1) if prev >= limit else (prev + 1)
                        conn.execute(
                            "UPDATE api_rate_limits SET request_count = ?, updated_at = ? WHERE rate_key = ?",
                            (count, now, rl_key),
                        )
                    conn.execute("COMMIT")
                except Exception:
                    conn.execute("ROLLBACK")
                    raise

        allowed = count <= limit
        remaining = max(0, limit - count)
        retry_after = 0 if allowed else max(1, math.ceil((window_start + window_seconds) - now))
        return RateLimitDecision(
            allowed=allowed,
            limit=limit,
            remaining=remaining,
            retry_after=retry_after,
            backend="sqlite_atomic",
        )

    async def check_rate_limit(
        self,
        op_class: RateLimitClass,
        subject: str,
        limit_override: int | None = None,
        *,
        repo: Any | None = None,
        local_only: bool = False,
    ) -> RateLimitDecision:
        if not self.settings.RATE_LIMIT_ENABLED:
            return RateLimitDecision(allowed=True, limit=9999, remaining=9999, retry_after=0, backend="disabled")

        limit = limit_override or self._limit_for_class(op_class)
        window_seconds = self.settings.RATE_LIMIT_WINDOW_SECONDS
        rl_key, is_user_scoped = self._format_rate_key(op_class, subject)

        # Use Supabase PostgreSQL atomic RPC when a Supabase repo is provided (unless local_only=True)
        if not local_only and repo is not None and hasattr(repo, "rpc_rate_limit"):
            client = None
            if is_user_scoped and hasattr(repo, "_db"):
                client = repo._db()
            elif not is_user_scoped and getattr(repo, "admin", None) is not None:
                client = repo.admin
            if client is not None:
                try:
                    row = await asyncio.to_thread(
                        repo.rpc_rate_limit,
                        client,
                        rl_key,
                        limit,
                        window_seconds,
                    )
                    if row is not None:
                        return RateLimitDecision(
                            allowed=bool(row.get("allowed", False)),
                            limit=limit,
                            remaining=int(row.get("remaining", 0)),
                            retry_after=int(row.get("retry_after_seconds", 0)),
                            backend="supabase_postgres",
                        )
                except Exception as exc:
                    logger.warning("Supabase Postgres rate limiter fallback to sqlite_atomic (%s)", type(exc).__name__)
                    if op_class in ("ai", "upload", "report"):
                        limit = max(1, limit // 2)

        return self._sqlite_atomic_rate_limit(rl_key, limit, window_seconds)

    async def enforce_rate_limit(
        self,
        op_class: RateLimitClass,
        subject: str,
        limit_override: int | None = None,
        *,
        repo: Any | None = None,
        local_only: bool = False,
    ) -> RateLimitDecision:
        decision = await self.check_rate_limit(
            op_class,
            subject,
            limit_override=limit_override,
            repo=repo,
            local_only=local_only,
        )
        if not decision.allowed:
            self.rate_limit_blocks += 1
            raise HTTPException(
                status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                detail="Rate limit exceeded. Please wait before retrying.",
                headers={
                    "Retry-After": str(decision.retry_after),
                    "X-RateLimit-Limit": str(decision.limit),
                    "X-RateLimit-Remaining": "0",
                    "X-RateLimit-Backend": decision.backend,
                },
            )
        return decision

    def status_summary(self) -> dict[str, Any]:
        return {
            "rate_limit_backend": "supabase_postgres" if self.settings.supabase_configured else "sqlite_atomic",
            "cache_mode": "bounded_in_memory_ttl",
            "cache_hits": self.cache_hits,
            "cache_misses": self.cache_misses,
            "rate_limit_blocks": self.rate_limit_blocks,
        }
