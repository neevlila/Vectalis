# Changelog

## [2.0.1-cleanup] — 2026-12-08 — Repository Cleanup & Dead Code Elimination
- Removed obsolete Python FastAPI backend (`backend/`, 60 files / 10,405 lines), `render.yaml`, and redundant `frontend/vercel.json` (analytical parity & scale tests live natively in `frontend/src/__tests__/`).
- Removed unused frontend dependency `class-variance-authority` and tightened internal-only exports (`filterTableRows`, `ApiError`, `getStoredRefreshToken`, `guessValueFormat`).
- Synchronized `README.md` and `docs/ARCHITECTURE.md` to match the final cleaned repository layout.

## [2.0.0] — 2026-12-08 — Browser-Native Intelligence

### Architecture & Infrastructure
- Migrated analytics engine, profiling, cleaning, Parquet serialization, and exports into browser Web Workers (`frontend/src/workers/analytics.worker.ts`) powered by `@duckdb/duckdb-wasm`, PapaParse, SheetJS, jsPDF, and ExcelJS.
- Replaced dedicated Python FastAPI Render backend with Vercel TypeScript Serverless Functions (`api/**/*.ts`) under unified Vercel deployment (`https://vectalis.vercel.app/`).
- Removed obsolete Cloudflare Workers proxy & keep-alive cron configuration (`wrangler.jsonc`, `workers/`).
- Added automated GitHub Actions CI pipeline (`.github/workflows/ci.yml`) running lockfile installs, production dependency audits, TypeScript checks, production build, API tests, frontend/engine/benchmark tests, and browser smoke verification.

### UI/UX & Dashboard Studio Fixes
- **UI-01 & UI-02:** Fixed `ChartWidget` flex-wrap header layout (`min-w-[min(100%,240px)]`) and shared `Select` minimum trigger/menu sizing (`min-w-[140px]` filters, `240px` menu floor) so half-width chart titles/subtitles and mobile filter controls never collapse or clip.
- **UI-03:** Replaced constrained `sm:w-auto` dashboard title `<input>` with semantic `<h1>` + inline click-to-edit rename input so full titles (e.g. `Executive Performance Overview`) render cleanly across `320px–2560px` viewports and `80%–200%` zoom.
- Improved `EChartCanvas` X-axis category label rotation/intervals, `KpiCard` responsive badge/value wrapping, and `AIAnalystPanel` subtitle wrapping.

### Security & Authentication Hardening
- Upgraded `zod` (`^4.6.7`) in root and frontend (`0` high/critical vulnerabilities in production `npm audit --omit=dev`).
- Upgraded `echarts` (`^6.1.0`) to resolve Apache ECharts XSS advisory (`GHSA-fgmj-fm8m-jvvx`).
- Completed end-to-end password recovery (`requestPasswordReset`, `verifyRecoverySession`, `updateRecoveredPassword`) supporting recovery hash/OTP/PKCE links and expired-link errors without account enumeration.
- Fixed standalone IndexedDB `mapDatasetRow` column/quality/cleaning metadata mapping (`frontend/src/services/dataStore.ts`).
- Added `robots.txt`, `sitemap.xml`, canonical/OG/Twitter metadata, WCAG AA primary button contrast (`#2563eb`), and skip navigation links.
