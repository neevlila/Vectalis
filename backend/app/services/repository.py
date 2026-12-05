import json
import secrets
import sqlite3
import uuid
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Protocol

import httpx
from fastapi import HTTPException, status
from supabase import Client, ClientOptions, create_client

from app.core.config import Settings
from app.core.security import create_access_token, hash_password, verify_password
from app.schemas.ai import AIMessageRecord
from app.schemas.auth import AuthResponse, UserProfile
from app.schemas.dashboard import DashboardRecord, DashboardSpec, DashboardVersionRecord
from app.schemas.dataset import (
    CleaningEvent,
    ColumnProfile,
    DatasetDependentsResponse,
    DatasetMetadata,
    DatasetQuality,
    DependentDashboardRef,
    DependentReportRef,
)
from app.schemas.job import JobRecord, JobStatus, JobType
from app.schemas.report import ReportRecord


def _now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def _parse_dt(val: Any) -> datetime:
    if isinstance(val, datetime):
        return val
    return datetime.fromisoformat(str(val).replace("Z", "+00:00"))


class DataRepository(Protocol):
    def signup(self, email: str, password: str, full_name: str) -> AuthResponse: ...
    def login(self, email: str, password: str) -> AuthResponse: ...
    def upsert_oauth_user(
        self,
        email: str,
        full_name: str,
        *,
        google_id_token: str | None = None,
        supabase_access_token: str | None = None,
        avatar_url: str = "",
    ) -> AuthResponse: ...
    def get_profile(
        self,
        user_id: str,
        *,
        email_hint: str = "",
        full_name_hint: str = "",
        avatar_hint: str = "",
    ) -> UserProfile | None: ...
    def update_profile(
        self,
        user_id: str,
        full_name: str | None,
        theme: str | None,
        allow_dataset_deletion: bool | None = None,
    ) -> UserProfile: ...

    def create_dataset(
        self,
        dataset_id: str,
        user_id: str,
        name: str,
        original_filename: str,
        file_format: str,
        file_size_bytes: int,
        storage_path: str,
        row_count: int,
        column_count: int,
        columns: list[ColumnProfile],
        quality: DatasetQuality,
    ) -> DatasetMetadata: ...
    def list_datasets(self, user_id: str) -> list[DatasetMetadata]: ...
    def get_dataset(self, user_id: str, dataset_id: str) -> tuple[DatasetMetadata, str]: ...
    def update_dataset_profile(
        self,
        user_id: str,
        dataset_id: str,
        row_count: int,
        column_count: int,
        columns: list[ColumnProfile],
        quality: DatasetQuality,
        cleaning_history: list[CleaningEvent],
    ) -> DatasetMetadata: ...
    def get_dataset_dependents(self, user_id: str, dataset_id: str) -> DatasetDependentsResponse: ...
    def delete_dataset(self, user_id: str, dataset_id: str) -> tuple[str, list[str]]: ...

    def create_dashboard(
        self, user_id: str, dataset_id: str, title: str, description: str, spec: DashboardSpec
    ) -> DashboardRecord: ...
    def list_dashboards(self, user_id: str) -> list[DashboardRecord]: ...
    def get_dashboard(self, user_id: str, dashboard_id: str) -> DashboardRecord: ...
    def update_dashboard(
        self,
        user_id: str,
        dashboard_id: str,
        title: str | None,
        description: str | None,
        spec: DashboardSpec | None,
        change_summary: str,
        existing: DashboardRecord | None = None,
    ) -> DashboardRecord: ...
    def list_dashboard_versions(self, user_id: str, dashboard_id: str) -> list[DashboardVersionRecord]: ...
    def delete_dashboard(self, user_id: str, dashboard_id: str) -> None: ...

    def append_ai_messages(
        self,
        user_id: str,
        dashboard_id: str,
        dataset_id: str,
        user_msg: str,
        assistant_msg: str,
        metadata: dict[str, Any],
    ) -> list[AIMessageRecord]: ...
    def list_ai_messages(self, user_id: str, dashboard_id: str) -> list[AIMessageRecord]: ...

    def create_report(
        self,
        report_id: str,
        user_id: str,
        dashboard_id: str,
        title: str,
        export_format: str,
        storage_path: str,
        file_size_bytes: int,
        summary_text: str,
        dataset_id: str | None = None,
    ) -> ReportRecord: ...
    def list_reports(self, user_id: str) -> list[ReportRecord]: ...
    def get_report(self, user_id: str, report_id: str) -> tuple[ReportRecord, str]: ...
    def delete_report(self, user_id: str, report_id: str) -> str: ...

    def create_job(
        self,
        user_id: str,
        job_type: JobType,
        *,
        idempotency_key: str | None = None,
        related_dataset_id: str | None = None,
        related_dashboard_id: str | None = None,
        stage_id: str = "queued",
        stage_label: str = "Queued for background worker",
        job_id: str | None = None,
    ) -> JobRecord: ...
    def find_active_idempotent_job(
        self, user_id: str, job_type: JobType, idempotency_key: str
    ) -> JobRecord | None: ...
    def get_job(self, user_id: str, job_id: str) -> JobRecord: ...
    def list_jobs(self, user_id: str, limit: int = 20) -> list[JobRecord]: ...
    def update_job(
        self,
        user_id: str,
        job_id: str,
        *,
        status_val: JobStatus | None = None,
        progress: int | None = None,
        stage_id: str | None = None,
        stage_label: str | None = None,
        related_dataset_id: str | None = None,
        related_dashboard_id: str | None = None,
        related_report_id: str | None = None,
        result_metadata: dict[str, Any] | None = None,
        safe_error_message: str | None = None,
        retry_count: int | None = None,
        worker_id: str | None = None,
        lease_expires_at: str | None = None,
        started_at: str | None = None,
        completed_at: str | None = None,
    ) -> JobRecord: ...
    def count_active_jobs(self, user_id: str) -> int: ...
    def claim_job(
        self, job_id: str | None = None, worker_id: str = "inline-worker", lease_seconds: int = 120
    ) -> JobRecord | None: ...
    def reclaim_expired_jobs(self, user_id: str | None = None) -> int: ...
    def cancel_job(self, user_id: str, job_id: str) -> JobRecord: ...


class LocalSQLiteRepository:
    """SQLite repository matching the Supabase schema with strict user_id ownership checks."""

    def __init__(self, settings: Settings) -> None:
        self.settings = settings
        self.db_path = Path(settings.data_path) / "nexus_bi.db"
        self._init_db()

    def _connect(self) -> sqlite3.Connection:
        conn = sqlite3.connect(self.db_path, check_same_thread=False)
        conn.row_factory = sqlite3.Row
        conn.execute("PRAGMA foreign_keys = ON;")
        return conn

    def _init_db(self) -> None:
        with self._connect() as conn:
            conn.executescript(
                """
                CREATE TABLE IF NOT EXISTS profiles (
                    id TEXT PRIMARY KEY,
                    email TEXT NOT NULL UNIQUE,
                    password_hash TEXT NOT NULL,
                    full_name TEXT NOT NULL DEFAULT '',
                    theme TEXT NOT NULL DEFAULT 'dark',
                    allow_dataset_deletion INTEGER NOT NULL DEFAULT 1,
                    created_at TEXT NOT NULL,
                    updated_at TEXT NOT NULL
                );
                CREATE TABLE IF NOT EXISTS datasets (
                    id TEXT PRIMARY KEY,
                    user_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
                    name TEXT NOT NULL,
                    original_filename TEXT NOT NULL,
                    file_format TEXT NOT NULL,
                    file_size_bytes INTEGER NOT NULL,
                    storage_path TEXT NOT NULL,
                    row_count INTEGER NOT NULL,
                    column_count INTEGER NOT NULL,
                    columns_json TEXT NOT NULL,
                    quality_json TEXT NOT NULL,
                    cleaning_history_json TEXT NOT NULL DEFAULT '[]',
                    created_at TEXT NOT NULL,
                    updated_at TEXT NOT NULL
                );
                CREATE TABLE IF NOT EXISTS dashboards (
                    id TEXT PRIMARY KEY,
                    user_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
                    dataset_id TEXT NOT NULL REFERENCES datasets(id) ON DELETE CASCADE,
                    title TEXT NOT NULL,
                    description TEXT NOT NULL DEFAULT '',
                    spec_json TEXT NOT NULL,
                    current_version INTEGER NOT NULL DEFAULT 1,
                    created_at TEXT NOT NULL,
                    updated_at TEXT NOT NULL
                );
                CREATE TABLE IF NOT EXISTS dashboard_versions (
                    id TEXT PRIMARY KEY,
                    dashboard_id TEXT NOT NULL REFERENCES dashboards(id) ON DELETE CASCADE,
                    user_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
                    version_number INTEGER NOT NULL,
                    change_summary TEXT NOT NULL DEFAULT '',
                    spec_json TEXT NOT NULL,
                    created_at TEXT NOT NULL
                );
                CREATE TABLE IF NOT EXISTS ai_conversations (
                    id TEXT PRIMARY KEY,
                    user_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
                    dashboard_id TEXT NOT NULL REFERENCES dashboards(id) ON DELETE CASCADE,
                    dataset_id TEXT NOT NULL REFERENCES datasets(id) ON DELETE CASCADE,
                    created_at TEXT NOT NULL,
                    updated_at TEXT NOT NULL,
                    UNIQUE(user_id, dashboard_id)
                );
                CREATE TABLE IF NOT EXISTS ai_messages (
                    id TEXT PRIMARY KEY,
                    conversation_id TEXT NOT NULL REFERENCES ai_conversations(id) ON DELETE CASCADE,
                    user_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
                    role TEXT NOT NULL,
                    content TEXT NOT NULL,
                    metadata_json TEXT NOT NULL DEFAULT '{}',
                    created_at TEXT NOT NULL
                );
                CREATE TABLE IF NOT EXISTS reports (
                    id TEXT PRIMARY KEY,
                    user_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
                    dashboard_id TEXT NOT NULL REFERENCES dashboards(id) ON DELETE CASCADE,
                    title TEXT NOT NULL,
                    export_format TEXT NOT NULL,
                    storage_path TEXT NOT NULL,
                    file_size_bytes INTEGER NOT NULL DEFAULT 0,
                    status TEXT NOT NULL DEFAULT 'completed',
                    summary_text TEXT NOT NULL DEFAULT '',
                    created_at TEXT NOT NULL
                );
                CREATE TABLE IF NOT EXISTS jobs (
                    id TEXT PRIMARY KEY,
                    user_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
                    job_type TEXT NOT NULL,
                    status TEXT NOT NULL DEFAULT 'queued',
                    progress INTEGER NOT NULL DEFAULT 0,
                    stage_id TEXT NOT NULL DEFAULT 'queued',
                    stage_label TEXT NOT NULL DEFAULT 'Queued for processing',
                    idempotency_key TEXT,
                    related_dataset_id TEXT REFERENCES datasets(id) ON DELETE SET NULL,
                    related_dashboard_id TEXT REFERENCES dashboards(id) ON DELETE SET NULL,
                    related_report_id TEXT REFERENCES reports(id) ON DELETE SET NULL,
                    result_metadata TEXT NOT NULL DEFAULT '{}',
                    safe_error_message TEXT,
                    retry_count INTEGER NOT NULL DEFAULT 0,
                    worker_id TEXT,
                    lease_expires_at TEXT,
                    created_at TEXT NOT NULL,
                    started_at TEXT,
                    completed_at TEXT
                );
                """
            )
            try:
                conn.execute("ALTER TABLE profiles ADD COLUMN allow_dataset_deletion INTEGER NOT NULL DEFAULT 1")
            except sqlite3.OperationalError:
                pass
            for col_sql in (
                "ALTER TABLE jobs ADD COLUMN worker_id TEXT",
                "ALTER TABLE jobs ADD COLUMN lease_expires_at TEXT",
            ):
                try:
                    conn.execute(col_sql)
                except sqlite3.OperationalError:
                    pass

    def _row_to_profile(self, row: sqlite3.Row) -> UserProfile:
        keys = row.keys()
        allow_del = bool(row["allow_dataset_deletion"]) if "allow_dataset_deletion" in keys else True
        return UserProfile(
            id=row["id"],
            email=row["email"],
            full_name=row["full_name"],
            theme=row["theme"],
            allow_dataset_deletion=allow_del,
            created_at=_parse_dt(row["created_at"]),
        )

    def signup(self, email: str, password: str, full_name: str) -> AuthResponse:
        norm_email = email.strip().lower()
        now = _now_iso()
        user_id = str(uuid.uuid4())
        pw_hash = hash_password(password)
        with self._connect() as conn:
            existing = conn.execute("SELECT id FROM profiles WHERE email = ?", (norm_email,)).fetchone()
            if existing:
                raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="An account with this email already exists.")
            conn.execute(
                "INSERT INTO profiles (id, email, password_hash, full_name, theme, created_at, updated_at) VALUES (?, ?, ?, ?, 'dark', ?, ?)",
                (user_id, norm_email, pw_hash, full_name.strip(), now, now),
            )
            row = conn.execute("SELECT * FROM profiles WHERE id = ?", (user_id,)).fetchone()
        user = self._row_to_profile(row)
        token = create_access_token(user.id, user.email, self.settings)
        return AuthResponse(access_token=token, user=user)

    def login(self, email: str, password: str) -> AuthResponse:
        norm_email = email.strip().lower()
        with self._connect() as conn:
            row = conn.execute("SELECT * FROM profiles WHERE email = ?", (norm_email,)).fetchone()
        if not row or not verify_password(password, row["password_hash"]):
            raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid email or password.")
        user = self._row_to_profile(row)
        token = create_access_token(user.id, user.email, self.settings)
        return AuthResponse(access_token=token, user=user)

    def upsert_oauth_user(
        self,
        email: str,
        full_name: str,
        *,
        google_id_token: str | None = None,
        supabase_access_token: str | None = None,
        avatar_url: str = "",
    ) -> AuthResponse:
        norm_email = email.strip().lower()
        now = _now_iso()
        with self._connect() as conn:
            row = conn.execute("SELECT * FROM profiles WHERE email = ?", (norm_email,)).fetchone()
            if row:
                if not row["full_name"] and full_name.strip():
                    conn.execute(
                        "UPDATE profiles SET full_name = ?, updated_at = ? WHERE id = ?",
                        (full_name.strip(), now, row["id"]),
                    )
                    row = conn.execute("SELECT * FROM profiles WHERE id = ?", (row["id"],)).fetchone()
            else:
                user_id = str(uuid.uuid4())
                # Random unguessable secret hash for OAuth-provisioned accounts
                pw_hash = hash_password(secrets.token_urlsafe(32))
                conn.execute(
                    "INSERT INTO profiles (id, email, password_hash, full_name, theme, created_at, updated_at) VALUES (?, ?, ?, ?, 'dark', ?, ?)",
                    (user_id, norm_email, pw_hash, full_name.strip(), now, now),
                )
                row = conn.execute("SELECT * FROM profiles WHERE id = ?", (user_id,)).fetchone()
        user = self._row_to_profile(row)
        token = create_access_token(user.id, user.email, self.settings)
        return AuthResponse(access_token=token, user=user)

    def get_profile(
        self,
        user_id: str,
        *,
        email_hint: str = "",
        full_name_hint: str = "",
        avatar_hint: str = "",
    ) -> UserProfile | None:
        with self._connect() as conn:
            row = conn.execute("SELECT * FROM profiles WHERE id = ?", (user_id,)).fetchone()
        return self._row_to_profile(row) if row else None

    def update_profile(
        self,
        user_id: str,
        full_name: str | None,
        theme: str | None,
        allow_dataset_deletion: bool | None = None,
    ) -> UserProfile:
        with self._connect() as conn:
            row = conn.execute("SELECT * FROM profiles WHERE id = ?", (user_id,)).fetchone()
            if not row:
                raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Profile not found.")
            new_name = full_name.strip() if full_name is not None else row["full_name"]
            new_theme = theme if theme in ("dark", "light") else row["theme"]
            current_allow = bool(row["allow_dataset_deletion"]) if "allow_dataset_deletion" in row.keys() else True
            new_allow = int(allow_dataset_deletion) if allow_dataset_deletion is not None else int(current_allow)
            conn.execute(
                "UPDATE profiles SET full_name = ?, theme = ?, allow_dataset_deletion = ?, updated_at = ? WHERE id = ?",
                (new_name, new_theme, new_allow, _now_iso(), user_id),
            )
            updated = conn.execute("SELECT * FROM profiles WHERE id = ?", (user_id,)).fetchone()
        return self._row_to_profile(updated)

    def _row_to_dataset(self, row: sqlite3.Row) -> DatasetMetadata:
        return DatasetMetadata(
            id=row["id"],
            user_id=row["user_id"],
            name=row["name"],
            original_filename=row["original_filename"],
            file_format=row["file_format"],
            file_size_bytes=row["file_size_bytes"],
            row_count=row["row_count"],
            column_count=row["column_count"],
            columns=[ColumnProfile.model_validate(c) for c in json.loads(row["columns_json"])],
            quality=DatasetQuality.model_validate(json.loads(row["quality_json"])),
            cleaning_history=[CleaningEvent.model_validate(e) for e in json.loads(row["cleaning_history_json"])],
            created_at=_parse_dt(row["created_at"]),
            updated_at=_parse_dt(row["updated_at"]),
        )

    def create_dataset(
        self,
        dataset_id: str,
        user_id: str,
        name: str,
        original_filename: str,
        file_format: str,
        file_size_bytes: int,
        storage_path: str,
        row_count: int,
        column_count: int,
        columns: list[ColumnProfile],
        quality: DatasetQuality,
    ) -> DatasetMetadata:
        now = _now_iso()
        cols_json = json.dumps([c.model_dump() for c in columns])
        qual_json = json.dumps(quality.model_dump())
        with self._connect() as conn:
            conn.execute(
                """
                INSERT INTO datasets
                (id, user_id, name, original_filename, file_format, file_size_bytes, storage_path,
                 row_count, column_count, columns_json, quality_json, cleaning_history_json, created_at, updated_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '[]', ?, ?)
                """,
                (
                    dataset_id, user_id, name, original_filename, file_format, file_size_bytes, storage_path,
                    row_count, column_count, cols_json, qual_json, now, now,
                ),
            )
            row = conn.execute("SELECT * FROM datasets WHERE id = ? AND user_id = ?", (dataset_id, user_id)).fetchone()
        return self._row_to_dataset(row)

    def list_datasets(self, user_id: str) -> list[DatasetMetadata]:
        with self._connect() as conn:
            rows = conn.execute(
                "SELECT * FROM datasets WHERE user_id = ? ORDER BY created_at DESC", (user_id,)
            ).fetchall()
        return [self._row_to_dataset(r) for r in rows]

    def get_dataset(self, user_id: str, dataset_id: str) -> tuple[DatasetMetadata, str]:
        with self._connect() as conn:
            row = conn.execute(
                "SELECT * FROM datasets WHERE id = ? AND user_id = ?", (dataset_id, user_id)
            ).fetchone()
        if not row:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Dataset not found.")
        return self._row_to_dataset(row), row["storage_path"]

    def update_dataset_profile(
        self,
        user_id: str,
        dataset_id: str,
        row_count: int,
        column_count: int,
        columns: list[ColumnProfile],
        quality: DatasetQuality,
        cleaning_history: list[CleaningEvent],
    ) -> DatasetMetadata:
        now = _now_iso()
        with self._connect() as conn:
            cur = conn.execute(
                """
                UPDATE datasets
                SET row_count = ?, column_count = ?, columns_json = ?, quality_json = ?,
                    cleaning_history_json = ?, updated_at = ?
                WHERE id = ? AND user_id = ?
                """,
                (
                    row_count,
                    column_count,
                    json.dumps([c.model_dump() for c in columns]),
                    json.dumps(quality.model_dump()),
                    json.dumps([e.model_dump(mode="json") for e in cleaning_history]),
                    now,
                    dataset_id,
                    user_id,
                ),
            )
            if cur.rowcount == 0:
                raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Dataset not found.")
            row = conn.execute("SELECT * FROM datasets WHERE id = ? AND user_id = ?", (dataset_id, user_id)).fetchone()
        return self._row_to_dataset(row)

    def get_dataset_dependents(self, user_id: str, dataset_id: str) -> DatasetDependentsResponse:
        with self._connect() as conn:
            ds_row = conn.execute(
                "SELECT id, name FROM datasets WHERE id = ? AND user_id = ?", (dataset_id, user_id)
            ).fetchone()
            if not ds_row:
                raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Dataset not found.")
            dash_rows = conn.execute(
                "SELECT id, title FROM dashboards WHERE dataset_id = ? AND user_id = ?",
                (dataset_id, user_id),
            ).fetchall()
            rep_rows = conn.execute(
                """
                SELECT r.id, r.title, r.export_format
                FROM reports r
                JOIN dashboards d ON r.dashboard_id = d.id
                WHERE d.dataset_id = ? AND r.user_id = ?
                """,
                (dataset_id, user_id),
            ).fetchall()
        return DatasetDependentsResponse(
            dataset_id=ds_row["id"],
            dataset_name=ds_row["name"],
            dependent_dashboards=[DependentDashboardRef(id=r["id"], title=r["title"]) for r in dash_rows],
            dependent_reports=[
                DependentReportRef(id=r["id"], title=r["title"], export_format=r["export_format"])
                for r in rep_rows
            ],
        )

    def delete_dataset(self, user_id: str, dataset_id: str) -> tuple[str, list[str]]:
        with self._connect() as conn:
            row = conn.execute(
                "SELECT storage_path FROM datasets WHERE id = ? AND user_id = ?", (dataset_id, user_id)
            ).fetchone()
            if not row:
                raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Dataset not found.")
            rep_rows = conn.execute(
                """
                SELECT r.storage_path
                FROM reports r
                JOIN dashboards d ON r.dashboard_id = d.id
                WHERE d.dataset_id = ? AND r.user_id = ?
                """,
                (dataset_id, user_id),
            ).fetchall()
            report_paths = [r["storage_path"] for r in rep_rows]
            conn.execute("DELETE FROM datasets WHERE id = ? AND user_id = ?", (dataset_id, user_id))
            return row["storage_path"], report_paths

    def _row_to_dashboard(self, row: sqlite3.Row) -> DashboardRecord:
        return DashboardRecord(
            id=row["id"],
            user_id=row["user_id"],
            dataset_id=row["dataset_id"],
            title=row["title"],
            description=row["description"],
            spec=DashboardSpec.model_validate(json.loads(row["spec_json"])),
            current_version=row["current_version"],
            created_at=_parse_dt(row["created_at"]),
            updated_at=_parse_dt(row["updated_at"]),
        )

    def create_dashboard(
        self, user_id: str, dataset_id: str, title: str, description: str, spec: DashboardSpec
    ) -> DashboardRecord:
        dash_id = str(uuid.uuid4())
        ver_id = str(uuid.uuid4())
        now = _now_iso()
        spec_str = json.dumps(spec.model_dump())
        with self._connect() as conn:
            conn.execute(
                """
                INSERT INTO dashboards (id, user_id, dataset_id, title, description, spec_json, current_version, created_at, updated_at)
                VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?)
                """,
                (dash_id, user_id, dataset_id, title, description, spec_str, now, now),
            )
            conn.execute(
                """
                INSERT INTO dashboard_versions (id, dashboard_id, user_id, version_number, change_summary, spec_json, created_at)
                VALUES (?, ?, ?, 1, 'Initial version', ?, ?)
                """,
                (ver_id, dash_id, user_id, spec_str, now),
            )
            row = conn.execute("SELECT * FROM dashboards WHERE id = ? AND user_id = ?", (dash_id, user_id)).fetchone()
        return self._row_to_dashboard(row)

    def list_dashboards(self, user_id: str) -> list[DashboardRecord]:
        with self._connect() as conn:
            rows = conn.execute(
                "SELECT * FROM dashboards WHERE user_id = ? ORDER BY updated_at DESC", (user_id,)
            ).fetchall()
        return [self._row_to_dashboard(r) for r in rows]

    def get_dashboard(self, user_id: str, dashboard_id: str) -> DashboardRecord:
        with self._connect() as conn:
            row = conn.execute(
                "SELECT * FROM dashboards WHERE id = ? AND user_id = ?", (dashboard_id, user_id)
            ).fetchone()
        if not row:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Dashboard not found.")
        return self._row_to_dashboard(row)

    def update_dashboard(
        self,
        user_id: str,
        dashboard_id: str,
        title: str | None,
        description: str | None,
        spec: DashboardSpec | None,
        change_summary: str,
        existing: DashboardRecord | None = None,
    ) -> DashboardRecord:
        now = _now_iso()
        with self._connect() as conn:
            row = conn.execute(
                "SELECT * FROM dashboards WHERE id = ? AND user_id = ?", (dashboard_id, user_id)
            ).fetchone()
            if not row:
                raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Dashboard not found.")
            new_spec = spec if spec is not None else DashboardSpec.model_validate(json.loads(row["spec_json"]))
            new_title = title if title is not None else (new_spec.title if spec is not None else row["title"])
            new_desc = description if description is not None else (new_spec.description if spec is not None else row["description"])
            next_ver = int(row["current_version"]) + 1
            spec_str = json.dumps(new_spec.model_dump())

            conn.execute(
                """
                UPDATE dashboards
                SET title = ?, description = ?, spec_json = ?, current_version = ?, updated_at = ?
                WHERE id = ? AND user_id = ?
                """,
                (new_title, new_desc, spec_str, next_ver, now, dashboard_id, user_id),
            )
            conn.execute(
                """
                INSERT INTO dashboard_versions (id, dashboard_id, user_id, version_number, change_summary, spec_json, created_at)
                VALUES (?, ?, ?, ?, ?, ?, ?)
                """,
                (str(uuid.uuid4()), dashboard_id, user_id, next_ver, change_summary, spec_str, now),
            )
            updated = conn.execute("SELECT * FROM dashboards WHERE id = ? AND user_id = ?", (dashboard_id, user_id)).fetchone()
        return self._row_to_dashboard(updated)

    def list_dashboard_versions(self, user_id: str, dashboard_id: str) -> list[DashboardVersionRecord]:
        with self._connect() as conn:
            rows = conn.execute(
                """
                SELECT * FROM dashboard_versions
                WHERE dashboard_id = ? AND user_id = ?
                ORDER BY version_number DESC
                """,
                (dashboard_id, user_id),
            ).fetchall()
        return [
            DashboardVersionRecord(
                id=r["id"],
                dashboard_id=r["dashboard_id"],
                version_number=r["version_number"],
                change_summary=r["change_summary"],
                spec=DashboardSpec.model_validate(json.loads(r["spec_json"])),
                created_at=_parse_dt(r["created_at"]),
            )
            for r in rows
        ]

    def delete_dashboard(self, user_id: str, dashboard_id: str) -> None:
        with self._connect() as conn:
            cur = conn.execute("DELETE FROM dashboards WHERE id = ? AND user_id = ?", (dashboard_id, user_id))
            if cur.rowcount == 0:
                raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Dashboard not found.")

    def append_ai_messages(
        self,
        user_id: str,
        dashboard_id: str,
        dataset_id: str,
        user_msg: str,
        assistant_msg: str,
        metadata: dict[str, Any],
    ) -> list[AIMessageRecord]:
        now = _now_iso()
        with self._connect() as conn:
            conv = conn.execute(
                "SELECT id FROM ai_conversations WHERE user_id = ? AND dashboard_id = ?",
                (user_id, dashboard_id),
            ).fetchone()
            if not conv:
                conv_id = str(uuid.uuid4())
                conn.execute(
                    """
                    INSERT INTO ai_conversations (id, user_id, dashboard_id, dataset_id, created_at, updated_at)
                    VALUES (?, ?, ?, ?, ?, ?)
                    """,
                    (conv_id, user_id, dashboard_id, dataset_id, now, now),
                )
            else:
                conv_id = conv["id"]
                conn.execute("UPDATE ai_conversations SET updated_at = ? WHERE id = ?", (now, conv_id))

            u_id = str(uuid.uuid4())
            a_id = str(uuid.uuid4())
            conn.execute(
                "INSERT INTO ai_messages (id, conversation_id, user_id, role, content, metadata_json, created_at) VALUES (?, ?, ?, 'user', ?, '{}', ?)",
                (u_id, conv_id, user_id, user_msg, now),
            )
            conn.execute(
                "INSERT INTO ai_messages (id, conversation_id, user_id, role, content, metadata_json, created_at) VALUES (?, ?, ?, 'assistant', ?, ?, ?)",
                (a_id, conv_id, user_id, assistant_msg, json.dumps(metadata), _now_iso()),
            )
        return self.list_ai_messages(user_id, dashboard_id)

    def list_ai_messages(self, user_id: str, dashboard_id: str) -> list[AIMessageRecord]:
        with self._connect() as conn:
            conv = conn.execute(
                "SELECT id FROM ai_conversations WHERE user_id = ? AND dashboard_id = ?",
                (user_id, dashboard_id),
            ).fetchone()
            if not conv:
                return []
            rows = conn.execute(
                "SELECT * FROM ai_messages WHERE conversation_id = ? AND user_id = ? ORDER BY created_at ASC",
                (conv["id"], user_id),
            ).fetchall()
        return [
            AIMessageRecord(
                id=r["id"],
                role=r["role"],
                content=r["content"],
                metadata=json.loads(r["metadata_json"]),
                created_at=_parse_dt(r["created_at"]),
            )
            for r in rows
        ]

    def create_report(
        self,
        report_id: str,
        user_id: str,
        dashboard_id: str,
        title: str,
        export_format: str,
        storage_path: str,
        file_size_bytes: int,
        summary_text: str,
        dataset_id: str | None = None,
    ) -> ReportRecord:
        now = _now_iso()
        with self._connect() as conn:
            conn.execute(
                """
                INSERT INTO reports (id, user_id, dashboard_id, title, export_format, storage_path, file_size_bytes, status, summary_text, created_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, 'completed', ?, ?)
                """,
                (report_id, user_id, dashboard_id, title, export_format, storage_path, file_size_bytes, summary_text, now),
            )
            row = conn.execute("SELECT * FROM reports WHERE id = ? AND user_id = ?", (report_id, user_id)).fetchone()
        return ReportRecord(
            id=row["id"],
            user_id=row["user_id"],
            dashboard_id=row["dashboard_id"],
            title=row["title"],
            export_format=row["export_format"],
            file_size_bytes=row["file_size_bytes"],
            status=row["status"],
            summary_text=row["summary_text"],
            created_at=_parse_dt(row["created_at"]),
        )

    def list_reports(self, user_id: str) -> list[ReportRecord]:
        with self._connect() as conn:
            rows = conn.execute(
                "SELECT * FROM reports WHERE user_id = ? ORDER BY created_at DESC", (user_id,)
            ).fetchall()
        return [
            ReportRecord(
                id=r["id"],
                user_id=r["user_id"],
                dashboard_id=r["dashboard_id"],
                title=r["title"],
                export_format=r["export_format"],
                file_size_bytes=r["file_size_bytes"],
                status=r["status"],
                summary_text=r["summary_text"],
                created_at=_parse_dt(r["created_at"]),
            )
            for r in rows
        ]

    def get_report(self, user_id: str, report_id: str) -> tuple[ReportRecord, str]:
        with self._connect() as conn:
            row = conn.execute(
                "SELECT * FROM reports WHERE id = ? AND user_id = ?", (report_id, user_id)
            ).fetchone()
        if not row:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Report not found.")
        return (
            ReportRecord(
                id=row["id"],
                user_id=row["user_id"],
                dashboard_id=row["dashboard_id"],
                title=row["title"],
                export_format=row["export_format"],
                file_size_bytes=row["file_size_bytes"],
                status=row["status"],
                summary_text=row["summary_text"],
                created_at=_parse_dt(row["created_at"]),
            ),
            row["storage_path"],
        )

    def delete_report(self, user_id: str, report_id: str) -> str:
        with self._connect() as conn:
            row = conn.execute(
                "SELECT storage_path FROM reports WHERE id = ? AND user_id = ?", (report_id, user_id)
            ).fetchone()
            if not row:
                raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Report not found.")
            conn.execute("DELETE FROM reports WHERE id = ? AND user_id = ?", (report_id, user_id))
            return row["storage_path"]

    def _row_to_job(self, row: sqlite3.Row) -> JobRecord:
        keys = row.keys()
        return JobRecord(
            id=row["id"],
            user_id=row["user_id"],
            job_type=row["job_type"],
            status=row["status"],
            progress=int(row["progress"]),
            stage_id=row["stage_id"],
            stage_label=row["stage_label"],
            related_dataset_id=row["related_dataset_id"],
            related_dashboard_id=row["related_dashboard_id"],
            related_report_id=row["related_report_id"],
            result_metadata=json.loads(row["result_metadata"] or "{}"),
            safe_error_message=row["safe_error_message"],
            retry_count=int(row["retry_count"]),
            worker_id=row["worker_id"] if "worker_id" in keys else None,
            lease_expires_at=_parse_dt(row["lease_expires_at"]) if ("lease_expires_at" in keys and row["lease_expires_at"]) else None,
            created_at=_parse_dt(row["created_at"]),
            started_at=_parse_dt(row["started_at"]) if row["started_at"] else None,
            completed_at=_parse_dt(row["completed_at"]) if row["completed_at"] else None,
        )

    def create_job(
        self,
        user_id: str,
        job_type: JobType,
        *,
        idempotency_key: str | None = None,
        related_dataset_id: str | None = None,
        related_dashboard_id: str | None = None,
        stage_id: str = "queued",
        stage_label: str = "Queued for background worker",
        job_id: str | None = None,
    ) -> JobRecord:
        jid = job_id or str(uuid.uuid4())
        now = _now_iso()
        with self._connect() as conn:
            conn.execute(
                """
                INSERT INTO jobs (id, user_id, job_type, status, progress, stage_id, stage_label, idempotency_key, related_dataset_id, related_dashboard_id, created_at)
                VALUES (?, ?, ?, 'queued', 0, ?, ?, ?, ?, ?, ?)
                """,
                (jid, user_id, job_type, stage_id, stage_label, idempotency_key, related_dataset_id, related_dashboard_id, now),
            )
            row = conn.execute("SELECT * FROM jobs WHERE id = ? AND user_id = ?", (jid, user_id)).fetchone()
        return self._row_to_job(row)

    def find_active_idempotent_job(
        self, user_id: str, job_type: JobType, idempotency_key: str
    ) -> JobRecord | None:
        with self._connect() as conn:
            row = conn.execute(
                """
                SELECT * FROM jobs
                WHERE user_id = ? AND job_type = ? AND idempotency_key = ? AND status IN ('pending', 'queued', 'processing')
                ORDER BY created_at DESC LIMIT 1
                """,
                (user_id, job_type, idempotency_key),
            ).fetchone()
        return self._row_to_job(row) if row else None

    def get_job(self, user_id: str, job_id: str) -> JobRecord:
        with self._connect() as conn:
            row = conn.execute("SELECT * FROM jobs WHERE id = ? AND user_id = ?", (job_id, user_id)).fetchone()
        if not row:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Job not found.")
        return self._row_to_job(row)

    def list_jobs(self, user_id: str, limit: int = 20) -> list[JobRecord]:
        with self._connect() as conn:
            rows = conn.execute(
                "SELECT * FROM jobs WHERE user_id = ? ORDER BY created_at DESC LIMIT ?",
                (user_id, max(1, min(limit, 100))),
            ).fetchall()
        return [self._row_to_job(r) for r in rows]

    def update_job(
        self,
        user_id: str,
        job_id: str,
        *,
        status_val: JobStatus | None = None,
        progress: int | None = None,
        stage_id: str | None = None,
        stage_label: str | None = None,
        related_dataset_id: str | None = None,
        related_dashboard_id: str | None = None,
        related_report_id: str | None = None,
        result_metadata: dict[str, Any] | None = None,
        safe_error_message: str | None = None,
        retry_count: int | None = None,
        worker_id: str | None = None,
        lease_expires_at: str | None = None,
        started_at: str | None = None,
        completed_at: str | None = None,
    ) -> JobRecord:
        with self._connect() as conn:
            row = conn.execute("SELECT * FROM jobs WHERE id = ? AND user_id = ?", (job_id, user_id)).fetchone()
            if not row:
                raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Job not found.")
            conn.execute(
                """
                UPDATE jobs
                SET status = ?, progress = ?, stage_id = ?, stage_label = ?,
                    related_dataset_id = ?, related_dashboard_id = ?, related_report_id = ?,
                    result_metadata = ?, safe_error_message = ?, retry_count = ?,
                    worker_id = ?, lease_expires_at = ?, started_at = ?, completed_at = ?
                WHERE id = ? AND user_id = ?
                """,
                (
                    status_val or row["status"],
                    progress if progress is not None else row["progress"],
                    stage_id or row["stage_id"],
                    stage_label or row["stage_label"],
                    related_dataset_id if related_dataset_id is not None else row["related_dataset_id"],
                    related_dashboard_id if related_dashboard_id is not None else row["related_dashboard_id"],
                    related_report_id if related_report_id is not None else row["related_report_id"],
                    json.dumps(result_metadata) if result_metadata is not None else row["result_metadata"],
                    safe_error_message if safe_error_message is not None else row["safe_error_message"],
                    retry_count if retry_count is not None else row["retry_count"],
                    worker_id if worker_id is not None else row["worker_id"],
                    lease_expires_at if lease_expires_at is not None else row["lease_expires_at"],
                    started_at if started_at is not None else row["started_at"],
                    completed_at if completed_at is not None else row["completed_at"],
                    job_id,
                    user_id,
                ),
            )
            updated = conn.execute("SELECT * FROM jobs WHERE id = ? AND user_id = ?", (job_id, user_id)).fetchone()
        return self._row_to_job(updated)

    def count_active_jobs(self, user_id: str) -> int:
        with self._connect() as conn:
            row = conn.execute(
                "SELECT COUNT(*) AS cnt FROM jobs WHERE user_id = ? AND status IN ('pending', 'queued', 'processing')",
                (user_id,),
            ).fetchone()
        return int(row["cnt"]) if row else 0

    def reclaim_expired_jobs(self, user_id: str | None = None) -> int:
        now = _now_iso()
        with self._connect() as conn:
            conn.execute("BEGIN IMMEDIATE")
            if user_id:
                rows = conn.execute(
                    "SELECT id, retry_count FROM jobs WHERE user_id = ? AND status = 'processing' AND lease_expires_at IS NOT NULL AND lease_expires_at < ?",
                    (user_id, now),
                ).fetchall()
            else:
                rows = conn.execute(
                    "SELECT id, retry_count FROM jobs WHERE status = 'processing' AND lease_expires_at IS NOT NULL AND lease_expires_at < ?",
                    (now,),
                ).fetchall()
            reclaimed = 0
            for r in rows:
                retries = int(r["retry_count"])
                if retries < 3:
                    conn.execute(
                        "UPDATE jobs SET status = 'queued', retry_count = ?, worker_id = NULL, lease_expires_at = NULL, stage_id = 'queued', stage_label = 'Queued for retry after expired worker lease' WHERE id = ?",
                        (retries + 1, r["id"]),
                    )
                else:
                    conn.execute(
                        "UPDATE jobs SET status = 'failed', completed_at = ?, worker_id = NULL, lease_expires_at = NULL, stage_id = 'failed', stage_label = 'Job worker lease expired', safe_error_message = 'Job execution lease expired after maximum retries.' WHERE id = ?",
                        (now, r["id"]),
                    )
                reclaimed += 1
            conn.execute("COMMIT")
        return reclaimed

    def claim_job(
        self, job_id: str | None = None, worker_id: str = "inline-worker", lease_seconds: int = 120
    ) -> JobRecord | None:
        from datetime import timedelta

        now_dt = datetime.now(timezone.utc)
        now = now_dt.isoformat()
        lease_exp = (now_dt + timedelta(seconds=max(10, lease_seconds))).isoformat()
        with self._connect() as conn:
            conn.execute("BEGIN IMMEDIATE")
            if job_id:
                row = conn.execute(
                    """
                    SELECT * FROM jobs
                    WHERE id = ? AND (
                        status IN ('pending', 'queued')
                        OR (status = 'processing' AND lease_expires_at IS NOT NULL AND lease_expires_at < ? AND retry_count < 3)
                    )
                    LIMIT 1
                    """,
                    (job_id, now),
                ).fetchone()
            else:
                row = conn.execute(
                    """
                    SELECT * FROM jobs
                    WHERE status IN ('pending', 'queued')
                       OR (status = 'processing' AND lease_expires_at IS NOT NULL AND lease_expires_at < ? AND retry_count < 3)
                    ORDER BY created_at ASC LIMIT 1
                    """,
                    (now,),
                ).fetchone()
            if not row:
                conn.execute("COMMIT")
                return None
            next_retry = int(row["retry_count"]) + 1 if row["status"] == "processing" else int(row["retry_count"])
            conn.execute(
                """
                UPDATE jobs
                SET status = 'processing',
                    worker_id = ?,
                    lease_expires_at = ?,
                    started_at = COALESCE(started_at, ?),
                    retry_count = ?,
                    stage_id = CASE WHEN stage_id IN ('queued', 'pending') THEN 'processing' ELSE stage_id END,
                    stage_label = CASE WHEN stage_id IN ('queued', 'pending') THEN 'Processing job' ELSE stage_label END
                WHERE id = ?
                """,
                (worker_id, lease_exp, now, next_retry, row["id"]),
            )
            claimed = conn.execute("SELECT * FROM jobs WHERE id = ?", (row["id"],)).fetchone()
            conn.execute("COMMIT")
        return self._row_to_job(claimed) if claimed else None

    def cancel_job(self, user_id: str, job_id: str) -> JobRecord:
        job = self.get_job(user_id, job_id)
        if job.status in ("completed", "failed", "cancelled"):
            return job
        return self.update_job(
            user_id,
            job_id,
            status_val="cancelled",
            stage_id="cancelled",
            stage_label="Cancelled by user",
            completed_at=_now_iso(),
        )


class SupabaseRepository:
    """Supabase PostgreSQL + Auth repository enforcing user JWT RLS & user_id ownership."""

    def __init__(self, settings: Settings, user_token: str | None = None) -> None:
        self.settings = settings
        self.user_token = user_token
        self.anon: Client = create_client(
            settings.SUPABASE_URL,
            settings.SUPABASE_ANON_KEY,
            options=ClientOptions(auto_refresh_token=False, persist_session=False),
        )
        self.admin: Client | None = (
            create_client(
                settings.SUPABASE_URL,
                settings.SUPABASE_SERVICE_ROLE_KEY,
                options=ClientOptions(auto_refresh_token=False, persist_session=False),
            )
            if settings.has_supabase_admin
            else None
        )
        self._user_client: Client | None = (
            create_client(
                settings.SUPABASE_URL,
                settings.SUPABASE_ANON_KEY,
                options=ClientOptions(
                    headers={"Authorization": f"Bearer {user_token}"},
                    auto_refresh_token=False,
                    persist_session=False,
                ),
            )
            if user_token
            else None
        )

    def with_user_token(self, user_token: str) -> "SupabaseRepository":
        return SupabaseRepository(self.settings, user_token=user_token)

    def _db(self) -> Client:
        if self._user_client is not None:
            return self._user_client
        if self.admin is not None:
            return self.admin
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Authenticated Supabase session is required.",
        )

    def _auth_headers(self, access_token: str | None = None) -> dict[str, str]:
        headers = {"apikey": self.settings.SUPABASE_ANON_KEY.strip()}
        if access_token:
            headers["Authorization"] = f"Bearer {access_token}"
        return headers

    def verify_user_token(self, access_token: str) -> tuple[str, str, str, str]:
        """Validate a Supabase Auth user JWT and return (user_id, email, full_name, avatar_url)."""
        try:
            with httpx.Client(timeout=10.0) as client:
                resp = client.get(
                    f"{self.settings.SUPABASE_URL.rstrip('/')}/auth/v1/user",
                    headers=self._auth_headers(access_token),
                )
        except httpx.HTTPError as exc:
            raise HTTPException(
                status_code=status.HTTP_502_BAD_GATEWAY,
                detail="Unable to reach Supabase authentication service.",
            ) from exc

        if resp.status_code >= 400:
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail="Invalid or expired Supabase session token.",
            )
        u = resp.json()
        uid = str(u.get("id") or "").strip()
        email = str(u.get("email") or "").strip().lower()
        meta = u.get("user_metadata") or {}
        full_name = str(meta.get("full_name") or meta.get("name") or "").strip()
        avatar_url = str(meta.get("avatar_url") or meta.get("picture") or "").strip()
        if not uid or not email:
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail="Authenticated user record is missing id or email.",
            )
        return uid, email, full_name, avatar_url

    def _row_to_profile(self, r: dict[str, Any]) -> UserProfile:
        return UserProfile(
            id=str(r["id"]),
            email=r["email"],
            full_name=r.get("full_name", "") or "",
            avatar_url=r.get("avatar_url", "") or "",
            theme=r.get("theme", "dark") if r.get("theme") in ("dark", "light") else "dark",
            allow_dataset_deletion=bool(r.get("allow_dataset_deletion", True)),
            created_at=_parse_dt(r["created_at"]),
        )

    def _ensure_profile_for_session(
        self,
        user_id: str,
        email: str,
        full_name: str = "",
        avatar_url: str = "",
    ) -> UserProfile:
        existing = self.get_profile(user_id)
        if existing:
            patch: dict[str, Any] = {}
            if not existing.full_name and full_name.strip():
                patch["full_name"] = full_name.strip()
            if not existing.avatar_url and avatar_url.strip():
                patch["avatar_url"] = avatar_url.strip()
            if patch:
                patch["updated_at"] = _now_iso()
                self._db().table("profiles").update(patch).eq("id", user_id).execute()
                refreshed = self.get_profile(user_id)
                if refreshed:
                    return refreshed
            return existing

        payload = {
            "id": user_id,
            "email": email.strip().lower(),
            "full_name": full_name.strip(),
            "avatar_url": avatar_url.strip(),
            "theme": "dark",
            "allow_dataset_deletion": True,
        }
        self._db().table("profiles").upsert(payload).execute()
        profile = self.get_profile(user_id)
        if profile:
            return profile
        return UserProfile(
            id=user_id,
            email=email.strip().lower(),
            full_name=full_name.strip(),
            avatar_url=avatar_url.strip(),
            theme="dark",
            allow_dataset_deletion=True,
            created_at=datetime.now(timezone.utc),
        )

    def signup(self, email: str, password: str, full_name: str) -> AuthResponse:
        norm_email = email.strip().lower()
        clean_name = full_name.strip()
        try:
            res = self.anon.auth.sign_up(
                {
                    "email": norm_email,
                    "password": password,
                    "options": {"data": {"full_name": clean_name}},
                }
            )
        except Exception as exc:
            msg = str(exc)
            lower_msg = msg.lower()
            if "already registered" in lower_msg or "already exists" in lower_msg:
                raise HTTPException(
                    status_code=status.HTTP_409_CONFLICT,
                    detail="An account with this email already exists.",
                ) from exc
            if "rate limit" in lower_msg:
                raise HTTPException(
                    status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                    detail="Too many signup attempts. Please wait a moment and try again.",
                ) from exc
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=msg or "Unable to complete Supabase signup.",
            ) from exc

        if not res.user:
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Unable to complete Supabase signup.")

        uid = str(res.user.id)
        if not res.session:
            # Supabase returns user with identities=[] when email already exists and confirmation is enabled
            identities = getattr(res.user, "identities", None)
            if identities is not None and len(identities) == 0:
                raise HTTPException(
                    status_code=status.HTTP_409_CONFLICT,
                    detail="An account with this email already exists. Try signing in instead.",
                )
            return AuthResponse(
                access_token="",
                requires_email_confirmation=True,
                message="Account created. Please check your email to confirm your address before signing in.",
                user=UserProfile(
                    id=uid,
                    email=norm_email,
                    full_name=clean_name,
                    avatar_url="",
                    theme="dark",
                    allow_dataset_deletion=True,
                    created_at=datetime.now(timezone.utc),
                ),
            )

        scoped = self.with_user_token(res.session.access_token)
        profile = scoped._ensure_profile_for_session(uid, norm_email, full_name=clean_name)
        return AuthResponse(
            access_token=res.session.access_token,
            refresh_token=res.session.refresh_token,
            user=profile,
        )

    def login(self, email: str, password: str) -> AuthResponse:
        norm_email = email.strip().lower()
        try:
            res = self.anon.auth.sign_in_with_password({"email": norm_email, "password": password})
        except Exception as exc:
            msg = str(exc)
            if "email not confirmed" in msg.lower():
                raise HTTPException(
                    status_code=status.HTTP_403_FORBIDDEN,
                    detail="Please confirm your email address via the verification link before signing in.",
                ) from exc
            raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid email or password.") from exc

        if not res.user or not res.session:
            raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid email or password.")

        scoped = self.with_user_token(res.session.access_token)
        meta = getattr(res.user, "user_metadata", None) or {}
        profile = scoped._ensure_profile_for_session(
            str(res.user.id),
            norm_email,
            full_name=str(meta.get("full_name") or meta.get("name") or ""),
            avatar_url=str(meta.get("avatar_url") or meta.get("picture") or ""),
        )
        return AuthResponse(
            access_token=res.session.access_token,
            refresh_token=res.session.refresh_token,
            user=profile,
        )

    def refresh_session(self, refresh_token: str) -> AuthResponse:
        try:
            with httpx.Client(timeout=10.0) as client:
                resp = client.post(
                    f"{self.settings.SUPABASE_URL.rstrip('/')}/auth/v1/token?grant_type=refresh_token",
                    headers=self._auth_headers(),
                    json={"refresh_token": refresh_token},
                )
        except httpx.HTTPError as exc:
            raise HTTPException(
                status_code=status.HTTP_502_BAD_GATEWAY,
                detail="Unable to refresh Supabase session.",
            ) from exc
        if resp.status_code >= 400:
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail="Session expired. Please sign in again.",
            )
        data = resp.json()
        access_token = data.get("access_token") or ""
        new_refresh = data.get("refresh_token")
        user_obj = data.get("user") or {}
        uid = str(user_obj.get("id") or "")
        email = str(user_obj.get("email") or "").lower()
        if not access_token or not uid:
            raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid refresh response.")
        scoped = self.with_user_token(access_token)
        profile = scoped._ensure_profile_for_session(uid, email)
        return AuthResponse(access_token=access_token, refresh_token=new_refresh, user=profile)

    def upsert_oauth_user(
        self,
        email: str,
        full_name: str,
        *,
        google_id_token: str | None = None,
        supabase_access_token: str | None = None,
        avatar_url: str = "",
    ) -> AuthResponse:
        # 1. Supabase Auth OAuth flow (/auth/v1/authorize?provider=google)
        if supabase_access_token:
            uid, verified_email, meta_name, meta_avatar = self.verify_user_token(supabase_access_token)
            scoped = self.with_user_token(supabase_access_token)
            profile = scoped._ensure_profile_for_session(
                uid,
                verified_email,
                full_name=full_name or meta_name,
                avatar_url=avatar_url or meta_avatar,
            )
            return AuthResponse(access_token=supabase_access_token, user=profile)

        # 2. Direct Google OAuth callback -> exchange Google ID token with Supabase Auth
        if google_id_token:
            try:
                with httpx.Client(timeout=12.0) as client:
                    resp = client.post(
                        f"{self.settings.SUPABASE_URL.rstrip('/')}/auth/v1/token?grant_type=id_token",
                        headers=self._auth_headers(),
                        json={"provider": "google", "id_token": google_id_token},
                    )
                if resp.status_code < 400:
                    data = resp.json()
                    supa_token = str(data.get("access_token") or "")
                    supa_refresh = data.get("refresh_token")
                    u_obj = data.get("user") or {}
                    uid = str(u_obj.get("id") or "")
                    u_email = str(u_obj.get("email") or email).strip().lower()
                    if supa_token and uid:
                        scoped = self.with_user_token(supa_token)
                        profile = scoped._ensure_profile_for_session(
                            uid,
                            u_email,
                            full_name=full_name,
                            avatar_url=avatar_url,
                        )
                        return AuthResponse(
                            access_token=supa_token,
                            refresh_token=supa_refresh,
                            user=profile,
                        )
            except httpx.HTTPError:
                pass

        # 3. Admin fallback only when SUPABASE_SERVICE_ROLE_KEY is configured
        if self.admin is not None:
            norm_email = email.strip().lower()
            existing = self.admin.table("profiles").select("*").eq("email", norm_email).execute().data
            if existing:
                r = existing[0]
                profile = self._row_to_profile(r)
                token = create_access_token(profile.id, profile.email, self.settings)
                return AuthResponse(access_token=token, user=profile)

        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=(
                "Google OAuth could not establish a Supabase Auth session. "
                "Ensure the Google Client ID is authorized in Supabase Auth -> Providers -> Google "
                "(or set SUPABASE_GOOGLE_OAUTH_ENABLED=true)."
            ),
        )

    def get_profile(
        self,
        user_id: str,
        *,
        email_hint: str = "",
        full_name_hint: str = "",
        avatar_hint: str = "",
    ) -> UserProfile | None:
        rows = self._db().table("profiles").select("*").eq("id", user_id).execute().data
        if rows:
            return self._row_to_profile(rows[0])
        if email_hint and self.user_token:
            return self._ensure_profile_for_session(
                user_id, email_hint, full_name=full_name_hint, avatar_url=avatar_hint
            )
        return None

    def update_profile(
        self,
        user_id: str,
        full_name: str | None,
        theme: str | None,
        allow_dataset_deletion: bool | None = None,
    ) -> UserProfile:
        patch: dict[str, Any] = {"updated_at": _now_iso()}
        if full_name is not None:
            patch["full_name"] = full_name.strip()
        if theme in ("dark", "light"):
            patch["theme"] = theme
        if allow_dataset_deletion is not None:
            patch["allow_dataset_deletion"] = bool(allow_dataset_deletion)
        self._db().table("profiles").update(patch).eq("id", user_id).execute()
        prof = self.get_profile(user_id)
        if not prof:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Profile not found.")
        return prof

    def _row_to_dataset(self, r: dict[str, Any]) -> DatasetMetadata:
        return DatasetMetadata(
            id=str(r["id"]),
            user_id=str(r["user_id"]),
            name=r["name"],
            original_filename=r["original_filename"],
            file_format=r["file_format"],
            file_size_bytes=r["file_size_bytes"],
            row_count=r["row_count"],
            column_count=r["column_count"],
            columns=[ColumnProfile.model_validate(c) for c in r["columns_json"]],
            quality=DatasetQuality.model_validate(r["quality_json"]),
            cleaning_history=[CleaningEvent.model_validate(e) for e in r.get("cleaning_history_json", [])],
            created_at=_parse_dt(r["created_at"]),
            updated_at=_parse_dt(r["updated_at"]),
        )

    def create_dataset(self, dataset_id: str, user_id: str, name: str, original_filename: str, file_format: str, file_size_bytes: int, storage_path: str, row_count: int, column_count: int, columns: list[ColumnProfile], quality: DatasetQuality) -> DatasetMetadata:
        row = self._db().table("datasets").insert({
            "id": dataset_id,
            "user_id": user_id,
            "name": name,
            "original_filename": original_filename,
            "file_format": file_format,
            "file_size_bytes": file_size_bytes,
            "storage_path": storage_path,
            "row_count": row_count,
            "column_count": column_count,
            "columns_json": [c.model_dump() for c in columns],
            "quality_json": quality.model_dump(),
            "cleaning_history_json": [],
            "processing_status": "ready",
        }).execute().data[0]
        return self._row_to_dataset(row)

    def list_datasets(self, user_id: str) -> list[DatasetMetadata]:
        rows = self._db().table("datasets").select("*").eq("user_id", user_id).order("created_at", desc=True).execute().data
        return [self._row_to_dataset(r) for r in rows]

    def get_dataset(self, user_id: str, dataset_id: str) -> tuple[DatasetMetadata, str]:
        rows = self._db().table("datasets").select("*").eq("id", dataset_id).eq("user_id", user_id).execute().data
        if not rows:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Dataset not found.")
        return self._row_to_dataset(rows[0]), rows[0]["storage_path"]

    def update_dataset_profile(self, user_id: str, dataset_id: str, row_count: int, column_count: int, columns: list[ColumnProfile], quality: DatasetQuality, cleaning_history: list[CleaningEvent]) -> DatasetMetadata:
        rows = self._db().table("datasets").update({
            "row_count": row_count,
            "column_count": column_count,
            "columns_json": [c.model_dump() for c in columns],
            "quality_json": quality.model_dump(),
            "cleaning_history_json": [e.model_dump(mode="json") for e in cleaning_history],
            "updated_at": _now_iso(),
        }).eq("id", dataset_id).eq("user_id", user_id).execute().data
        if not rows:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Dataset not found.")
        return self._row_to_dataset(rows[0])

    def get_dataset_dependents(self, user_id: str, dataset_id: str) -> DatasetDependentsResponse:
        meta, _ = self.get_dataset(user_id, dataset_id)
        dashes = (
            self._db().table("dashboards")
            .select("id, title")
            .eq("dataset_id", dataset_id)
            .eq("user_id", user_id)
            .execute()
            .data
        )
        dash_ids = [d["id"] for d in dashes]
        reports: list[dict[str, Any]] = []
        if dash_ids:
            reports = (
                self._db().table("reports")
                .select("id, title, export_format")
                .in_("dashboard_id", dash_ids)
                .eq("user_id", user_id)
                .execute()
                .data
            )
        return DatasetDependentsResponse(
            dataset_id=meta.id,
            dataset_name=meta.name,
            dependent_dashboards=[DependentDashboardRef(id=str(d["id"]), title=d["title"]) for d in dashes],
            dependent_reports=[
                DependentReportRef(id=str(r["id"]), title=r["title"], export_format=r["export_format"])
                for r in reports
            ],
        )

    def delete_dataset(self, user_id: str, dataset_id: str) -> tuple[str, list[str]]:
        _, sp = self.get_dataset(user_id, dataset_id)
        dashes = (
            self._db().table("dashboards")
            .select("id")
            .eq("dataset_id", dataset_id)
            .eq("user_id", user_id)
            .execute()
            .data
        )
        dash_ids = [d["id"] for d in dashes]
        report_paths: list[str] = []
        if dash_ids:
            rep_rows = (
                self._db().table("reports")
                .select("storage_path")
                .in_("dashboard_id", dash_ids)
                .eq("user_id", user_id)
                .execute()
                .data
            )
            report_paths = [r["storage_path"] for r in rep_rows if r.get("storage_path")]
        self._db().table("datasets").delete().eq("id", dataset_id).eq("user_id", user_id).execute()
        return sp, report_paths

    def _row_to_dashboard(self, r: dict[str, Any]) -> DashboardRecord:
        return DashboardRecord(
            id=str(r["id"]), user_id=str(r["user_id"]), dataset_id=str(r["dataset_id"]), title=r["title"], description=r.get("description", ""),
            spec=DashboardSpec.model_validate(r["spec_json"]), current_version=r["current_version"],
            created_at=_parse_dt(r["created_at"]), updated_at=_parse_dt(r["updated_at"]),
        )

    def create_dashboard(self, user_id: str, dataset_id: str, title: str, description: str, spec: DashboardSpec) -> DashboardRecord:
        dash = self._db().table("dashboards").insert({
            "user_id": user_id, "dataset_id": dataset_id, "title": title, "description": description,
            "spec_json": spec.model_dump(), "current_version": 1,
        }).execute().data[0]
        self._db().table("dashboard_versions").insert({
            "dashboard_id": dash["id"], "user_id": user_id, "version_number": 1, "change_summary": "Initial version",
            "spec_json": spec.model_dump(),
        }).execute()
        return self._row_to_dashboard(dash)

    def list_dashboards(self, user_id: str) -> list[DashboardRecord]:
        rows = self._db().table("dashboards").select("*").eq("user_id", user_id).order("updated_at", desc=True).execute().data
        return [self._row_to_dashboard(r) for r in rows]

    def get_dashboard(self, user_id: str, dashboard_id: str) -> DashboardRecord:
        rows = self._db().table("dashboards").select("*").eq("id", dashboard_id).eq("user_id", user_id).execute().data
        if not rows:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Dashboard not found.")
        return self._row_to_dashboard(rows[0])

    def update_dashboard(
        self,
        user_id: str,
        dashboard_id: str,
        title: str | None,
        description: str | None,
        spec: DashboardSpec | None,
        change_summary: str,
        existing: DashboardRecord | None = None,
    ) -> DashboardRecord:
        existing = existing or self.get_dashboard(user_id, dashboard_id)
        new_spec = spec if spec is not None else existing.spec
        new_title = title if title is not None else (new_spec.title if spec is not None else existing.title)
        new_desc = description if description is not None else (new_spec.description if spec is not None else existing.description)
        next_ver = existing.current_version + 1
        rows = self._db().table("dashboards").update({
            "title": new_title,
            "description": new_desc,
            "spec_json": new_spec.model_dump(),
            "current_version": next_ver,
            "updated_at": _now_iso(),
        }).eq("id", dashboard_id).eq("user_id", user_id).execute().data
        self._db().table("dashboard_versions").insert({
            "dashboard_id": dashboard_id, "user_id": user_id, "version_number": next_ver,
            "change_summary": change_summary, "spec_json": new_spec.model_dump(),
        }).execute()
        return self._row_to_dashboard(rows[0])

    def list_dashboard_versions(self, user_id: str, dashboard_id: str) -> list[DashboardVersionRecord]:
        rows = self._db().table("dashboard_versions").select("*").eq("dashboard_id", dashboard_id).eq("user_id", user_id).order("version_number", desc=True).execute().data
        return [
            DashboardVersionRecord(
                id=str(r["id"]), dashboard_id=str(r["dashboard_id"]), version_number=r["version_number"],
                change_summary=r["change_summary"], spec=DashboardSpec.model_validate(r["spec_json"]),
                created_at=_parse_dt(r["created_at"]),
            )
            for r in rows
        ]

    def delete_dashboard(self, user_id: str, dashboard_id: str) -> None:
        self.get_dashboard(user_id, dashboard_id)
        self._db().table("dashboards").delete().eq("id", dashboard_id).eq("user_id", user_id).execute()

    def append_ai_messages(self, user_id: str, dashboard_id: str, dataset_id: str, user_msg: str, assistant_msg: str, metadata: dict[str, Any]) -> list[AIMessageRecord]:
        convs = self._db().table("ai_conversations").select("id").eq("user_id", user_id).eq("dashboard_id", dashboard_id).execute().data
        if convs:
            conv_id = convs[0]["id"]
            self._db().table("ai_conversations").update({"updated_at": _now_iso()}).eq("id", conv_id).eq("user_id", user_id).execute()
        else:
            conv_id = self._db().table("ai_conversations").insert({
                "user_id": user_id, "dashboard_id": dashboard_id, "dataset_id": dataset_id
            }).execute().data[0]["id"]
        self._db().table("ai_messages").insert([
            {"conversation_id": conv_id, "user_id": user_id, "role": "user", "content": user_msg, "metadata_json": {}},
            {"conversation_id": conv_id, "user_id": user_id, "role": "assistant", "content": assistant_msg, "metadata_json": metadata},
        ]).execute()
        return self.list_ai_messages(user_id, dashboard_id)

    def list_ai_messages(self, user_id: str, dashboard_id: str) -> list[AIMessageRecord]:
        convs = self._db().table("ai_conversations").select("id").eq("user_id", user_id).eq("dashboard_id", dashboard_id).execute().data
        if not convs:
            return []
        rows = self._db().table("ai_messages").select("*").eq("conversation_id", convs[0]["id"]).eq("user_id", user_id).order("created_at").execute().data
        return [
            AIMessageRecord(id=str(r["id"]), role=r["role"], content=r["content"], metadata=r.get("metadata_json", {}), created_at=_parse_dt(r["created_at"]))
            for r in rows
        ]

    def create_report(self, report_id: str, user_id: str, dashboard_id: str, title: str, export_format: str, storage_path: str, file_size_bytes: int, summary_text: str, dataset_id: str | None = None) -> ReportRecord:
        payload: dict[str, Any] = {
            "id": report_id, "user_id": user_id, "dashboard_id": dashboard_id, "title": title,
            "export_format": export_format, "storage_path": storage_path, "file_size_bytes": file_size_bytes,
            "status": "completed", "summary_text": summary_text,
        }
        if dataset_id:
            payload["dataset_id"] = dataset_id
        r = self._db().table("reports").insert(payload).execute().data[0]
        return ReportRecord(
            id=str(r["id"]), user_id=str(r["user_id"]), dashboard_id=str(r["dashboard_id"]), title=r["title"],
            export_format=r["export_format"], file_size_bytes=r["file_size_bytes"], status=r["status"],
            summary_text=r.get("summary_text", ""), created_at=_parse_dt(r["created_at"]),
        )

    def list_reports(self, user_id: str) -> list[ReportRecord]:
        rows = self._db().table("reports").select("*").eq("user_id", user_id).order("created_at", desc=True).execute().data
        return [
            ReportRecord(
                id=str(r["id"]), user_id=str(r["user_id"]), dashboard_id=str(r["dashboard_id"]), title=r["title"],
                export_format=r["export_format"], file_size_bytes=r["file_size_bytes"], status=r["status"],
                summary_text=r.get("summary_text", ""), created_at=_parse_dt(r["created_at"]),
            )
            for r in rows
        ]

    def get_report(self, user_id: str, report_id: str) -> tuple[ReportRecord, str]:
        rows = self._db().table("reports").select("*").eq("id", report_id).eq("user_id", user_id).execute().data
        if not rows:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Report not found.")
        r = rows[0]
        return (
            ReportRecord(
                id=str(r["id"]), user_id=str(r["user_id"]), dashboard_id=str(r["dashboard_id"]), title=r["title"],
                export_format=r["export_format"], file_size_bytes=r["file_size_bytes"], status=r["status"],
                summary_text=r.get("summary_text", ""), created_at=_parse_dt(r["created_at"]),
            ),
            r["storage_path"],
        )

    def delete_report(self, user_id: str, report_id: str) -> str:
        _, sp = self.get_report(user_id, report_id)
        self._db().table("reports").delete().eq("id", report_id).eq("user_id", user_id).execute()
        return sp

    def _row_to_job(self, r: dict[str, Any]) -> JobRecord:
        return JobRecord(
            id=str(r["id"]),
            user_id=str(r["user_id"]),
            job_type=r["job_type"],
            status=r["status"],
            progress=int(r.get("progress", 0)),
            stage_id=r.get("stage_id", "queued"),
            stage_label=r.get("stage_label", "Queued for processing"),
            related_dataset_id=str(r["related_dataset_id"]) if r.get("related_dataset_id") else None,
            related_dashboard_id=str(r["related_dashboard_id"]) if r.get("related_dashboard_id") else None,
            related_report_id=str(r["related_report_id"]) if r.get("related_report_id") else None,
            result_metadata=r.get("result_metadata") or {},
            safe_error_message=r.get("safe_error_message"),
            retry_count=int(r.get("retry_count", 0)),
            worker_id=r.get("worker_id"),
            lease_expires_at=_parse_dt(r["lease_expires_at"]) if r.get("lease_expires_at") else None,
            created_at=_parse_dt(r["created_at"]),
            started_at=_parse_dt(r["started_at"]) if r.get("started_at") else None,
            completed_at=_parse_dt(r["completed_at"]) if r.get("completed_at") else None,
        )

    def create_job(
        self,
        user_id: str,
        job_type: JobType,
        *,
        idempotency_key: str | None = None,
        related_dataset_id: str | None = None,
        related_dashboard_id: str | None = None,
        stage_id: str = "queued",
        stage_label: str = "Queued for background worker",
        job_id: str | None = None,
    ) -> JobRecord:
        payload: dict[str, Any] = {
            "id": job_id or str(uuid.uuid4()),
            "user_id": user_id,
            "job_type": job_type,
            "status": "queued",
            "progress": 0,
            "stage_id": stage_id,
            "stage_label": stage_label,
        }
        if idempotency_key:
            payload["idempotency_key"] = idempotency_key
        if related_dataset_id:
            payload["related_dataset_id"] = related_dataset_id
        if related_dashboard_id:
            payload["related_dashboard_id"] = related_dashboard_id
        row = self._db().table("jobs").insert(payload).execute().data[0]
        return self._row_to_job(row)

    def find_active_idempotent_job(
        self, user_id: str, job_type: JobType, idempotency_key: str
    ) -> JobRecord | None:
        rows = (
            self._db()
            .table("jobs")
            .select("*")
            .eq("user_id", user_id)
            .eq("job_type", job_type)
            .eq("idempotency_key", idempotency_key)
            .in_("status", ["pending", "queued", "processing"])
            .order("created_at", desc=True)
            .limit(1)
            .execute()
            .data
        )
        return self._row_to_job(rows[0]) if rows else None

    def get_job(self, user_id: str, job_id: str) -> JobRecord:
        rows = self._db().table("jobs").select("*").eq("id", job_id).eq("user_id", user_id).execute().data
        if not rows:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Job not found.")
        return self._row_to_job(rows[0])

    def list_jobs(self, user_id: str, limit: int = 20) -> list[JobRecord]:
        rows = (
            self._db()
            .table("jobs")
            .select("*")
            .eq("user_id", user_id)
            .order("created_at", desc=True)
            .limit(max(1, min(limit, 100)))
            .execute()
            .data
        )
        return [self._row_to_job(r) for r in rows]

    def update_job(
        self,
        user_id: str,
        job_id: str,
        *,
        status_val: JobStatus | None = None,
        progress: int | None = None,
        stage_id: str | None = None,
        stage_label: str | None = None,
        related_dataset_id: str | None = None,
        related_dashboard_id: str | None = None,
        related_report_id: str | None = None,
        result_metadata: dict[str, Any] | None = None,
        safe_error_message: str | None = None,
        retry_count: int | None = None,
        worker_id: str | None = None,
        lease_expires_at: str | None = None,
        started_at: str | None = None,
        completed_at: str | None = None,
    ) -> JobRecord:
        patch: dict[str, Any] = {}
        if status_val is not None:
            patch["status"] = status_val
        if progress is not None:
            patch["progress"] = progress
        if stage_id is not None:
            patch["stage_id"] = stage_id
        if stage_label is not None:
            patch["stage_label"] = stage_label
        if related_dataset_id is not None:
            patch["related_dataset_id"] = related_dataset_id
        if related_dashboard_id is not None:
            patch["related_dashboard_id"] = related_dashboard_id
        if related_report_id is not None:
            patch["related_report_id"] = related_report_id
        if result_metadata is not None:
            patch["result_metadata"] = result_metadata
        if safe_error_message is not None:
            patch["safe_error_message"] = safe_error_message
        if retry_count is not None:
            patch["retry_count"] = retry_count
        if worker_id is not None:
            patch["worker_id"] = worker_id
        if lease_expires_at is not None:
            patch["lease_expires_at"] = lease_expires_at
        if started_at is not None:
            patch["started_at"] = started_at
        if completed_at is not None:
            patch["completed_at"] = completed_at

        rows = (
            self._db()
            .table("jobs")
            .update(patch)
            .eq("id", job_id)
            .eq("user_id", user_id)
            .execute()
            .data
        )
        if not rows:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Job not found.")
        return self._row_to_job(rows[0])

    def count_active_jobs(self, user_id: str) -> int:
        res = (
            self._db()
            .table("jobs")
            .select("id", count="exact")
            .eq("user_id", user_id)
            .in_("status", ["pending", "queued", "processing"])
            .execute()
        )
        if getattr(res, "count", None) is not None:
            return int(res.count)
        return len(res.data or [])

    def reclaim_expired_jobs(self, user_id: str | None = None) -> int:
        payload: dict[str, Any] = {"p_user_id": user_id}
        res = self._db().rpc("reclaim_expired_jobs", payload).execute()
        if isinstance(res.data, int):
            return res.data
        return 0

    def claim_job(
        self, job_id: str | None = None, worker_id: str = "inline-worker", lease_seconds: int = 120
    ) -> JobRecord | None:
        payload: dict[str, Any] = {
            "p_job_id": job_id,
            "p_worker_id": worker_id,
            "p_lease_seconds": lease_seconds,
        }
        rows = self._db().rpc("claim_job", payload).execute().data
        if isinstance(rows, list) and rows:
            return self._row_to_job(rows[0])
        return None

    def rpc_rate_limit(
        self, client: Client, key: str, limit: int, window_seconds: int
    ) -> dict[str, Any] | None:
        res = client.rpc(
            "check_and_increment_rate_limit",
            {"p_key": key, "p_limit": limit, "p_window_seconds": window_seconds},
        ).execute()
        rows = res.data
        if isinstance(rows, list) and rows:
            return rows[0]
        if isinstance(rows, dict):
            return rows
        return None

    def cancel_job(self, user_id: str, job_id: str) -> JobRecord:
        job = self.get_job(user_id, job_id)
        if job.status in ("completed", "failed", "cancelled"):
            return job
        return self.update_job(
            user_id,
            job_id,
            status_val="cancelled",
            stage_id="cancelled",
            stage_label="Cancelled by user",
            completed_at=_now_iso(),
        )


def build_repository(settings: Settings) -> DataRepository:
    if settings.supabase_configured:
        return SupabaseRepository(settings)
    return LocalSQLiteRepository(settings)
