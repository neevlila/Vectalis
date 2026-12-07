# VECTALIS — Turn data into direction.

VECTALIS is a frontend-first AI Business Intelligence and automated dashboard generation platform deployed on **Vercel** (`https://vectalis.vercel.app/`).

It pairs **in-browser DuckDB-WASM + Web Worker analytics** (Parquet persistence, deterministic aggregations, statistical profiling, reversible cleaning, and multi-format export) with **Vercel TypeScript Serverless Functions** for authenticated Gemini / NVIDIA NIM AI planning and **Supabase** for auth, PostgreSQL persistence, and dataset storage.

---

## Key Capabilities

- **Zero-Sleep Unified Deployment:** Hosted as a single Vercel project (`frontend/dist` static bundle + `api/**/*.ts` serverless functions). No continuously running Render or Python server is required.
- **Browser Analytics Engine (`Web Worker` + `DuckDB-WASM`):**
  - Parses **CSV** (PapaParse), **XLSX** (ExcelJS), and **JSON** up to 10 MB / 100,000 rows directly in the browser off the main thread (`frontend/src/workers/analytics.worker.ts`).
  - Validates file extensions against binary signatures (e.g., ZIP `PK` magic bytes for `.xlsx`, `PAR1` for Parquet).
  - Exports canonical Apache Parquet working tables into Supabase Storage and runs SQL aggregations (`SUM`, `AVG`, `MIN`, `MAX`, `COUNT`, `COUNT_DISTINCT`, `MEDIAN`, time-series `strftime(DATE_TRUNC(...))`, MoM comparison, histograms, scatter plots, Pearson correlation, and paginated tables).
- **Grounded AI Planning ("AI Plans, Engine Computes"):**
  - `POST /api/v1/ai/dashboard` and `POST /api/v1/ai/ask` use **Gemini** (`gemini-2.5-flash`) with **NVIDIA NIM** fallback (`nvidia/nemotron-3.5-bolt-e4b`) and deterministic fallback (`api/_lib/ai/deterministic.ts`) to plan Zod-validated dashboard specs and conversational patch edits without letting LLMs fabricate numbers.
- **Direct Supabase Persistence & Auth:**
  - Email/password registration & sign-in, interactive password reset (`resetPasswordForEmail`), and Google OAuth via Supabase Auth + `/api/v1/auth/google/*`.
  - PostgreSQL datasets, dashboards, dashboard version snapshots, and AI conversation history protected by Row-Level Security (RLS), with offline/standalone IndexedDB fallback when Supabase credentials are absent.
- **Client-Side Multi-Format Export:**
  - **PDF** executive summaries (`jspdf` + `jspdf-autotable` + ECharts snapshot), multi-sheet **Excel** `.xlsx` workbooks (`exceljs`), and **CSV** exports computed directly in the browser.

---

## Architecture Overview

| Layer | Technology | Location |
|---|---|---|
| **Frontend UI** | React 19, TypeScript, Vite 6, Tailwind CSS, Apache ECharts 6.1 | `frontend/src/` |
| **Browser Analytics** | Web Worker, DuckDB-WASM (`@duckdb/duckdb-wasm`), PapaParse, ExcelJS | `frontend/src/engines/`, `frontend/src/workers/` |
| **Client Exporters** | jsPDF, jspdf-autotable, ExcelJS | `frontend/src/engines/reportExporter.ts` |
| **Serverless API** | Vercel Functions (Node.js 20+, TypeScript, Zod v4, `jose`) | `api/` |
| **Auth, DB, Storage** | Supabase Auth, PostgreSQL (RLS), Supabase Storage (`nexus-datasets`, `nexus-reports`) | `frontend/src/services/`, `supabase/migrations/` |
| **CI/CD** | GitHub Actions (`npm ci`, `npm audit`, typecheck, build, API/Vitest, browser smoke) | `.github/workflows/ci.yml` |

---

## Environment Variables (Vercel)

### Client (`VITE_*`)
- `VITE_SUPABASE_URL` — Supabase project URL
- `VITE_SUPABASE_ANON_KEY` — Supabase anonymous public key

### Serverless Functions (`api/`)
- `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, `SUPABASE_JWT_SECRET`
- `GEMINI_API_KEY`, `GEMINI_MODEL` (default `gemini-2.5-flash`)
- `AI_PRIMARY_PROVIDER` (`gemini` | `nvidia_bolt`), `AI_FALLBACK_PROVIDER` (`nvidia_bolt` | `gemini` | `none`), `AI_FALLBACK_ENABLED` (`true`)
- `NVIDIA_API_KEY`, `NVIDIA_BOLT_ENABLED`, `NVIDIA_BOLT_MODEL`, `NVIDIA_LIGHTNING_ENABLED`, `NVIDIA_EMBED_ENABLED`, `NVIDIA_RERANK_ENABLED`
- `GOOGLE_OAUTH_CLIENT_ID`, `GOOGLE_OAUTH_CLIENT_SECRET`, `GOOGLE_OAUTH_REDIRECT_URI` (optional custom OAuth flow)
- `FRONTEND_APP_URL`, `ALLOWED_ORIGINS`, `MAX_UPLOAD_SIZE_MB` (default `10`), `MAX_DATASET_ROWS` (default `100000`)

---

## Local Development & Verification

```bash
# Install root and frontend dependencies
npm install && npm --prefix frontend install

# Start Vite dev server
npm run dev:frontend

# Typecheck root API + build frontend production bundle
npm run typecheck

# Run serverless API integration tests
npm run test:api

# Run frontend unit, engine parity, exporter, and scale benchmark suites
npm --prefix frontend test -- --run
```

---

## Deployment & Known Limitations

- **Deployment:** Root `vercel.json` builds `frontend/` into `frontend/dist` and deploys `api/**/*.ts` serverless functions under one Vercel Hobby project (`https://vectalis.vercel.app/`).
- **Known Limitations:** Seven non-reachable transitive moderate advisories exist inside `exceljs@4.4.0` (`glob`, `archiver`, `rimraf`, `uuid` CLI/fs modules unused in browser in-memory exports); AI & dataset processing respect free-tier quotas (10 MB / 100k rows max per file, Zod-bounded inputs, deterministic AI fallback).

## Documentation

- [Architecture](docs/ARCHITECTURE.md)
- [API Documentation](docs/API_DOCUMENTATION.md)
- [Security](docs/SECURITY.md)
- [Testing](docs/TESTING.md)
- [Changelog](CHANGELOG.md)
- [Live Production Audit Report](VECTALIS_AUDIT_REPORT.md)
- [Final Release Report (v2.0.0)](VECTALIS_FINAL_RELEASE_REPORT.md)
