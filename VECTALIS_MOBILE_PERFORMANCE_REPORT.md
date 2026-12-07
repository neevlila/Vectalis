# VECTALIS — Mobile Performance Optimization & Core Web Vitals Report

**Date**: 2026-12-08  
**Production URL**: https://vectalis.vercel.app/  
**Repository**: https://github.com/neevlila/Vectalis  
**GitHub Pull Request**: https://github.com/neevlila/Vectalis/pull/4  
**Optimization Branch**: `perf/mobile-core-web-vitals` (`6b3fd6b`)  
**Merge Commit Hash**: `e47c16bec343b5612680f218f8b1c872f941c68e`  
**Vercel Production Deployment Status**: Deployed & Verified (`Ready` on `https://vectalis.vercel.app/`)

---

## 1. Measurement Methodology & Environment

All before-and-after measurements were captured against the live production URL (`https://vectalis.vercel.app/`) under identical synthetic emulation and throttling conditions (5 runs per form factor, reporting medians):

- **Lighthouse CLI**: `13.6.0`
- **Browser**: `HeadlessChrome/158.0.0.0` (`158.0.8127.108`)
- **Mobile Configuration**: `formFactor: mobile`, `throttlingMethod: simulate`, `rttMs: 150`, `throughputKbps: 1638.4`, `cpuSlowdownMultiplier: 4` (Moto G Power simulation)
- **Desktop Configuration**: `formFactor: desktop`, `throttlingMethod: simulate`, `rttMs: 40`, `throughputKbps: 10240`, `cpuSlowdownMultiplier: 1`

> **Note on Synthetic vs. Real-User Data**: These numbers reflect synthetic Lighthouse runs under simulated throttling rather than field CrUX / real-user telemetry, which depends on actual visitor devices, browser caches, and network conditions.

---

## 2. Original Performance Baseline (`https://vectalis.vercel.app/`)

### Mobile Baseline (5 runs: 85, 86, 85, 87, 91)
- **Median Performance Score**: **86 / 100**
- **FCP**: 1,679 ms
- **LCP**: 1,679 ms (`<p class="max-w-xl text-base leading-relaxed ...">` hero description text)
- **Speed Index**: 1,679 ms
- **TBT**: **461 ms**
- **CLS**: 0.0000 (max 0.0083)
- **TTFB (`server-response-time`)**: 16 ms
- **JavaScript Transfer Size**: 248.7 KiB (254,668 B) across `index-*.js` (157.2 KiB), `supabase-*.js` (60.6 KiB), `vendor-*.js` (30.9 KiB)
- **Unused JavaScript**: 136.3 KiB median (up to 169.2 KiB; `supabase-*.js` was 95.8% unused on landing)
- **JavaScript Execution (Bootup)**: 613 ms
- **CSS Transfer Size**: 10.1 KiB (`index-*.css` 8.79 KiB + Google Fonts CSS 1.33 KiB)
- **Font Transfer Size**: 74.0 KiB (`Inter` 47.33 KiB + `Plus Jakarta Sans` 26.66 KiB)
- **Main-Thread Work**: 2,730 ms (Style & Layout: 1,596 ms; Script Evaluation: 602 ms)
- **Long Tasks**: 7 median (7–8 across runs)
- **Network Requests**: 12
- **Longest Critical Path Latency**: 1,305 ms (document -> `index-*.js` -> `/api/v1/system/capabilities`)

### Desktop Baseline (5 runs: 99, 100, 99, 100, 99)
- **Median Performance Score**: **99 / 100**
- **FCP**: 674 ms | **LCP**: 674 ms | **Speed Index**: 809 ms | **TBT**: 23 ms | **CLS**: 0.0102 | **Main-Thread Work**: 686 ms

---

## 3. Identified Root Causes

1. **Render-blocking Google Fonts chain**: `frontend/index.html` loaded an external `fonts.googleapis.com` stylesheet and two `fonts.gstatic.com` WOFF2 files. Chrome traces showed that delayed font delivery triggered two full-page `Layout` recalculations across all 314 layout objects (`71.6 ms` and `23.6 ms` raw, ~370 ms @4x CPU).
2. **Oversized eager entry bundle (504.67 kB raw / 156.17 kB gzip)**:
   - `App.tsx` eagerly imported `AuthPage` (pulling `zod` v4 + `react-hook-form` + `@hookform/resolvers`), `AuthCallbackPage`, `AppShell`, `DashboardSkeleton` (via `@/components/loading` barrel export), and `@tanstack/react-query`.
   - `AuthContext` statically imported `apiClient` -> `dataStore` -> `analyticsEngine` (for `validateDashboardSpec`), `ingestionEngine` (for `DEFAULT_MAX_*` constants, pulling `papaparse`), `analyticsWorkerClient` (which statically imported `analyticsEngine` and `ingestionEngine` for non-worker fallback), and `supabaseClient`.
3. **Eager Supabase SDK loading on public routes**: `@supabase/supabase-js` (`supabase-*.js`, 232 kB raw / 60.6 KiB gzip) loaded unconditionally on `/`, even for unauthenticated visitors.
4. **Blocking `/api/v1/system/capabilities` on landing mount**: `AuthContext` fired `GET /api/v1/system/capabilities` on every mount, adding an unnecessary 1,305 ms longest critical-path chain on `/` where capabilities are unused.
5. **Eager layout of below-the-fold sections**: Offscreen sections (`#how-it-works`, `#features`, `#faq`, `footer`) were laid out synchronously during initial mobile mount.

---

## 4. Changes Implemented

- **Self-Hosted Variable Fonts**:
  - Added variable WOFF2 files for `Inter` (weights 400–700) and `Plus Jakarta Sans` (weights 600–700) under `frontend/public/fonts/` with SIL Open Font License 1.1 attribution in `frontend/public/fonts/OFL.txt`.
  - Declared local `@font-face` rules with `font-display: swap`, `unicode-range` subsetting (`latin` + `latin-ext`), and metric-matched fallback `@font-face` rules (`Inter Fallback`, `Plus Jakarta Sans Fallback`) in `frontend/src/index.css`.
  - Preloaded only the two above-the-fold Latin WOFF2 files in `frontend/index.html` and removed Google Fonts stylesheet and `preconnect` hints.
  - Updated `vercel.json` to serve `/fonts/*.woff2` with `Content-Type: font/woff2`, `Cache-Control: public, max-age=31536000, immutable`, and excluded `fonts/` and `.woff2` from the SPA rewrite rule.
- **Route & Provider Code Splitting**:
  - Converted `AuthPage`, `AuthCallbackPage`, `DashboardSkeleton`, and `ProtectedWorkspaceShell` (hosting `QueryClientProvider` + `AppShell`) to `React.lazy` in `frontend/src/App.tsx`.
  - Created `frontend/src/services/queryClientRef.ts` so tests and logout handlers can clear the active `QueryClient` without bundling `@tanstack/react-query` into `/`.
  - Extracted `validateDashboardSpec` to `frontend/src/engines/specValidator.ts`, upload constants to `frontend/src/engines/constants.ts`, and token helpers to `frontend/src/services/tokenStorage.ts`.
  - Converted `analyticsWorkerClient.ts` non-worker fallback imports of `analyticsEngine` and `ingestionEngine` to dynamic `import()` calls.
  - Updated `manualChunks.vendor` in `frontend/vite.config.ts` to exclude `@tanstack/react-query`.
- **Lazy Supabase & Auth Initialization**:
  - Split `isSupabaseConfigured` into `frontend/src/services/supabaseConfig.ts`.
  - Updated `AuthContext.tsx` to check `getStoredToken()` first and skip importing `apiClient`/`dataStore`/`supabaseClient` when no session token exists on public routes, while preserving immediate session restoration and protected-route gating when a token is present or on `/auth` and protected routes.
  - Updated `apiClient.ts` and `dataStore.ts` to load `dataStore` and `supabaseClient` dynamically on demand while preserving the single cached client instance and strict RLS token headers.
- **Capabilities API Optimization**:
  - Removed `api.getCapabilities()` from `AuthContext` initial mount on `/`.
  - Added `ensureCapabilities()` on `AuthContext`, triggered non-blockingly on `/auth` and authenticated `ProtectedRoute` mounts, with in-flight promise deduplication and a 5-minute TTL in-memory cache in `apiClient.ts`.
- **Below-the-Fold Rendering Optimization**:
  - Added `.below-fold-section` (`content-visibility: auto; contain-intrinsic-size: 1px 420px`) to `#how-it-works`, `#features`, `#faq`, and `footer` in `frontend/src/pages/Landing/LandingPage.tsx`.
- **Automated Performance Regression Protection**:
  - Added font/bundle smoke checks and a 3-run median Lighthouse CI job (`lighthouse`) in `.github/workflows/ci.yml` backed by `.github/lighthouserc.json`.

---

## 5. Files Modified & Added

### Modified
- `.github/workflows/ci.yml`
- `.gitignore`
- `frontend/index.html`
- `frontend/src/App.tsx`
- `frontend/src/context/AuthContext.tsx`
- `frontend/src/engines/analyticsEngine.ts`
- `frontend/src/engines/ingestionEngine.ts`
- `frontend/src/index.css`
- `frontend/src/pages/Auth/AuthPage.tsx`
- `frontend/src/pages/Landing/LandingPage.tsx`
- `frontend/src/services/apiClient.ts`
- `frontend/src/services/dataStore.ts`
- `frontend/src/services/supabaseClient.ts`
- `frontend/src/workers/analyticsWorkerClient.ts`
- `frontend/vite.config.ts`
- `vercel.json`

### Added
- `.github/lighthouserc.json`
- `frontend/public/fonts/OFL.txt`
- `frontend/public/fonts/inter-latin.woff2` (48,256 B)
- `frontend/public/fonts/inter-latin-ext.woff2` (85,068 B)
- `frontend/public/fonts/plus-jakarta-sans-latin.woff2` (27,348 B)
- `frontend/public/fonts/plus-jakarta-sans-latin-ext.woff2` (21,728 B)
- `frontend/src/__tests__/performance.regression.test.tsx`
- `frontend/src/components/layout/ProtectedWorkspaceShell.tsx`
- `frontend/src/engines/constants.ts`
- `frontend/src/engines/specValidator.ts`
- `frontend/src/services/queryClientRef.ts`
- `frontend/src/services/supabaseConfig.ts`
- `frontend/src/services/tokenStorage.ts`

---

## 6. Font & Bundle Analysis

### Font Optimization Results
- **External Google Fonts requests**: Eliminated (0 requests to `fonts.googleapis.com` / `fonts.gstatic.com`).
- **Fonts transferred on `/`**: `inter-latin.woff2` (47.3 KiB) + `plus-jakarta-sans-latin.woff2` (26.9 KiB) = **74.2 KiB** total (`font/woff2`, `Cache-Control: public, max-age=31536000, immutable`). `latin-ext` files are only fetched if Latin-Extended glyphs are rendered.
- **CLS**: **0.0000** across all 5 mobile and all 5 desktop runs.

### JavaScript Bundle Comparison (Production Build)
| Asset / Metric | Before | After | Change |
|---|---:|---:|---:|
| Main entry chunk (`index-*.js`, raw / gzip) | 504.67 kB / 156.17 kB | 267.68 kB / 83.08 kB | **-46.8% gzip** |
| Vendor chunk (`vendor-*.js`, raw / gzip) | 92.02 kB / 29.89 kB | 52.63 kB / 18.57 kB | **-37.9% gzip** |
| Supabase chunk on landing (`supabase-*.js`) | 232.04 kB / 60.57 kB (eager) | **0 B on landing** (lazy chunk) | **-100% on landing** |
| Total JS transferred on `/` (live prod) | 248.7 KiB | 103.0 KiB | **-58.6%** |
| Unused JS on `/` (live prod median) | 136.3 KiB | 42.7 KiB | **-68.7%** |

---

## 7. Before-and-After Lighthouse Results (`https://vectalis.vercel.app/`)

### Mobile Comparison (Median of 5 Runs)
| Metric | Baseline (Before) | Post-Merge (After) | Delta |
|---|---:|---:|---|
| **Performance Score** | **86 / 100** (85–91) | **100 / 100** (99–100) | **+14 pts** |
| **FCP** | 1,679 ms | 871 ms | **-48.1%** |
| **LCP** | 1,679 ms | 871 ms | **-48.1%** |
| **Speed Index** | 1,679 ms | 918 ms | **-45.3%** |
| **TBT** | 461 ms | 65 ms | **-85.9%** |
| **CLS** | 0.0000 | 0.0000 | **0.0000** |
| **Initial JS Transfer** | 248.7 KiB | 103.0 KiB | **-58.6%** |
| **Unused JS** | 136.3 KiB | 42.7 KiB | **-68.7%** |
| **Initial CSS Transfer** | 10.1 KiB | 9.2 KiB | **-8.9%** |
| **Font Transfer** | 74.0 KiB | 74.2 KiB (local, immutable) | Self-hosted |
| **Render-Blocking External CSS** | 1 (856 ms) | 0 | **Eliminated** |
| **Longest Critical Path Latency** | 1,305 ms | 191 ms | **-85.4%** |
| **JS Execution (Bootup)** | 613 ms | 160 ms | **-73.9%** |
| **Main-Thread Work** | 2,730 ms | 606 ms | **-77.8%** |
| **Long Tasks** | 7 | 2 | **-71.4%** |
| **Network Requests** | 12 | 9 | **-25.0%** |

### Desktop Comparison (Median of 5 Runs)
| Metric | Baseline (Before) | Post-Merge (After) | Delta |
|---|---:|---:|---|
| **Performance Score** | **99 / 100** (99–100) | **100 / 100** (all 5 runs 100) | **+1 pt** |
| **FCP** | 674 ms | 230 ms | **-65.9%** |
| **LCP** | 674 ms | 230 ms | **-65.9%** |
| **Speed Index** | 809 ms | 394 ms | **-51.3%** |
| **TBT** | 23 ms | 0 ms | **-100%** |
| **CLS** | 0.0102 | 0.0000 | **-100%** |
| **Main-Thread Work** | 686 ms | 143 ms | **-79.2%** |
| **Long Tasks** | 3 | 0 | **-100%** |

---

## 8. Regression Test & CI Verification

- **TypeScript & Vite Build (`npm run typecheck`)**: Passed (`tsc` + `vite build`).
- **Serverless API Integration Tests (`npm run test:api`)**: 5/5 passed.
- **Frontend Unit, Parity, Exporter, Benchmark & Regression Tests (`npm run test:frontend`)**: 37/37 passed across 5 test files, including 4 new regression tests in `frontend/src/__tests__/performance.regression.test.tsx`.
- **GitHub Actions CI (`.github/workflows/ci.yml`)**:
  - `Typecheck, Build, Tests & Security`: Passed on PR #4 and on `main` (`e47c16b`).
  - `Lighthouse Mobile Performance Budget`: Passed 3-run median assertions on PR #4 and on `main` (`e47c16b`).
- **Live Production Route & Header Checks (`https://vectalis.vercel.app/`)**:
  - `/`, `/auth`, `/workspace`, `/api/health` (`200 ok`), `/api/v1/system/capabilities` (`200`, `storage_mode: supabase`), `/fonts/inter-latin.woff2` (`200`, `font/woff2`, `public, max-age=31536000, immutable`), `/fonts/plus-jakarta-sans-latin.woff2` (`200`, `font/woff2`, `public, max-age=31536000, immutable`).

---

## 9. Remaining Limitations

- **Authenticated Analytical Routes**: Authenticated pages (`/studio`, `/upload`, `/reports`) still load heavy analytical and export libraries (`echarts`, `@duckdb/duckdb-wasm`, `exceljs`, `jspdf`, `@supabase/supabase-js`) on demand when those routes/features are used.
- **Remaining Initial JS**: The initial landing bundle (`103.0 KiB` transferred) includes `react-dom/client`, `react-router-dom`, and `tailwind-merge`, with ~42.7 KiB unused on initial render (error/fallback/auth-token branches).
- **Synthetic vs. Field Telemetry**: Real-user INP and LCP depend on end-user hardware and network variability and should be monitored alongside synthetic Lighthouse CI gates.
