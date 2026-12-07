# VECTALIS — Testing & Verification Guide

## 1. Automated Test Suites

### Serverless API Suite (Node Test Runner + TypeScript)
```bash
npm run test:api
```
Compiles `tsconfig.test.json` and runs `api/__tests__/serverless.test.ts` covering:
- `GET /api/health`
- `GET /api/v1/system/capabilities` (secret redaction + limits)
- `POST /api/v1/ai/dashboard` (auth enforcement + deterministic plan fallback)
- `POST /api/v1/ai/ask` (grounded Q&A + dashboard patch edits)
- `api/_lib/googleOAuth` signed JWT state & origin clamping

### Frontend Unit, Engine Parity, Exporter & Benchmark Suites (Vitest)
```bash
npm --prefix frontend test -- --run
```
Runs 4 test suites (`33` tests):
- `frontend/src/__tests__/App.test.tsx` (`13` tests): Landing page, theme toggle, FAQ, auth redirect/validation/visibility, password recovery email + session/update flow, Studio UI clipping regression (`UI-01..UI-03`), scatter/histogram switching, settings permissions, responsive sidebar/drawer, loading states.
- `frontend/src/__tests__/engines.parity.test.ts` (`6` tests): CSV/XLSX/JSON ingestion parity, aggregations (`sum`, `avg`, `median`, `min`, `max`, `count_distinct`, MoM delta), scatter/histogram, interactive cleaning (`drop_duplicates`, median/mode imputation, `revert_to_raw`), magic-byte rejection, numeric epoch date normalization (`AUD-01` regression guard).
- `frontend/src/__tests__/reportExporter.test.ts` (`3` tests): Client-side CSV, XLSX (`PK` OOXML signature), and PDF (`%PDF` header) export validation.
- `frontend/src/__tests__/scale.benchmark.test.ts` (`11` tests): Synthetic ground-truth statistics parity, `100` to `100,000`-row performance benchmarks, `5`/`20`/`50`/`100`-column wide dataset benchmarks, and `500k` row-cap rejection check.

### Full Build & Typecheck
```bash
npm run typecheck
```
Verifies root `tsconfig.json` and builds `frontend/dist` (`tsc -b && vite build`).

## 2. Live Browser & DuckDB-WASM Verification
The compiled analytics Web Worker (`frontend/dist/assets/analytics.worker-*.js`) and DuckDB-WASM bundle (`duckdb-eh-*.wasm`) can be tested interactively using `vite preview` + Chromium Playwright automation to verify Parquet write/read round-trips, `strftime(DATE_TRUNC(...))` bucketing, and Web Worker heap behavior.
