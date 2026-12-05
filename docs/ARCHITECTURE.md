# NEXUS BI — Architecture

## 1. System Overview
NEXUS BI follows a decoupled monorepo architecture:

- **Frontend (`frontend/`):** React 19 + TypeScript + Vite + Tailwind CSS + Apache ECharts + TanStack Query + React Router + React Hook Form + Zod. Renders validated dashboard specifications and calculated payloads. Never holds private API keys or executes raw queries.
- **Backend (`backend/`):** FastAPI + Pydantic v2 + Pandas + NumPy + DuckDB + OpenPyXL + ReportLab. Handles authentication verification, file validation & ingestion, deterministic analytics, AI orchestration, and report exports.
- **Persistence & Storage (`supabase/` + local fallback):**
  - Production: Supabase PostgreSQL (JSONB dashboard specs, relational metadata, RLS policies), Supabase Auth (JWT), and Supabase private Storage buckets.
  - Local standalone mode (when Supabase env vars are unset): Local SQLite (`backend/data/nexus_bi.db`) + HS256 JWT auth + private local disk storage (`backend/data/storage/`) with strict user-ownership isolation.

## 2. Core Pipeline: AI Dashboard Generation
```
User Prompt + Dataset Metadata (untrusted data isolated)
  -> GeminiService (structured JSON plan via Pydantic schema)
  -> Spec Validator (checks column existence, types, allowed aggregations)
  -> AnalyticsEngine (DuckDB / Pandas deterministic execution)
  -> Trusted Chart & KPI Payloads
  -> Frontend ECharts Renderer
```

## 3. Optional Reranking Layer
`backend/app/services/nvidia_rerank_service.py` provides an independent, optional adapter for `nvidia/nemotron-3.5-rerank-1b`. When `NVIDIA_RERANK_ENABLED=true` and `NVIDIA_API_KEY` is supplied, it reranks candidate analytical insights or context passages. When disabled or unavailable, the platform degrades gracefully.
