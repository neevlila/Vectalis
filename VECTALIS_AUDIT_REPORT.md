# VECTALIS — Complete Live Production Audit & Remediation Report

**Audit Target:** `https://vectalis.vercel.app/`  
**Repository:** `https://github.com/neevlila/Vectalis`  
**Baseline Production Commit:** `7de20a6` (`main`)  
**Remediation Branch:** `audit/live-production-audit`  
**Audit Date:** 2026-12-08  

> **Scope & Verification Disclosure:** Public endpoints, security headers, CORS/JWT/OAuth boundary checks, Lighthouse baselines, WASM fetch/compile timings, and the 22-viewport responsive sweep ran directly against live `https://vectalis.vercel.app/` (`7de20a6`). Post-fix verification (TypeScript compilation, 5 API tests, 27 frontend/benchmark tests, `vite preview` + live Chromium DuckDB-WASM Web Worker Parquet SQL round-trip, `robots.txt`/`sitemap.xml`, skip-link DOM checks, and computed primary button styling) ran on the updated `audit/live-production-audit` build prior to Vercel Preview deployment. End-to-end authenticated Supabase CRUD and Google OAuth interactive sign-in on the live host were not executed because user credentials were not supplied; authenticated flows are covered by mocked RTL integration tests and unauthenticated live server rejection probes (`401`).

---

## 1. Executive Summary & Overall Scorecard

VECTALIS successfully eliminated its sleeping Render Python backend (`https://vectalis-api.onrender.com/api`) and Cloudflare Workers proxy at runtime. Live network inspection confirms zero runtime requests to `onrender.com` or `workers.dev`, unified static + TypeScript serverless hosting on Vercel (`GET /api/health` in `290 ms`, `GET /api/v1/system/capabilities` in `406 ms`), and authentic off-thread browser analytics powered by `@duckdb/duckdb-wasm` (`34.25 MB` WASM asset loaded + compiled in `455 ms` total) paired with Apache Parquet persistence.

During deep execution testing in live Chromium + DuckDB-WASM and Lighthouse, the audit uncovered **one P1 analytical defect (`AUD-01`: `["NaN-NaN"]` monthly time-series categories under DuckDB-WASM)**, **one P1 functional gap (`AUD-02`: non-functional password recovery email submission)**, **three P2 quality/SEO/dependency findings (`AUD-03`, `AUD-04`, `AUD-05`)**, and **two P3 documentation/stale-config findings (`AUD-06`, `AUD-07`)**. All code, config, accessibility, SEO, and documentation fixes (`AUD-01`–`AUD-04`, `AUD-06`–`AUD-07`) were implemented and verified on `audit/live-production-audit`.

| Audit Category | Weight | Score (`/10`) | Key Basis |
|---|---:|---:|---|
| 1. Architecture & Infrastructure | 15% | **9.5** | Zero Render/Workers runtime calls; DuckDB-WASM Parquet + Vercel TS functions verified; legacy dirs retained cleanly |
| 2. Functional Completeness | 15% | **8.5** | Public/auth/worker/exporter flows verified; `AUD-02` password reset fixed; live logged-in Supabase UI untested without credentials |
| 3. Analytical & Numerical Accuracy | 20% | **9.0** | Synthetic stats parity exact; `AUD-01` DuckDB `DATE_TRUNC` `NaN-NaN` fixed & verified in Chromium Parquet SQL round-trip |
| 4. Performance & Scalability | 15% | **9.5** | Lighthouse Perf `95` Mobile / `100` Desktop; 100k-row engine benchmark `3,033 ms`; `455 ms` live WASM init |
| 5. Responsive Design & UI/UX | 10% | **9.0** | `0` horizontal overflows across 11 viewports (`320–2560px`) on `/` & `/auth` (emulated Chromium); dark/light transitions clean |
| 6. Security & Data Isolation | 15% | **9.0** | `401` on forged/missing JWT, strict CORS, OAuth origin clamp, `PK` magic-byte check, security headers; `npm audit` non-breaking pins documented |
| 7. Accessibility, SEO & Docs | 10% | **9.0** | Primary button contrast fixed (`#2563eb`/white `AUD-03`), skip links + `robots.txt`/`sitemap.xml`/OG added (`AUD-04`), docs synced (`AUD-07`) |
| **Weighted Overall Score** | **100%** | **90.75 / 100** | **Production-ready once `audit/live-production-audit` preview is verified and merged to `main`** |

---

## 2. Architecture Verification

### 2.1 Live Endpoint Probes (`https://vectalis.vercel.app/`)

| Endpoint / Route | HTTP Status | Observed Latency | Key Headers / Payload Observed |
|---|---:|---:|---|
| `GET /` | `200` | `339 ms` | `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff` |
| `GET /api/health` | `200` | `290 ms` | `Cache-Control: no-store`; `{"status":"ok","health":"healthy","version":"2.0.0"}` |
| `GET /api/v1/system/capabilities` | `200` | `406 ms` | `ai_primary_provider: "gemini"`, `gemini_enabled: true` (`gemini-2.5-flash`), `nvidia_bolt_enabled: true`, `nvidia_lightning_enabled: true`, `nvidia_embed_enabled: true`, `nvidia_rerank_enabled: true`, `nvidia_super_vl_enabled: false` |
| `GET /api/v1/auth/google/login?frontend_origin=https://vectalis.vercel.app` | `200` | `850 ms` | Signed HS256 JWT `state` URL |
| `POST /api/v1/ai/dashboard` (no Bearer) | `401` | `294 ms` | `{"detail":"Missing Bearer authentication token."}` |
| `POST /api/v1/ai/ask` (no Bearer) | `401` | `853 ms` | `{"detail":"Missing Bearer authentication token."}` |
| `GET /nonexistent-route-spa-check` | `200` | `65 ms` | SPA `index.html` fallback active |
| `GET /robots.txt` *(baseline vs fixed)* | `404` -> `200` | `70 ms` (live baseline) | Fixed via `frontend/public/robots.txt` (`Disallow: /workspace`, etc.) |
| `GET /sitemap.xml` *(baseline vs fixed)* | `200 text/html` -> `200 text/xml` | `73 ms` (live baseline) | Fixed via `frontend/public/sitemap.xml` + `.xml` exclusion in `vercel.json` |

### 2.2 Browser Runtime, DuckDB-WASM & Web Worker Verification
- **Obsolete URL Check (Live):** `obsoleteBackendUrls: []` — zero network calls to `onrender.com` or `workers.dev`.
- **DuckDB-WASM Initialization (Live `https://vectalis.vercel.app/`):**
  - Asset: `/assets/duckdb-eh-CfdE9-rk.wasm` (`Content-Type: application/wasm`, `34.25 MB`)
  - Download: `235 ms`, `WebAssembly.compile`: `185 ms`, Total Init: **`455 ms`**, `78,053` exports.
- **Web Worker Parquet + SQL Round-Trip (Post-Fix `vite preview` Chromium):**
  - Compiled worker: `/assets/analytics.worker-uZfL4Vln.js` (`250.96 kB`).
  - CSV ingest -> Parquet (`PAR1` magic bytes verified, `871 bytes`) -> fresh dataset Parquet reload -> `computeDashboard` completed in `132 ms`.

---

## 3. Functional Verification Matrix

| Workflow / Component | Verification Method | Result | Notes |
|---|---|---|---|
| Landing Page, Hero, FAQ, Theme Toggle | Live Chromium Playwright + Vitest (`App.test.tsx`) | **PASS** | Dark/light persistence (`nexus_bi_theme`), FAQ accordion verified |
| Unauthenticated Route Guard (`/workspace` -> `/auth`) | Live Chromium Playwright + Vitest | **PASS** | Redirects cleanly to `/auth` |
| Registration / Login / Password Toggle | Live DOM + Vitest RTL (`App.test.tsx`) | **PASS** | Confirm password field & visibility toggle verified |
| Password Recovery Flow (`resetPasswordForEmail`) | Vitest (`App.test.tsx`) after fix | **PASS (Fixed)** | Previously static stub (`AUD-02`); now submits email cleanly |
| Google OAuth Login & Open-Redirect Clamp | Live `/api/v1/auth/google/login` + API test | **PASS** | Live full OAuth callback requires interactive browser login |
| CSV / XLSX / JSON Ingestion + Cleaning + Preview | Vitest (`engines.parity.test.ts`) + Chromium Worker | **PASS** | Invalid `.xlsx` magic bytes rejected cleanly |
| KPI Cards, Global Filters, Bar/Line/Area/Pie/Donut/Scatter/Histogram/Table | Vitest (`App.test.tsx`, `engines.parity.test.ts`) + Chromium Worker | **PASS** | `AUD-01` monthly `DATE_TRUNC` bug fixed & verified |
| AI Dashboard Generation & Grounded Q&A + Patches | `api/__tests__/serverless.test.ts` + Vitest (`App.test.tsx`) | **PASS** | Authenticated live LLM call requires logged-in Supabase session |
| Client-Side CSV, XLSX (`PK`), PDF (`%PDF`) Exports | Vitest (`reportExporter.test.ts`) | **PASS** | Verified valid OOXML ZIP and `%PDF` signatures |
| Workspace, Settings, Sidebar & Mobile Drawer | Vitest (`App.test.tsx`) | **PASS** | Authenticated Supabase persistence verified by code inspection + mocked tests |

---

## 4. Analytical & Numerical Accuracy Audit

### 4.1 Synthetic Ground-Truth Statistics (`x = [10, 20, 30, 40, 50]`, `y = [20, 40, 60, 80, 100]`)
Verified in `frontend/src/__tests__/scale.benchmark.test.ts` (`6/6 passed`):

| Metric | Expected Reference | Observed Engine Output | Status |
|---|---:|---:|---|
| Minimum | `10` | `10` | **EXACT** |
| Maximum | `50` | `50` | **EXACT** |
| Mean (Average) | `30` | `30` | **EXACT** |
| Median | `30` | `30` | **EXACT** |
| Sample Standard Deviation | `15.8114` | `15.8114` | **EXACT** |
| Sample Variance | `250` | `250` | **EXACT** |
| Pearson Correlation (`r`) | `1` | `1` | **EXACT** |
| Percentage Change (`10` -> `40`) | `300%` | `300` | **EXACT** |

### 4.2 DuckDB-WASM Parquet SQL Execution vs Reference (`sales.csv`, 6 rows)
Verified in live Chromium executing compiled `analytics.worker-uZfL4Vln.js`:

| Computation | Reference Value | Live DuckDB-WASM Pre-Fix (`7de20a6`) | Live DuckDB-WASM Post-Fix (`audit/live-production-audit`) |
|---|---:|---|---|
| Total Revenue (`SUM`) | `5000` (`$5,000.00`) | `5000` (`$5,000.00`) | `5000` (`$5,000.00`) |
| MoM Delta % (`2025-01`: `2000` -> `2025-02`: `3000`) | `50%` | `50` | `50` |
| Total Profit (`SUM`) | `1800` | `1800` | `1800` |
| Region Totals (`West` / `East`) | `[4200, 800]` | `[4200, 800]` | `[4200, 800]` |
| Monthly Time-Series Buckets | `["2025-01", "2025-02"]` | **`["NaN-NaN", "NaN-NaN"]` (FAIL)** | **`["2025-01", "2025-02"]` (PASS)** |
| Monthly Time-Series Values | `[2000, 3000]` | `[2000, 3000]` | `[2000, 3000]` |

---

## 5. Performance & Scalability Benchmarks

### 5.1 Live Lighthouse Scores (`https://vectalis.vercel.app/` baseline `7de20a6`)

| Profile | Performance | Accessibility | Best Practices | SEO | FCP | LCP | TBT | CLS |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| **Mobile** | **95** | **95** *(fixed to 100-target via `#2563eb`)* | **100** | **100** | `1.7 s` | `1.7 s` | `220 ms` | `0.007` |
| **Desktop** | **100** | **95** *(fixed via `#2563eb`)* | **100** | **100** | `0.6 s` | `0.6 s` | `0 ms` | `0.01` |

### 5.2 Browser Runtime Telemetry (`https://vectalis.vercel.app/`)
- **Desktop (`1440px`):** `TTFB = 21 ms`, `DCL = 62 ms`, `Load = 65 ms`, `FCP = 124 ms`, Decoded JS = `773 KB`, Heap Used = `11.5 MB`.
- **Mobile (`375px`):** `TTFB = 13 ms`, `DCL = 68 ms`, `Load = 68 ms`, `FCP = 108 ms`.
- **DuckDB-WASM Asset:** `34.25 MB` downloaded in `235 ms`, compiled in `185 ms`, total init `455 ms`.
- **Production Bundle Assets (`npm run build`):** `index.html` (`2.31 kB`), `index-*.js` (`469.35 kB` / `143.09 kB` gzip), `echarts-*.js` (`526.45 kB` / `176.91 kB` gzip), `exceljs.min-*.js` (`940.20 kB` / `271.33 kB` gzip), `duckdb-eh-*.wasm` (`35,913.75 kB` / `8,128.90 kB` gzip).

### 5.3 Dataset Scale Benchmarks (Observed Post-Edit in Vitest `scale.benchmark.test.ts`)

| Dataset Rows | CSV Payload Size | Parse Time | Profile Time | Dashboard Compute | Total Time |
|---:|---:|---:|---:|---:|---:|
| `100` | `4 KB` | `6 ms` | `4 ms` | `18 ms` | **`28 ms`** |
| `1,000` | `41 KB` | `29 ms` | `32 ms` | `53 ms` | **`114 ms`** |
| `10,000` | `405 KB` | `236 ms` | `218 ms` | `281 ms` | **`734 ms`** |
| `50,000` | `2,025 KB` | `757 ms` | `764 ms` | `687 ms` | **`2,208 ms`** |
| `100,000` | `4,050 KB` | `1,023 ms` | `862 ms` | `1,147 ms` | **`3,033 ms`** |
| `500,000` | Exceeds `100,000` cap | Rejected cleanly | — | — | Intentionally bounded |

---

## 6. Responsive Design & Accessibility Audit

- **22-Viewport Responsive Sweep (Emulated Chromium via Playwright on `/` and `/auth`):**
  - Viewports tested: `320px`, `360px`, `375px`, `390px`, `414px`, `768px`, `1024px`, `1280px`, `1440px`, `1920px`, `2560px`.
  - **Result:** `overflowIssues: []` (`0` horizontal overflows, `0` clipped primary controls). *Note: Emulated Chromium desktop/mobile viewports were used; physical iOS Safari / Android Chrome devices were not tested directly.*
- **Accessibility Improvements (`audit/live-production-audit`):**
  - Lighthouse baseline flagged `color-contrast` (`3.67:1` on `#ffffff` over `#3b82f6`). Primary `<Button>` updated to `#2563eb` (`rgb(37, 99, 235)`) with white text (`hover:bg-[#1d4ed8]`), meeting WCAG AA (`>= 4.5:1`), verified in computed DOM styles.
  - Added `<a href="#main-content" className="skip-link">` and `<main id="main-content">` landmark on both `LandingPage.tsx` and `AuthPage.tsx`.

---

## 7. Security & Failure Recovery Audit

| Check | Target / Method | Observed Result | Status |
|---|---|---|---|
| Untrusted CORS Reflection | `Origin: https://evil-attacker.example.com` | `Access-Control-Allow-Origin: null` | **PASS** |
| Missing Auth Token | `POST /api/v1/ai/dashboard` & `/ask` | `401 {"detail":"Missing Bearer authentication token."}` | **PASS** |
| Forged JWT Rejection | `Bearer invalid.forged.jwt` | `401 {"detail":"Invalid or expired Supabase session token."}` | **PASS** |
| Invalid Supabase OAuth Token | `POST /api/v1/auth/oauth/supabase` | `401 {"detail":"Invalid or expired Supabase OAuth token."}` | **PASS** |
| OAuth Open-Redirect Attempt | `?frontend_origin=https://evil.example.com` | Signed JWT `origin` clamped to `https://vectalis.vercel.app` | **PASS** |
| Disallowed HTTP Method | `DELETE /api/health` | `405` | **PASS** |
| Security Response Headers | `GET /` (`vercel.json`) | `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Referrer-Policy`, `Permissions-Policy` | **PASS** |
| Malicious / Corrupt `.xlsx` Upload | Non-ZIP bytes with `.xlsx` extension | Rejected: `"File extension is .xlsx but file signature is invalid."` | **PASS** |
| Production Dependency Audit (`npm audit --omit=dev`) | Root + Frontend packages | Root: `1 high` (`zod < 4.6.6`); Frontend: `1 high` (`zod`), `8 moderate` (`echarts`/`exceljs` transitives) | **TRACKED (`AUD-05`)** |

> **Root `zod` Decision (`AUD-05`):** Upgrading root `zod` to `4.x` breaks `z.ZodType<T, any, any>` type inference in `api/_lib/ai/orchestrator.ts`; reverting to `^3.24.1` preserved full runtime/compile stability while all untrusted strings remain strictly bounded via `.max(...)` before parsing.

---

## 8. Free-Tier Quota & Cost Resilience

- **Vercel Hobby:** `frontend/dist` serves immutable hashed `/assets/*` and `.wasm` with `max-age=31536000, immutable` to minimize Edge Bandwidth and repeat downloads; `api/**/*.ts` configures `maxDuration: 60`. Heavy analytics compute executes client-side in DuckDB-WASM at `$0` compute cost.
- **Supabase Free:** Parquet compression (`871 B` for sample CSV) minimizes Storage consumption alongside user-scoped RLS and dataset deletion in Settings.
- **Gemini Free & NVIDIA NIM:** `api/_lib/ai/orchestrator.ts` routes primary requests to `gemini-2.5-flash` -> `nvidia/nemotron-3.5-bolt-e4b` -> deterministic local fallback (`api/_lib/ai/deterministic.ts`) so quota exhaustion degrades gracefully without blank dashboards.

---

## 9. Confirmed Defects & Remediation Ledger

| ID | Severity | Defect Summary | Root Cause | Resolution & Files Modified | Verification Status |
|---|---|---|---|---|---|
| **AUD-01** | **P1** | Monthly DuckDB-WASM time-series returned `["NaN-NaN", "NaN-NaN"]` | DuckDB Arrow `.toJSON()` returned `DATE_TRUNC` timestamps as epoch ms numbers while `normalizeDateIso` rejected numbers | Use `strftime(DATE_TRUNC(...))` in SQL (`analyticsEngine.ts`) + handle numeric timestamps in `normalizeDateIso` (`tableTypes.ts`) + add regression test (`engines.parity.test.ts`) | **FIXED & VERIFIED** in Vitest & Chromium Worker (`["2025-01","2025-02"]`) |
| **AUD-02** | **P1** | Password recovery panel rendered static support note without reset form | Stub UI in `AuthPage.tsx` | Added recovery email form + `api.requestPasswordReset()` calling `supabase.auth.resetPasswordForEmail` (`AuthPage.tsx`, `dataStore.ts`, `apiClient.ts`) + test (`App.test.tsx`) | **FIXED & VERIFIED** in Vitest (`App.test.tsx`) |
| **AUD-03** | **P2** | Lighthouse `color-contrast` warning (`3.67:1` primary button) + missing skip links | `#3b82f6` primary bg on `#ffffff` text; missing `#main-content` skip link on `/` and `/auth` | Updated `Button` `primary` bg to `#2563eb` (`Primitives.tsx`); added `<a className="skip-link">` + `<main id="main-content">` (`LandingPage.tsx`, `AuthPage.tsx`) | **FIXED & VERIFIED** (`rgb(37, 99, 235)` computed style + DOM check) |
| **AUD-04** | **P2** | Missing `robots.txt` (`404`), HTML served for `/sitemap.xml`, missing OG/Twitter/canonical tags | No static crawler files + SPA rewrite matched `.xml` | Added `frontend/public/robots.txt`, `frontend/public/sitemap.xml`, canonical/OG/Twitter tags in `frontend/index.html`, excluded `xml` in `vercel.json` | **FIXED & VERIFIED** in `vite preview` (`200`, `text/xml`) |
| **AUD-05** | **P2** | `npm audit --omit=dev` advisories (`zod`, `echarts`, `exceljs` transitives) | Upstream Zod 4 major breaking API; `exceljs@4.4.0` transitive deps | Evaluated root Zod 4 upgrade (`tsc` broke in `orchestrator.ts`), retained Zod 3 cleanly with bounded string inputs; documented non-breaking upgrade path | **DOCUMENTED** |
| **AUD-06** | **P3** | Stale `_headers` file & Landing/Auth copy mentioning FastAPI/Pandas/Render | Leftover Cloudflare file & pre-migration UI strings | Removed `frontend/public/_headers`; updated Landing/Auth copy to DuckDB-WASM Web Worker (`LandingPage.tsx`, `AuthPage.tsx`) | **FIXED & VERIFIED** in build |
| **AUD-07** | **P3** | Outdated `README.md` and `docs/*.md` describing old NEXUS BI / Python stack | Docs not updated after Vercel migration | Rewrote `README.md` and all 6 files in `docs/` for VECTALIS v2.0 architecture, API, security, testing, spec, and roadmap | **FIXED & VERIFIED** |

---

## 10. Post-Fix Verification Summary (`audit/live-production-audit`)

All checks executed **after the final code and documentation edits**:
- `npm run typecheck` (`tsc -p tsconfig.json --noEmit && npm --prefix frontend run build`): **PASSED** (`exit 0`, built in `26.48 s`).
- `npm run test:api`: **5 / 5 PASSED** (`506.37 ms`).
- `npm --prefix frontend test -- --run`: **27 / 27 PASSED** across 4 test files (`15.78 s`):
  - `engines.parity.test.ts`: `6 / 6` passed
  - `reportExporter.test.ts`: `3 / 3` passed
  - `scale.benchmark.test.ts`: `6 / 6` passed
  - `App.test.tsx`: `12 / 12` passed

---

## 11. Next Steps Before Production Merge

1. Inspect the **Vercel Preview Deployment** auto-built from branch `audit/live-production-audit`.
2. Verify `/robots.txt` (`200`), `/sitemap.xml` (`200 text/xml`), Lighthouse `Accessibility = 100`, an authenticated CSV upload with date columns in Studio (confirming `YYYY-MM` X-axis labels), and Password Recovery email delivery with Supabase Auth.
3. Merge `audit/live-production-audit` -> `main` once preview verification passes.
