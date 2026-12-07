# VECTALIS — System Architecture

## 1. Unified Vercel Architecture (v2.0)
VECTALIS runs on a **frontend-first serverless architecture** deployed as a single Vercel project (`vercel.json`):

```text
Browser (React 19 + Vite SPA)
 ├── UI & State: React Query, ECharts, Tailwind CSS (light/dark tokens)
 ├── Off-Thread Worker: frontend/src/workers/analytics.worker.ts
 │    ├── Ingestion: PapaParse (CSV), ExcelJS (XLSX), JSON + magic-byte checks
 │    ├── Profiling & Quality: descriptive stats, completeness, duplicates
 │    └── SQL Engine: @duckdb/duckdb-wasm -> Apache Parquet + SQL aggregations
 ├── Persistence Client: frontend/src/services/dataStore.ts
 │    └── Direct Supabase Auth, PostgreSQL (RLS), and Storage (Parquet/raw files)
 └── Serverless Proxy Client: frontend/src/services/apiClient.ts
      ├── POST /api/v1/ai/dashboard (AI dashboard planning + fallback)
      ├── POST /api/v1/ai/ask (Grounded Q&A + conversational chart patches)
      ├── GET  /api/v1/system/capabilities (Safe provider capability flags)
      └── GET  /api/v1/auth/google/* & POST /api/v1/auth/oauth/supabase
```

## 2. Separation of Responsibilities
- **AI Plans, Browser Computes:** Serverless AI endpoints (`/api/v1/ai/dashboard`, `/api/v1/ai/ask`) inspect column metadata, sample statistics, and user prompts via Gemini / NVIDIA NIM (with deterministic fallback) to return Zod-validated structural JSON specifications. All KPI calculations, filters, time-series buckets (`strftime(DATE_TRUNC(...))`), medians, correlations, histograms, and scatter coordinates execute deterministically inside the browser's DuckDB-WASM Web Worker (`frontend/src/engines/analyticsEngine.ts`).
- **Private Credentials Server-Side Only:** `GEMINI_API_KEY`, `NVIDIA_API_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, and `GOOGLE_OAUTH_CLIENT_SECRET` never ship in `frontend/dist`.
- **Clean Serverless Architecture:** Legacy `backend/` (Python FastAPI), `render.yaml`, `frontend/vercel.json`, `wrangler.jsonc`, and `workers/` have been removed from the repository; production runs strictly on Vercel + browser DuckDB-WASM + Supabase (`https://vectalis.vercel.app/`).
