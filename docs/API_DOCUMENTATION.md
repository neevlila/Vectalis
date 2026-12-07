# VECTALIS — API Documentation

All serverless endpoints are implemented under `api/` as Vercel TypeScript Functions (`maxDuration: 60` in `vercel.json`) and served under `/api/*` with `Cache-Control: no-store`.

---

## System & Health

### `GET /api/health`
Returns service liveness status without exposing secrets (`status`, `health`, `timestamp`, `version: "2.0.0"`). Returns `405` on non-GET/OPTIONS methods.

### `GET /api/v1/system/capabilities`
Returns public runtime configuration: `ai_primary_provider`, `ai_fallback_provider`, `gemini_enabled`, `gemini_model`, NVIDIA NIM capability flags, `storage_mode`, `max_upload_size_mb` (`10`), `max_dataset_rows` (`100000`), and `google_oauth_enabled`. Never exposes secret keys.

---

## Authentication

### `GET /api/v1/auth/google/login?frontend_origin=<origin>`
Generates a Google OAuth authorization URL with a signed HS256 JWT `state` (`api/_lib/googleOAuth.ts`). Clamps untrusted `frontend_origin` values against `ALLOWED_ORIGINS` to prevent open redirects.

### `GET /api/v1/auth/google/callback`
Validates the signed OAuth `state`, exchanges the authorization code, provisions/links the user session, and redirects back to `/auth/callback`.

### `POST /api/v1/auth/oauth/supabase`
Verifies a Supabase OAuth `access_token` against Supabase Auth and returns the normalized user profile. Returns `401` on missing or invalid tokens.

> **Direct Client Supabase Operations:** Standard email/password registration, login, session refresh, password recovery (`resetPasswordForEmail`), dataset CRUD, dashboard CRUD, version history, and conversation history execute directly from `frontend/src/services/dataStore.ts` via `@supabase/supabase-js` under PostgreSQL Row-Level Security (RLS).

---

## AI Endpoints (Bearer JWT Required)

All `/api/v1/ai/*` endpoints require `Authorization: Bearer <supabase-jwt>` validated in `api/_lib/auth.ts` (`jose` HS256/JWKS + Supabase Auth fallback) and validate request bodies via Zod schemas.

### `POST /api/v1/ai/dashboard`
Generates a structured `DashboardSpec` JSON plan from column profiles and optional user prompt (`ai_primary_provider` -> `ai_fallback_provider` -> deterministic fallback).

### `POST /api/v1/ai/ask`
Answers analytical questions grounded in the computed dashboard payload (KPIs, chart categories/series, anomalies, summary insights) or generates structured dashboard patch actions (`update_charts`, `add_charts`, `remove_chart_ids`, `add_kpis`, `set_filters`).

### `POST /api/v1/ai/analyze-image`
Analyzes a base64-encoded PNG/JPEG/WEBP image (up to `4_000_000` chars) via multimodal vision / NVIDIA Super-VL when configured.

### `POST /api/v1/ai/parse-document`
Extracts structured tabular/text content from uploaded document payloads via NVIDIA Parse when configured.

### `POST /api/v1/ai/benchmark` & `GET|POST /api/v1/ai/telemetry`
Runs authorized AI latency/routing checks and records client analytics telemetry metrics when enabled.
