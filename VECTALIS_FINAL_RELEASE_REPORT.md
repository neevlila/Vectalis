# VECTALIS v2.0.0 — Final Engineering & Release Report

**Production URL:** `https://vectalis.vercel.app/`  
**Repository:** `https://github.com/neevlila/Vectalis`  
**Release Version:** `v2.0.0` (`VECTALIS v2.0.0 — Browser-Native Intelligence`)  
**Release URL:** `https://github.com/neevlila/Vectalis/releases/tag/v2.0.0`  
**Weighted Production Readiness Score:** **93.00 / 100** *(recalculated strictly from verified post-fix evidence; baseline was 90.75/100)*

---

## 1. GitHub & Release Status

| Item | Verified Value |
|---|---|
| Original `main` Commit (Baseline) | `7de20a6` |
| Working / Audit Stabilization Branch | `audit/live-production-audit` (starting from `48ec463`) |
| Final Branch Tip Commit (before merge) | `fb19fce` (`ci: pin ubuntu-24.04 runner for Playwright Chromium smoke check`) |
| Pull Request | **PR #2** (`https://github.com/neevlila/Vectalis/pull/2`) — `release: VECTALIS v2.0.0 — UI fixes, security hardening, CI/CD and production stabilization` |
| Merge Status | **MERGED** (`merge` method) |
| Merge Commit Hash (`main` / `v2.0.0`) | `b3077af2a6a1e3ed349184c022a77cd7a89f8ee7` (`b3077af`) |
| Annotated Git Tag & GitHub Release | `v2.0.0` — `https://github.com/neevlila/Vectalis/releases/tag/v2.0.0` |
| GitHub Metadata Updated | Description, homepage (`https://vectalis.vercel.app/`), and 14 repository topics applied via GitHub REST API (`200 OK`) |

---

## 2. Dashboard Studio UI Fixes (`UI-01`, `UI-02`, `UI-03`)

### UI-01 & UI-02 — Card & Control Text Clipping (`ChartWidget`, `Select`, Filter Bar, `KpiCard`, `AIAnalystPanel`)
- **Affected Reusable Components:**
  - `frontend/src/components/dashboard/ChartWidget.tsx` (Lines 74–88): Half-width chart cards (`width === 1` inside 2-column grid on `1280px` desktop) rendered primary `<h3>` title and secondary `<p>` subtitle at **`0px` width** (`titleClientW: 0`, `subClientW: 0`) because `sm:flex-row` placed the `~270px` right toolbar (`Select` + 4 buttons) alongside `<div className="min-w-0 flex-1">` without flex-wrap minimum width preservation.
  - `frontend/src/components/ui/Select.tsx` & `DashboardStudioPage.tsx` Filters: Filter dropdown buttons (`All region`, `All category`) used `min-w-0 flex-1` inside a wrapping row alongside `<input type="date">`, compressing to **`28px` width (`"A v"`)** at `375px` mobile; portal menus defaulted to `180px` minimum width and truncated primary labels + secondary descriptions.
  - Shared polish across sibling components: `KpiCard.tsx` (`flex-wrap`, `shrink-0` badges), `EChartCanvas.tsx` (axis label rotation & `interval: 0` on small/medium category sets so `"Europe & Middle East"` renders cleanly instead of dropping), `AIAnalystPanel.tsx` (`flex-1` & subtitle wrapping), `WorkspacePage.tsx`, and `UploadPage.tsx`.
- **Root-Cause Fixes:**
  - Updated `ChartWidget.tsx` header to `flex-wrap items-start justify-between gap-2.5 sm:gap-3` with `min-w-[min(100%,240px)] flex-1` and wrapping `break-words` heading/subtitle so half-width cards cleanly stack controls below full-width titles while wide cards remain single-row.
  - Updated `Select.tsx` trigger with `min-w-0 max-w-full`, label `min-w-0 flex-1 truncate`, portal menu floor `240px` with wrapping option label/description text, and enforced `min-w-[140px]` on Studio filter selects.
- **Files Modified:** `frontend/src/components/dashboard/ChartWidget.tsx`, `frontend/src/components/ui/Select.tsx`, `frontend/src/components/dashboard/KpiCard.tsx`, `frontend/src/components/charts/EChartCanvas.tsx`, `frontend/src/components/ai-assistant/AIAnalystPanel.tsx`, `frontend/src/pages/Dashboard/DashboardStudioPage.tsx`, `frontend/src/pages/Workspace/WorkspacePage.tsx`, `frontend/src/pages/Upload/UploadPage.tsx`.

### UI-03 — Dashboard Title Clipping (`"Executive Performance Overv..."`)
- **Affected Component:** `frontend/src/pages/Dashboard/DashboardStudioPage.tsx` (Studio Top Bar).
- **Root Cause:** `<input aria-label="Dashboard title" className="... sm:w-auto sm:min-w-[220px] ...">` used HTML `<input>` default intrinsic width (`~20ch`), locking width at `284px` (`scrollWidth: 326px`) despite free horizontal space and clipping `"Executive Performance Overview"` to `"Executive Performance Overv"`.
- **Fix Applied:** Replaced static `sm:w-auto` input with a semantic `<h1>` heading (`min-w-[min(100%,280px)] flex-1` container, `break-words`) paired with an inline edit trigger (`aria-label="Edit dashboard title"`) opening an auto-focused full-width `<input aria-label="Dashboard title">` (`Enter` commits, `Escape` reverts).

### Visual Evidence & Responsive / Zoom Verification
- **Before Screenshots:**
  - Desktop `1280x800`: [before_studio_1280.png](file:///C:/Users/hp/.gemini/antigravity/brain/11717560-234f-4f2c-8861-e5ac61243289/scratch/before_studio_1280.png) *(shows `0px` half-width Chart #1 & #2 headers and clipped `Executive Performance Overv`)*
  - Mobile `375x812`: [before_studio_375.png](file:///C:/Users/hp/.gemini/antigravity/brain/11717560-234f-4f2c-8861-e5ac61243289/scratch/before_studio_375.png) *(shows Filter buttons compressed to `"A v"`)*
- **After Screenshots:**
  - Desktop `1280x800` (Dark): [after_studio_1280.png](file:///C:/Users/hp/.gemini/antigravity/brain/11717560-234f-4f2c-8861-e5ac61243289/scratch/after_studio_1280.png)
  - Desktop `1280x800` (Light): [after_studio_1280_light.png](file:///C:/Users/hp/.gemini/antigravity/brain/11717560-234f-4f2c-8861-e5ac61243289/scratch/after_studio_1280_light.png)
  - Mobile `375x812` (Dark): [after_studio_375.png](file:///C:/Users/hp/.gemini/antigravity/brain/11717560-234f-4f2c-8861-e5ac61243289/scratch/after_studio_375.png)
- **Tested Viewports (Playwright Chromium Emulation, `320px–2560px`):** `320`, `360`, `375`, `390`, `414`, `768`, `1024`, `1280`, `1366`, `1440`, `1920`, `2560` — **`0` horizontal overflows (`overflowX: false`)**, **`0` clipped chart titles (`minChartTitleW: 247–477px`)**, filter selects `>= 138px`, `h1` `324/324px` at `1024–2560px`.
- **Zoom Levels (`80%`, `100%`, `125%`, `150%`, `200%` CSS zoom at `1280px`):** `overflowX: false` across all 5 zoom levels. *(Emulated Chromium viewports/zoom; physical mobile hardware was not tested directly.)*
- **Regression Test Result:** `App.test.tsx` layout regression test passed (`13/13`).

---

## 3. Security & Authentication

### Dependency Vulnerabilities (`npm audit --omit=dev`)

| Advisory / Package | Workspace | Baseline | Current Status |
|---|---|---|---|
| `zod < 4.6.6` (**HIGH**, `GHSA-mrhx-c7xc-m3w5`) | Root (`api/`) & `frontend/` | Open (`1 high` each) | **RESOLVED** (`zod@^4.6.7`, updated `z.ZodType<T>` in `api/_lib/ai/providers.ts` & `@hookform/resolvers@^5.9.2` in `frontend/`) |
| `echarts < 6.1.0` (**MODERATE XSS**, `GHSA-fgmj-fm8m-jvvx`) | `frontend/` | Open | **RESOLVED** (`echarts@^6.1.0`, verified `triggerOn` typing & CanvasRenderer output) |
| `exceljs@4.4.0` transitives (`glob`, `archiver`, `archiver-utils`, `zip-stream`, `rimraf`, `uuid` — 7 **MODERATE**) | `frontend/` | Open | **RESIDUAL DOCUMENTED** (No 4.x patch upstream; `npm audit --omit=dev --audit-level=high` exits `0`; browser uses in-memory `Workbook().xlsx.writeBuffer()` without filesystem `glob`/`archiver`/`rimraf`) |

### Authentication, Password Recovery & Supabase Isolation
- **Password Recovery (`AuthPage.tsx`, `dataStore.ts`, `apiClient.ts`):**
  - **Implemented & Unit-Tested:** Email reset form (`requestPasswordReset` -> non-enumerating confirmation message), recovery token handling (`verifyRecoverySession` supporting hash `#access_token=...&type=recovery`, OTP `?token_hash=...`, PKCE `?code=...`, and error descriptions `#error_description=...`), and new password form (`updateRecoveredPassword` + Zod >= 8 char & match validation).
  - **Blocked on Live Production:** Interactive end-to-end inbox email delivery, recovery link click-through, Google OAuth interactive browser sign-in, and two-account live PostgreSQL cross-user CRUD could not run live because Supabase Auth `GET /auth/v1/settings` confirms **`mailer_autoconfirm: false`** and verified test-account inbox/OAuth credentials were not provided.
- **Supabase RLS & Access Control Verification:**
  - **SQL Migration Audit (`003_complete_supabase_rls_triggers_storage.sql`, `005_background_jobs.sql`):** Verified RLS enabled + `REVOKE ALL FROM anon, PUBLIC` + `(SELECT auth.uid()) = user_id` + parent ownership `EXISTS(...)` checks across all 8 tables (`profiles`, `datasets`, `dashboards`, `dashboard_versions`, `ai_conversations`, `ai_messages`, `reports`, `jobs`), plus private buckets (`nexus-datasets`, `nexus-reports`) with folder-prefix RLS `(storage.foldername(name))[1] = (SELECT auth.uid())::text`.
  - **Live Supabase Anon Probes:** Queries across all 8 REST tables with `VITE_SUPABASE_ANON_KEY` returned **`401 permission denied`** (`42501`); Storage endpoints returned private `NoSuchKey`/`400`.
  - **API Credential Protection:** Live `/api/v1/system/capabilities` verified zero leaked keys; `/api/v1/ai/dashboard` returned `401` on missing/forged Bearer tokens; `/api/v1/auth/google/login` clamped `evil.example.com` origin strictly to `https://vectalis.vercel.app`.

---

## 4. Testing, Benchmarks & CI/CD

### Executed Automated Suites (`fb19fce` / `b3077af`)

| Check / Suite | Result | Details |
|---|---|---|
| `npm run typecheck` | **PASSED** (`27.42 s`) | Root `tsc` + `frontend` `tsc -b && vite build` |
| `npm run test:api` | **5 / 5 PASSED** (`842 ms`) | Health, capabilities redaction, AI dashboard auth+fallback, AI ask/patch, OAuth JWT state/origin clamp |
| `npm --prefix frontend test -- --run` | **33 / 33 PASSED** (`13.57 s`) | `engines.parity.test.ts` (6), `reportExporter.test.ts` (3), `scale.benchmark.test.ts` (11), `App.test.tsx` (13) |
| GitHub Actions CI (`.github/workflows/ci.yml`) | **PASSED** (`fb19fce` & `b3077af`) | All steps (Lockfile install, `npm audit --audit-level=high`, typecheck/build, 5 API tests, 33 Vitest tests, Playwright Chromium smoke check) |

### Scale & Multi-Column Benchmarks (`scale.benchmark.test.ts` — Measured)

| Configuration | Size / Columns | Parse | Profile | Compute | Total |
|---|---|---:|---:|---:|---:|
| `100` rows | `4 KB` / 7 cols | `2 ms` | `1 ms` | `8 ms` | **`12 ms`** |
| `1,000` rows | `41 KB` / 7 cols | `12 ms` | `12 ms` | `22 ms` | **`46 ms`** |
| `10,000` rows | `405 KB` / 7 cols | `110 ms` | `105 ms` | `147 ms` | **`362 ms`** |
| `50,000` rows | `2,025 KB` / 7 cols | `466 ms` | `762 ms` | `508 ms` | **`1,735 ms`** |
| `100,000` rows | `4,050 KB` / 7 cols | `949 ms` | `740 ms` | `1,189 ms` | **`2,879 ms`** |
| `5` cols x `1,000` rows | Mixed types | `19 ms` | `11 ms` | `8 ms` | **`37 ms`** |
| `20` cols x `1,000` rows | Mixed types | `18 ms` | `9 ms` | `4 ms` | **`31 ms`** |
| `50` cols x `1,000` rows | Mixed types | `33 ms` | `28 ms` | `5 ms` | **`66 ms`** |
| `100` cols x `1,000` rows | Mixed types | `122 ms` | `92 ms` | `7 ms` | **`221 ms`** |
| `> maxRows` (`500k` cap guard) | Over limit | Rejected cleanly | — | — | Tested cleanly |

### Live Lighthouse Median Audit (`3` Mobile + `3` Desktop Runs on `https://vectalis.vercel.app/`, `b3077af`)

| Profile | Perf (Runs -> **Median**) | Accessibility | Best Practices | SEO | FCP (Median) | LCP (Median) | TBT (Median) | CLS |
|---|---|---|---|---|---|---|---|---|
| **Mobile** *(CPU throttled emulation)* | `88, 86, 90` -> **`88`** *(baseline was 95)* | **`100`** *(up from 95)* | **`100`** | **`100`** | `1.8 s` | `1.8 s` | `420 ms` | `0.007` |
| **Desktop** | `100, 100, 100` -> **`100`** | **`100`** *(up from 95)* | **`100`** | **`100`** | `0.6 s` | `0.6 s` | `20 ms` | `0.01` |

*(Note: Mobile Perf TBT variance `360–500 ms` reflects upgraded Zod 4 / ECharts 6.1 initial bundle weight under Lighthouse throttled mobile CPU emulation on `/`.)*

---

## 5. Production Deployment, Infrastructure & Free-Tier Summary

- **Production URL:** `https://vectalis.vercel.app/` (Vercel Deployment `5KjbYzBzatwkPGZXLnq4uAwSKyqV` — **Ready**, commit `b3077af`).
- **Preview URL Tested During PR:** `https://vectalis-git-audit-live-production-audit-neev-lila.vercel.app` (Vercel Deployment `238N7G5v1Jn3i2zTwHdhM3j53Fm4` — Ready; edge protected by Vercel SSO preview protection).
- **Live Verification on `b3077af`:**
  - `GET /`: `200` (`canonical=https://vectalis.vercel.app/`, `og:title`, `twitter:card`, `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, assets `index-DZvzm1VE.js` + `index-CH-gfoeQ.css`)
  - `GET /robots.txt`: `200 text/plain; charset=utf-8` (`Disallow: /workspace`, etc.)
  - `GET /sitemap.xml`: `200 application/xml`
  - `GET /assets/analytics.worker-uZfL4Vln.js`: `200`, `public, max-age=31536000, immutable`
  - `HEAD /assets/duckdb-eh-CfdE9-rk.wasm`: `200 application/wasm`, `public, max-age=31536000, immutable`
  - `GET /api/health` (`200`, `506 ms`, `Cache-Control: no-store`, `version: "2.0.0"`), `/api/v1/system/capabilities` (`200`, `720 ms`), Playwright runtime zero `onrender.com`/`workers.dev`/`localhost:8000` calls, zero `consoleErrors`.
- **Active Infrastructure (₹0/month Free-Tier):** Vercel Hobby (`frontend/dist` + `api/**/*.ts`), Browser DuckDB-WASM Web Worker, Supabase Free (Auth, PostgreSQL w/ RLS, Storage `nexus-datasets` & `nexus-reports`), Gemini 2.5 Flash + NVIDIA NIM fallback + Deterministic fallback, GitHub Actions Free (`ubuntu-24.04`).
- **Removed / Rollback Infrastructure:** Removed `wrangler.jsonc`, `workers/proxy.ts`, `workers/keepalive/` (`26c56b0`). Legacy `backend/` & `render.yaml` remain preserved solely for emergency Render rollback. **Manual Cleanup Action Still Pending:** Disconnect the external `Workers Builds: vectalis` GitHub App inside Cloudflare Dashboard (`Workers & Pages -> vectalis -> Settings -> Builds & Deployments -> Disconnect Git`) using account credentials — do not delete unrelated Cloudflare projects.
- **Rollback Procedure:** Click **Instant Rollback** in Vercel Dashboard to deployment `7de20a6`, or run `git revert b3077af` on `main`.

---

## 6. Recalculated Weighted Score Breakdown

| Category | Weight | Score (`/10`) | Rationale |
|---|---:|---:|---|
| Architecture & Infrastructure | 15% | **9.5** | Unified Vercel + Worker/WASM verified live; CI passing; external Cloudflare App disconnect pending user UI click |
| Functional Completeness | 15% | **8.75** | Full recovery flow + standalone dataset mapping fixed & unit-tested; live logged-in Supabase UI blocked by `mailer_autoconfirm: false` |
| Analytical & Numerical Accuracy | 20% | **9.5** | Exact synthetic parity + DuckDB Parquet SQL round-trip verified |
| Performance & Scalability | 15% | **9.0** | Desktop Perf `100`, Mobile Perf `88` median, 100k rows `2.88 s`, 100 cols `221 ms` |
| Responsive Design & UI/UX | 10% | **9.5** | `UI-01`, `UI-02`, `UI-03` fixed & visually verified across 12 viewports + 5 zoom levels + dark/light themes |
| Security & Data Isolation | 15% | **9.25** | Zero high/critical vulns (`zod@^4.6.7`, `echarts@^6.1.0`), live anon RLS blocked across 8 tables; 2-user CRUD blocked by email confirm |
| Accessibility, SEO & Docs | 10% | **9.75** | Mobile & Desktop Lighthouse Accessibility `100`, Best Practices `100`, SEO `100`; `robots.txt`/`sitemap.xml`/repo metadata/docs complete |
| **Total Weighted Score** | **100%** | **93.00 / 100** | Verified `v2.0.0` production release (`b3077af`) |
