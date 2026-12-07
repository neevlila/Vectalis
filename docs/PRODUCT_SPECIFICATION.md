# VECTALIS — Product Specification

**Product Name:** VECTALIS  
**Tagline:** Turn data into direction.  
**Category:** AI-Powered Business Intelligence & Automated Dashboard Generation Platform

## 1. Product Vision
VECTALIS enables users—from students and analysts to product and finance teams—to upload structured datasets (`CSV`, `XLSX`, `JSON`), inspect data quality automatically, describe analytical goals in natural language, and receive interactive, deterministically computed dashboards powered by Gemini / NVIDIA NIM planning and in-browser DuckDB-WASM execution.

## 2. Core Differentiator
- **AI Plans, Browser Computes:** Serverless AI endpoints (`/api/v1/ai/dashboard`, `/api/v1/ai/ask`) interpret user intent and dataset schemas to produce Zod-validated JSON dashboard specifications. Every KPI, aggregation, trend, correlation, histogram, scatter plot, and table slice executes deterministically inside the browser's DuckDB-WASM Web Worker (`frontend/src/workers/analytics.worker.ts`)—zero fabricated numerical results.
- **Conversational Dashboard Studio:** Users refine charts, add KPIs, filter slices, and ask analytical questions in natural language while preserving unrelated dashboard state.

## 3. Core Workflows
1. **Authentication & Workspace:** Registration, login, Google OAuth, password recovery (`resetPasswordForEmail`), persistent Supabase sessions, and saved workspace views.
2. **Smart Data Ingestion & Quality Audit:** Drag-and-drop `CSV`/`XLSX`/`JSON` (up to 10 MB / 100,000 rows), magic-byte validation, column type detection (`numeric`, `categorical`, `boolean`, `datetime`), missing-value & duplicate counts, descriptive statistics, reversible cleaning actions, and paginated preview.
3. **Dashboard Studio:** Natural-language dashboard generation, interactive Apache ECharts visualizations (bar, line, area, pie/donut, scatter, histogram, data table, KPI cards), global & date filters, inline chart-type switching, drag/reorder layout controls, version snapshots, and dashboard duplication.
4. **AI Analyst:** Grounded Q&A referencing computed metrics, period-over-period comparisons, top/bottom performers, anomaly detection, conversational dashboard edits, and persistent conversation history.
5. **Report Export:** Client-side PDF executive reports (`jspdf`), multi-sheet Excel `.xlsx` workbooks (`exceljs`), and CSV summaries verified against dashboard computations.
6. **Settings:** Profile, dark/light theme preference, dataset permissions & cleanup, and secure logout.
