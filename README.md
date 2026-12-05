<div align="center">

# VECTALIS

### **Turn data into direction.**

*An AI-powered Business Intelligence & Analytics platform built with deterministic DuckDB computation, interactive Apache ECharts visualizations, multi-model AI routing, Supabase Row Level Security, and a zero-monthly-cost Cloudflare + CPython deployment architecture.*

<p>
  <img src="https://img.shields.io/badge/React-19-3B82F6?style=for-the-badge&logo=react&logoColor=white" alt="React 19" />
  <img src="https://img.shields.io/badge/TypeScript-5-3B82F6?style=for-the-badge&logo=typescript&logoColor=white" alt="TypeScript" />
  <img src="https://img.shields.io/badge/FastAPI-Python%203.12-22D3EE?style=for-the-badge&logo=fastapi&logoColor=081426" alt="FastAPI" />
  <img src="https://img.shields.io/badge/DuckDB-Analytical%20Engine-F59E0B?style=for-the-badge&logo=duckdb&logoColor=081426" alt="DuckDB" />
  <img src="https://img.shields.io/badge/Supabase-Postgres%20%2B%20RLS-10B981?style=for-the-badge&logo=supabase&logoColor=white" alt="Supabase" />
  <img src="https://img.shields.io/badge/Cloudflare-Workers%20Static%20Assets-F97316?style=for-the-badge&logo=cloudflare&logoColor=white" alt="Cloudflare Workers" />
</p>

[Architecture](#architecture) • [Core Capabilities](#core-capabilities) • [AI Model Routing](#ai-orchestration--analytical-integrity) • [Quick Start](#quick-start-local-development) • [Testing](#automated-verification) • [Zero-Cost Deployment](#zero-cost-cloud-deployment)

</div>

---

## Overview

**VECTALIS** turns raw CSV, Excel (`.xlsx`), and JSON datasets into interactive executive dashboards, statistical insights, and export-ready reports in seconds.

Unlike fragile LLM-only analytics wrappers that hallucinate numbers, **VECTALIS strictly separates intelligence planning from mathematical execution**: AI models plan dashboard schemas and answer grounded questions, while **every KPI calculation, group aggregation, correlation, outlier check, scatter sampling, and histogram bin** is computed deterministically by **DuckDB** and **Pandas** on the backend.

---

## Core Capabilities

| Domain | Capabilities |
| :--- | :--- |
| **Data Ingestion & Profiling** | Upload CSV, `.xlsx`, or JSON datasets; strict schema & magic-byte validation; automatic type inference, missingness analysis, duplicate detection, and health scoring via Pandas + Parquet encoding via DuckDB. |
| **Interactive Data Cleaning** | Inspect paginated dataset previews, trim whitespace, fill/drop nulls, deduplicate rows, and track immutable cleaning history events. |
| **Dashboard Studio** | Natural-language dashboard generation, KPI cards, live dimension/date filters, version history, duplication, and 8 interactive Apache ECharts visualization types (`bar`, `line`, `area`, `pie`, `donut`, `scatter`, `histogram`, `table`). |
| **Instant Optimistic Editing** | Zero-latency UI chart transitions (`bar` ↔ `pie` ↔ `donut` ↔ `line` ↔ `area` ↔ `table`) backed by out-of-order-safe background persistence. |
| **Grounded AI Analyst** | Ask natural-language questions against active dashboard data, trigger conversational chart modifications, benchmark reasoning models, or parse visual charts & documents. |
| **Enterprise Report Exports** | Export styled multi-section **PDF** (ReportLab), formatted **Excel `.xlsx`** (OpenPyXL), and clean **CSV** reports with optional AI executive summaries. |
| **Authentication & Security** | Supabase Auth + Google OAuth 2.0, JWT signature verification, per-user dataset deletion permissions in Settings, and strict PostgreSQL Row Level Security (`auth.uid() = user_id`) across every table & private storage bucket. |
| **Zero-Redis Reliability** | Concurrency-safe atomic **PostgreSQL / SQLite rate limiting**, bounded in-memory LRU+TTL metadata & Parquet caches, and lease-based durable background jobs with automatic stale-lease recovery. |

---

## Architecture

```mermaid
flowchart LR
    U["Browser Client<br/>React 19 + Vite + ECharts"] -->|Static Assets| CF["Cloudflare Workers Static Assets<br/>workers/proxy.ts"]
    CF -->|"/api/* & /health"| API["FastAPI Analytical Engine<br/>Python 3.12 + DuckDB + Pandas"]
    API -->|"Auth, RLS, Atomic Rate Limits,<br/>Durable Job Leases & Storage"| SB["Supabase<br/>PostgreSQL + Auth + Storage"]
    API -->|"Structured Planning & Q&A"| GEM["Google Gemini"]
    API -->|"Fallback, Rerank, Vision, Parse"| NV["NVIDIA NIM Models"]
```

### Design Tokens

VECTALIS ships with cohesive dark and light themes anchored on its official palette:

| Token | Hex | Role |
| :--- | :--- | :--- |
| Midnight Navy | `#081426` | Primary dark canvas background |
| Deep Surface | `#101F35` | Elevated dark cards & navigation surfaces |
| Electric Blue | `#3B82F6` | Primary actions & active interactive states |
| Intelligence Cyan | `#22D3EE` | Data intelligence highlights & secondary accents |
| Signal Violet | `#8B5CF6` | AI orchestration indicators & trend accents |
| Cloud White | `#F4F7FC` | Light canvas & high-contrast typography |

---

## AI Orchestration & Analytical Integrity

VECTALIS routes tasks selectively across **Google Gemini** and modular **NVIDIA NIM** endpoints via [`backend/app/ai/`](backend/app/ai/), with automatic fallback to deterministic heuristic planning whenever external API keys are absent or rate-limited:

| Provider / Model | Identifier | Assigned Responsibility |
| :--- | :--- | :--- |
| **Google Gemini** | `gemini-2.5-flash` *(configurable)* | Primary structured dashboard planning & conversational analytics |
| **Nemotron 3.5 Bolt** | `nvidia/nemotron-3.5-bolt-e4b` | Low-latency conversational fallback & instruction interpretation |
| **Nemotron 3.5 Lightning** | `nvidia/nemotron-3.5-lightning-30b-a3b` | Multi-step analytics reasoning & model benchmarking |
| **Nemotron 3.5 Super VL** | `nvidia/nemotron-3.5-super-vl-120b-a12b` | Optional chart screenshot & visual report interpretation |
| **Nemotron 3.5 Parse** | `nvidia/nemotron-3.5-parse` | Optional structured table extraction from PDF/image documents |
| **Nemotron Embed & Rerank** | `nvidia/nemotron-3.5-rerank-1b` | Semantic retrieval & column/insight ranking |

> **Analytical Integrity Guarantee:** Large Language Models never fabricate KPIs or chart numbers. Every metric, correlation, outlier, and time-period comparison is computed strictly by [`backend/app/engines/analytics_engine.py`](backend/app/engines/analytics_engine.py) and [`backend/app/engines/ingestion_engine.py`](backend/app/engines/ingestion_engine.py).

---

## Repository Structure

```text
.
├── backend/
│   ├── app/
│   │   ├── ai/                  # Task-based AI orchestrator, provider registry & telemetry
│   │   ├── api/                 # FastAPI routers (auth, datasets, dashboards, ai, reports, jobs, system)
│   │   ├── core/                # Config, JWT security & sanitization
│   │   ├── engines/             # DuckDB analytics engine & Pandas ingestion/cleaning engine
│   │   ├── schemas/             # Strict Pydantic v2 contracts
│   │   ├── services/            # Supabase/SQLite repo, InfraService (cache & atomic rate limits), JobCoordinator
│   │   ├── main.py              # FastAPI app, lifespan & rate-limit security middleware
│   │   └── worker.py            # Standalone Zero-Redis durable job lease reclaimer
│   ├── tests/                   # 23 pytest suites (engines, OAuth, orchestrator, rate limits, jobs, E2E)
│   ├── pytest.ini
│   └── requirements.txt
├── frontend/
│   ├── public/                  # Static hosting _headers and SPA _redirects
│   ├── src/
│   │   ├── components/          # ECharts canvas, Dashboard widgets, UI primitives, Loading indicators
│   │   ├── context/             # Auth & Theme context
│   │   ├── hooks/               # Async job polling hooks
│   │   ├── pages/               # Landing, Auth, OAuth Callback, Workspace, Upload, Studio, Reports, Settings
│   │   ├── services/            # Typed API client
│   │   └── __tests__/           # Vitest + React Testing Library integration tests
│   ├── package.json
│   └── vercel.json
├── supabase/
│   └── migrations/              # Sequential SQL migrations 001 through 006 (RLS, Storage, Jobs, Rate Limits)
├── workers/
│   └── proxy.ts                 # Cloudflare Worker serving static assets & proxying /api/* + /health
├── docs/                        # Product spec, Architecture, API, Security & Testing docs
├── render.yaml                  # Free-tier CPython backend blueprint
└── wrangler.jsonc               # Cloudflare Workers + Static Assets unified config
```

---

## Quick Start (Local Development)

### Prerequisites
- **Python 3.12+**
- **Node.js 20+** and **npm**

### 1. Environment Setup
Copy the template environment files *(never commit real `.env` files)*:

```powershell
Copy-Item backend\.env.example backend\.env
Copy-Item frontend\.env.example frontend\.env
```

- **Local Standalone Mode:** Leave `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, and `GEMINI_API_KEY` empty to run immediately using local SQLite (`nexus_bi.db` / `rate_limits.db`), local storage, and deterministic AI fallback.
- **Full Cloud Mode:** Populate Supabase credentials, Google OAuth keys, Gemini API key, and optional NVIDIA NIM keys in `backend/.env` and `frontend/.env`.

### 2. Start Backend API

```powershell
cd backend
python -m venv .venv
.\.venv\Scripts\Activate.ps1
pip install -r requirements.txt
uvicorn app.main:app --reload --port 8000
```

Verify health: `GET http://127.0.0.1:8000/health`

*(Optional durable lease monitor for background jobs)*:

```powershell
python -m app.worker
```

### 3. Start Frontend UI

```powershell
cd frontend
npm install
npm run dev
```

Open **`http://127.0.0.1:5173`** (or `http://localhost:5173`) in your browser.

---

## Automated Verification

### Backend Tests (`pytest`)
```powershell
backend\.venv\Scripts\python.exe -m pytest -c backend\pytest.ini -v
```
Covers CSV/JSON/XLSX parsing, data cleaning, DuckDB metrics/scatter/histograms, AI orchestration & fallback, Google OAuth, bounded TTL caching, concurrency-safe atomic rate limiting, and durable job lease claiming/recovery (**23 tests**).

### Frontend Build & Tests (`tsc` + `vite` + `vitest`)
```powershell
npm --prefix frontend run build
npm --prefix frontend test
```
Covers TypeScript compilation, Vite bundle splitting, Landing/Auth/Workspace/Studio/Settings flows, Google OAuth `<StrictMode>` callback handling, optimistic instant chart switching, and dataset permissions (**9 tests**).

---

## Zero-Cost Cloud Deployment

VECTALIS is architected to eliminate paid Redis/broker bills and run within free-tier infrastructure limits:

1. **Database, Auth & Storage — Supabase (`$0/mo` Free Tier):**
   Apply migrations [`001`](supabase/migrations/001_initial_schema.sql) through [`006`](supabase/migrations/006_pg_rate_limit_and_job_leases.sql) in [`supabase/migrations/`](supabase/migrations/) to enable user-isolated tables, RLS policies, private storage buckets, concurrency-safe `check_and_increment_rate_limit` RPC, and atomic `claim_job` / `reclaim_expired_jobs` RPCs.
2. **Backend Analytical Engine — CPython Container (`$0/mo` Render Free Tier):**
   Deploy [`backend/`](backend/) via [`render.yaml`](render.yaml). *(FastAPI + DuckDB + Pandas + ReportLab exceed Cloudflare Workers Free's 10 ms CPU / 128 MB isolate limits, so keeping the analytical compute engine in a CPython container avoids WebAssembly bottlenecks.)*
3. **Frontend & Edge Proxy — Cloudflare Workers Static Assets (`$0/mo` Free Tier):**
   Set `"BACKEND_API_URL"` in [`wrangler.jsonc`](wrangler.jsonc) to your FastAPI URL. In Cloudflare Workers Builds (or locally), configure:
   - **Build command:** `npm --prefix frontend ci && npm --prefix frontend run build`
   - **Deploy command:** `npx wrangler deploy`
   *(The custom `build.command` and `run_worker_first` rules in `wrangler.jsonc` automatically build `frontend/dist` and route `/api/*` + `/health` to [`workers/proxy.ts`](workers/proxy.ts).)*

---

## Documentation

- [Product Specification](docs/PRODUCT_SPECIFICATION.md)
- [Architecture Overview](docs/ARCHITECTURE.md)
- [API Documentation](docs/API_DOCUMENTATION.md)
- [Security Architecture](docs/SECURITY.md)
- [Development Roadmap](docs/DEVELOPMENT_ROADMAP.md)
- [Testing Strategy](docs/TESTING.md)
