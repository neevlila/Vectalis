# VECTALIS — Security Controls

## 1. Authentication & Token Verification
- **Serverless Bearer Verification (`api/_lib/auth.ts`):** AI endpoints (`POST /api/v1/ai/*`) require an `Authorization: Bearer <token>` header and return `401` when missing or forged. Tokens are verified using `SUPABASE_JWT_SECRET` (via `jose`), Supabase JWKS/Auth verification, or `LOCAL_JWT_SECRET` for OAuth state exchange.
- **Database Row-Level Security (RLS):** Dataset rows, dashboards, versions, chat history, and `datasets` storage objects in Supabase are scoped to `auth.uid()`.
- **Open-Redirect Protection (`api/_lib/googleOAuth.ts`):** `frontend_origin` on `/api/v1/auth/google/login` is validated against `ALLOWED_ORIGINS` (`vercel.app` production/preview origins + configured frontend URL) and safely clamped before signing the OAuth `state` JWT.

## 2. Secret Isolation
- Secret credentials (`GEMINI_API_KEY`, `NVIDIA_API_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, `SUPABASE_JWT_SECRET`, `GOOGLE_OAUTH_CLIENT_SECRET`) reside only in Vercel Serverless environment variables and are never bundled into `frontend/dist`.

## 3. Input & Upload Validation
- **File Uploads (`frontend/src/engines/ingestionEngine.ts`):**
  - Enforces max file size (`10 MB`) and max row cap (`100,000` rows).
  - Validates ZIP/OOXML magic signatures (`PK`) on `.xlsx` uploads and `PAR1` signatures on Parquet loads to prevent spoofed file extensions.
  - Normalizes duplicate column names (`col`, `col_2`) cleanly and rejects empty files.
- **SQL Query Safety (`frontend/src/engines/analyticsEngine.ts`):**
  - Identifiers are quoted via `quoteIdent()` (`"..."` escaping embedded double quotes) and filter values are serialized via `sqlLiteral()` inside the isolated browser DuckDB-WASM sandbox.
- **Serverless Request Bounds:** All `api/v1/ai/*` handlers validate JSON payloads strictly via Zod schemas (`max` string lengths, enum allowlists, bounded integer limits).

## 4. Security Headers & CORS (`vercel.json`, `api/_lib/http.ts`)
- `X-Frame-Options: DENY`
- `X-Content-Type-Options: nosniff`
- `Referrer-Policy: strict-origin-when-cross-origin`
- `Permissions-Policy: camera=(), microphone=(), geolocation=()`
- Strict CORS origin allowlist (untrusted origins do not receive reflected `Access-Control-Allow-Origin`).
- `Cache-Control: no-store` on `/api/*`.

## 5. Dependency Security & Supply Chain
- **Automated Audit Gate (`.github/workflows/ci.yml`):** Enforces `npm audit --omit=dev --audit-level=high` across both root (`api/`) and `frontend/` workspaces on every PR and push to `main` (`0` critical/high advisories).
- **Patched Direct Dependencies:** Root and frontend run `zod@^4.6.7` (`GHSA-mrhx-c7xc-m3w5` resolved) and `echarts@^6.1.0` (`GHSA-fgmj-fm8m-jvvx` resolved). Transitive moderate advisories inside `exceljs@4.4.0` (`glob`/`rimraf`/`archiver`/`uuid`) affect filesystem/packaging utilities unused in VECTALIS's in-memory browser `ExcelJS.Workbook().xlsx.writeBuffer()` path.

