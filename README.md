<div align="center">

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="frontend/public/brand/vectalis-logo-dark.svg">
  <source media="(prefers-color-scheme: light)" srcset="frontend/public/brand/vectalis-logo-light.svg">
  <img alt="VECTALIS" src="frontend/public/brand/vectalis-logo-dark.svg" width="260" />
</picture>

### **Turn data into direction.**

*Frontend-first AI Business Intelligence powered by in-browser **DuckDB-WASM**, **Apache ECharts**, **Vercel Serverless TypeScript**, **Gemini & NVIDIA NIM**, and **Supabase**.*

<p>
  <a href="https://vectalis.vercel.app/"><img src="https://img.shields.io/badge/Live_App-vectalis.vercel.app-2563eb?style=for-the-badge&logo=vercel&logoColor=white" alt="Live Production App" /></a>
  <a href="https://github.com/neevlila/Vectalis/releases/tag/v2.0.0"><img src="https://img.shields.io/badge/Release-v2.0.0-0891b2?style=for-the-badge&logo=github&logoColor=white" alt="Release v2.0.0" /></a>
  <a href="https://github.com/neevlila/Vectalis/actions/workflows/ci.yml"><img src="https://github.com/neevlila/Vectalis/actions/workflows/ci.yml/badge.svg?style=for-the-badge" alt="CI Status" /></a>
</p>

<p>
  <img src="https://img.shields.io/badge/React-19-081426?style=flat-square&logo=react&logoColor=22d3ee" alt="React 19" />
  <img src="https://img.shields.io/badge/TypeScript-5.7-081426?style=flat-square&logo=typescript&logoColor=3b82f6" alt="TypeScript" />
  <img src="https://img.shields.io/badge/DuckDB--WASM-In--Browser_SQL-081426?style=flat-square&logo=duckdb&logoColor=fff000" alt="DuckDB-WASM" />
  <img src="https://img.shields.io/badge/ECharts-6.1-081426?style=flat-square&logo=apacheecharts&logoColor=22d3ee" alt="Apache ECharts 6.1" />
  <img src="https://img.shields.io/badge/Supabase-Auth_&_RLS-081426?style=flat-square&logo=supabase&logoColor=10b981" alt="Supabase" />
  <img src="https://img.shields.io/badge/Tailwind_CSS-v4-081426?style=flat-square&logo=tailwindcss&logoColor=22d3ee" alt="Tailwind CSS" />
</p>

[Launch Live App](https://vectalis.vercel.app/) &nbsp;•&nbsp; [v2.0.0 Release Notes](https://github.com/neevlila/Vectalis/releases/tag/v2.0.0) &nbsp;•&nbsp; [Architecture](docs/ARCHITECTURE.md) &nbsp;•&nbsp; [Security](docs/SECURITY.md) &nbsp;•&nbsp; [Final Release Report](VECTALIS_FINAL_RELEASE_REPORT.md)

</div>

---

## Why VECTALIS?

Traditional BI tools either force manual chart configuration or let LLMs guess calculations directly from text snippets. **VECTALIS separates reasoning from math:**

> **AI Plans, Browser Computes.**  
> Serverless AI endpoints inspect dataset schemas and natural-language prompts to emit **Zod-validated dashboard JSON specifications** (`POST /api/v1/ai/dashboard` & `POST /api/v1/ai/ask`). Every KPI, MoM delta, aggregation, correlation, histogram bin, and scatter point is executed deterministically inside an isolated **DuckDB-WASM Web Worker**—with **zero fabricated numbers** and **zero sleeping backend servers**.

---

## Core Capabilities

<table>
  <tr>
    <td width="50%" valign="top">
      <h3>⚡ Browser-Native Analytics Engine</h3>
      <ul>
        <li><strong>Off-Thread Web Worker:</strong> Parses <code>CSV</code> (PapaParse), <code>XLSX</code> (ExcelJS), and <code>JSON</code> up to <code>10 MB</code> / <code>100,000 rows</code> without blocking UI interactions.</li>
        <li><strong>Binary Signature Guard:</strong> Verifies ZIP (<code>PK</code>) magic bytes on Excel files and <code>PAR1</code> signatures on Parquet working tables.</li>
        <li><strong>DuckDB-WASM + Parquet:</strong> Runs real SQL aggregations (<code>SUM</code>, <code>AVG</code>, <code>MEDIAN</code>, <code>MIN</code>, <code>MAX</code>, <code>COUNT_DISTINCT</code>), <code>strftime(DATE_TRUNC(...))</code> time-series bucketing, and statistical profiling in WebAssembly.</li>
      </ul>
    </td>
    <td width="50%" valign="top">
      <h3>📊 Interactive Dashboard Studio</h3>
      <ul>
        <li><strong>8 Visualization Types:</strong> Bar, Line, Area, Pie, Donut, Scatter Plot, Histogram (configurable bins), and paginated Data Table via Apache ECharts 6.1.</li>
        <li><strong>Live Slice & Edit Controls:</strong> Cross-filters, date-range filters, inline title editing, width toggles, chart reordering, instant type switching, and version snapshots.</li>
        <li><strong>Responsive Light & Dark Themes:</strong> Verified across <code>320px–2560px</code> viewports and <code>80%–200%</code> zoom with zero horizontal overflow.</li>
      </ul>
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <h3>🤖 Grounded Multi-Model AI</h3>
      <ul>
        <li><strong>Primary & Fallback Routing:</strong> Routes through <strong>Gemini 2.5 Flash</strong> &rarr; <strong>NVIDIA Nemotron 3.5 Bolt</strong> &rarr; deterministic schema-aware planner on quota or provider faults.</li>
        <li><strong>Conversational Dashboard Patches:</strong> Ask analytical Q&amp;A grounded in computed metrics or request chart/KPI modifications in natural language.</li>
        <li><strong>Private Keys Server-Side Only:</strong> All provider credentials execute exclusively inside Vercel TypeScript Functions (<code>api/**</code>).</li>
      </ul>
    </td>
    <td width="50%" valign="top">
      <h3>🔐 Supabase Auth, Isolation & Exports</h3>
      <ul>
        <li><strong>Full Auth Lifecycle:</strong> Email/password auth, Google OAuth (signed JWT state with open-redirect clamping), and full password recovery flow.</li>
        <li><strong>Row-Level Security (RLS):</strong> Strict per-user PostgreSQL policies &amp; private buckets (<code>nexus-datasets</code>, <code>nexus-reports</code>), plus standalone IndexedDB offline mode.</li>
        <li><strong>Client-Side Exports:</strong> Instant browser-generated <strong>PDF</strong> reports (jsPDF), multi-sheet <strong>XLSX</strong> workbooks (ExcelJS), and UTF-8 <strong>CSV</strong> exports.</li>
      </ul>
    </td>
  </tr>
</table>

---

## System Architecture

```mermaid
flowchart LR
    U["Browser SPA<br/>React 19 · Tailwind v4 · ECharts 6.1"] --> W["Analytics Web Worker<br/>DuckDB-WASM · PapaParse · ExcelJS"]
    W -->|"Parquet & SQL Aggregations"| U
    U -->|"RLS Direct Client"| SB["Supabase<br/>Auth · PostgreSQL (RLS) · Storage"]
    U -->|"Bearer JWT + JSON"| API["Vercel Serverless Functions<br/>TypeScript · Zod v4 · jose"]
    API -->|"Primary"| GM["Google Gemini 2.5 Flash"]
    API -->|"Fallback"| NV["NVIDIA NIM (Nemotron 3.5)"]
    API -->|"Zero-Dependency Backup"| DET["Deterministic Planner"]
```

---

## Verified Performance & Benchmarks

### Production Lighthouse Medians ([`https://vectalis.vercel.app/`](https://vectalis.vercel.app/))

| Profile | Performance | Accessibility | Best Practices | SEO | FCP | LCP | TBT | CLS |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| **Desktop** *(3-run median)* | **100** | **100** | **100** | **100** | `0.6 s` | `0.6 s` | `20 ms` | `0.01` |
| **Mobile** *(3-run median)* | **88** | **100** | **100** | **100** | `1.8 s` | `1.8 s` | `420 ms` | `0.007` |

### Browser Analytics Engine Benchmarks (`scale.benchmark.test.ts`)

| Workload | Parse | Profile | Dashboard Compute | Total Time |
|---|---:|---:|---:|---:|
| `100` rows (`4 KB`, 7 cols) | `4 ms` | `2 ms` | `11 ms` | **`17 ms`** |
| `1,000` rows (`41 KB`, 7 cols) | `23 ms` | `14 ms` | `32 ms` | **`69 ms`** |
| `10,000` rows (`405 KB`, 7 cols) | `159 ms` | `208 ms` | `273 ms` | **`640 ms`** |
| `50,000` rows (`2,025 KB`, 7 cols) | `580 ms` | `777 ms` | `687 ms` | **`2,044 ms`** |
| `100,000` rows (`4,050 KB`, 7 cols) | `905 ms` | `737 ms` | `1,263 ms` | **`2,905 ms`** |
| `100` cols &times; `1,000` rows | `76 ms` | `77 ms` | `10 ms` | **`162 ms`** |

---

## Repository Structure

```text
Vectalis/
├── .github/workflows/ci.yml           # Typecheck, build, API & Vitest, audit gate, Playwright smoke
├── api/                               # Vercel TypeScript Serverless Functions (/api/*)
│   ├── _lib/                          # Auth JWT/rate-limit, config, HTTP helpers, AI orchestrator
│   ├── __tests__/serverless.test.ts   # Serverless handler & OAuth security test suite
│   ├── health.ts                      # GET /api/health
│   └── v1/                            # ai/*, auth/google/*, auth/oauth/supabase, system/capabilities
├── frontend/                          # React 19 + Vite 6 + Tailwind v4 SPA
│   ├── public/                        # Brand SVGs/icons, robots.txt, sitemap.xml
│   └── src/
│       ├── components/                # UI primitives, Select, KpiCard, ChartWidget, EChartCanvas, AIAnalystPanel
│       ├── engines/                   # ingestionEngine, analyticsEngine, duckdbEngine, reportExporter, tableTypes
│       ├── pages/                     # Landing, Auth, AuthCallback, Workspace, Upload, DashboardStudio, Reports, Settings
│       ├── services/                  # apiClient, dataStore (Supabase + IndexedDB fallback), localBlobCache
│       ├── workers/                   # analytics.worker.ts + typed worker client
│       └── __tests__/                 # App UI/auth, parity, exporter, and 100k-row/100-col benchmarks
├── supabase/migrations/               # Schema, triggers, storage buckets, RLS policies (001–006)
├── docs/                              # Architecture, API, Security, Testing, Spec, Roadmap
├── package.json & vercel.json         # Unified build, deployment headers, WASM & SPA rewrite rules
└── CHANGELOG.md                       # Versioned engineering history
```

---

## Quick Start

### 1. Install & Run Locally

```bash
# Install root serverless + frontend workspace dependencies
npm install && npm --prefix frontend install

# Start local Vite development server (http://localhost:5173)
# Works standalone via browser IndexedDB if Supabase env vars are unset
npm run dev:frontend
```

### 2. Verify Typechecking, Tests & Production Build

```bash
# Typecheck root API TypeScript + build frontend production bundle
npm run typecheck

# Run Vercel serverless API & OAuth security tests (5 tests)
npm run test:api

# Run frontend UI, parity, exporter & scale benchmark suites (33 tests)
npm --prefix frontend test -- --run
```

---

## Configuration Reference

<details>
<summary><strong>Environment Variables (<code>.env.example</code> &amp; <code>frontend/.env.example</code>)</strong></summary>

#### Public Browser Variables (`VITE_*`)
| Variable | Purpose |
|---|---|
| `VITE_SUPABASE_URL` | Supabase project URL |
| `VITE_SUPABASE_ANON_KEY` | Public anon key (protected by PostgreSQL RLS) |
| `VITE_API_BASE_URL` | Leave blank for same-origin `/api/*` on Vercel |

#### Serverless Function Variables (`api/**` — Server-Side Only)
| Variable | Purpose |
|---|---|
| `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, `SUPABASE_JWT_SECRET` | Supabase auth verification & Postgres rate limiting |
| `GEMINI_API_KEY`, `GEMINI_MODEL` | Primary AI planner (`gemini-2.5-flash`) |
| `AI_PRIMARY_PROVIDER`, `AI_FALLBACK_PROVIDER`, `AI_FALLBACK_ENABLED` | AI routing (`gemini` &rarr; `nvidia_bolt` &rarr; deterministic) |
| `NVIDIA_API_KEY`, `NVIDIA_BOLT_ENABLED`, `NVIDIA_LIGHTNING_ENABLED`, `NVIDIA_EMBED_ENABLED`, `NVIDIA_RERANK_ENABLED` | NVIDIA NIM fallback & retrieval adapters |
| `GOOGLE_OAUTH_CLIENT_ID`, `GOOGLE_OAUTH_CLIENT_SECRET`, `GOOGLE_OAUTH_REDIRECT_URI` | Google OAuth 2.0 callback credentials |
| `FRONTEND_APP_URL`, `ALLOWED_ORIGINS`, `MAX_UPLOAD_SIZE_MB`, `MAX_DATASET_ROWS` | CORS allowlist & upload caps (`10 MB` / `100,000` rows) |

</details>

<details>
<summary><strong>Serverless API Surface (<code>/api/*</code>)</strong></summary>

| Endpoint | Auth | Description |
|---|---|---|
| `GET /api/health` | Optional secret | Liveness probe (`status`, `health`, `version: "2.0.0"`) |
| `GET /api/v1/system/capabilities` | Public | Safe provider flags, limits, and active storage mode |
| `GET /api/v1/auth/google/login` | Public | Signed HS256 OAuth state with `ALLOWED_ORIGINS` clamping |
| `GET /api/v1/auth/google/callback` | Signed state | Completes Google OAuth exchange |
| `POST /api/v1/auth/oauth/supabase` | Supabase JWT | Normalizes Supabase OAuth session profile |
| `POST /api/v1/ai/dashboard` | Bearer JWT | Plans Zod-validated `DashboardSpec` JSON |
| `POST /api/v1/ai/ask` | Bearer JWT | Grounded Q&amp;A + conversational dashboard patch edits |
| `POST /api/v1/ai/analyze-image` | Bearer JWT | Chart/image interpretation (when Super-VL is enabled) |
| `POST /api/v1/ai/parse-document` | Bearer JWT | Document table extraction (when NVIDIA Parse is enabled) |
| `POST /api/v1/ai/benchmark` | Bearer JWT | Provider reasoning benchmark check |
| `GET \| POST /api/v1/ai/telemetry` | Bearer JWT | Client AI routing telemetry |

</details>

---

## Deployment & Known Limitations

- **Single-Project Vercel Deployment:** Root [`vercel.json`](vercel.json) builds `frontend/dist` and deploys `api/**/*.ts` under one Vercel Hobby project with strict security headers (`X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Referrer-Policy`, `Permissions-Policy`), immutable `1y` cache headers on `/assets/*` and `.wasm`, and clean SPA exclusions for `/api/*`, `/robots.txt`, and `/sitemap.xml`.
- **Automated Quality Gate:** Every PR and push to `main` runs [`.github/workflows/ci.yml`](.github/workflows/ci.yml) (`ubuntu-24.04`, Node 22, `npm ci`, `npm audit --omit=dev --audit-level=high`, typecheck/build, 5 API tests, 33 Vitest tests, and Playwright Chromium smoke checks).
- **Known Limitations:** Seven non-reachable transitive `moderate` advisories exist inside `exceljs@4.4.0` CLI/filesystem packages (`glob`, `archiver`, `rimraf`, `uuid`) which are not executed in VECTALIS's browser in-memory `Workbook().xlsx.writeBuffer()` exports; CI enforces `0` high/critical production advisories. Free-tier dataset uploads are capped at `10 MB` and `100,000` rows per file.

---

## Documentation Index

| Document | Description |
|---|---|
| [System Architecture](docs/ARCHITECTURE.md) | Browser Web Worker, DuckDB-WASM, Vercel Functions, and Supabase flow |
| [API Documentation](docs/API_DOCUMENTATION.md) | Endpoint contracts, auth requirements, and schemas |
| [Security Controls](docs/SECURITY.md) | RLS policies, secret isolation, upload validation, and supply chain notes |
| [Testing Guide](docs/TESTING.md) | API integration, parity, exporter, UI regression, and scale benchmark suites |
| [Product Specification](docs/PRODUCT_SPECIFICATION.md) | Core user workflows and feature scope |
| [Development Roadmap](docs/DEVELOPMENT_ROADMAP.md) | Migration and stabilization phase history |
| [Changelog](CHANGELOG.md) | Versioned release notes (`v2.0.0` & cleanup) |
| [Live Production Audit Report](VECTALIS_AUDIT_REPORT.md) | Initial production audit (`AUD-01`–`AUD-07`) |
| [Final Release Report (v2.0.0)](VECTALIS_FINAL_RELEASE_REPORT.md) | UI fixes (`UI-01`–`UI-03`), security remediation, Lighthouse medians & release scorecard |
