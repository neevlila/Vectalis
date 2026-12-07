# VECTALIS — Development Roadmap

## Completed Phases
- **Phase 0–6 (v1.0 — Legacy Python/Cloudflare Prototype):** Initial FastAPI/Pandas backend on Render (`vectalis-api.onrender.com`), React/Vite/Tailwind/ECharts frontend on Cloudflare Workers, Supabase PostgreSQL schema + RLS.
- **Phase 7 (v2.0 — Frontend-First Serverless & DuckDB-WASM Migration):**
  - Migrated ingestion, profiling, cleaning, Parquet conversion, and analytical SQL aggregations into an off-thread Web Worker (`frontend/src/workers/analytics.worker.ts`) powered by `@duckdb/duckdb-wasm`, PapaParse, and SheetJS.
  - Migrated client persistence (Auth, Datasets, Dashboards, Versions, Conversations, Storage) directly to `@supabase/supabase-js` with offline IndexedDB fallback (`frontend/src/services/dataStore.ts`).
  - Migrated AI planning, Q&A, multimodal analysis, and OAuth state signing to unified Vercel TypeScript Serverless Functions (`api/**/*.ts`).
- **Phase 8 (Live Production Audit & Hardening — `audit/live-production-audit`):**
  - Fixed DuckDB Arrow `DATE_TRUNC` epoch timestamp formatting (`strftime` + numeric `normalizeDateIso` support, `AUD-01`).
  - Restored interactive password recovery email input and `resetPasswordForEmail` dispatch (`AUD-02`).
  - Improved primary button WCAG contrast (`#2563eb` / white, `AUD-03`), added `robots.txt`, `sitemap.xml`, canonical/OG/Twitter meta tags, skip links (`AUD-04`), and synchronized documentation (`README.md`, `docs/*`).
