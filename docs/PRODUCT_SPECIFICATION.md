# NEXUS BI — Product Specification

**Product Name:** NEXUS BI  
**Tagline:** Your Data. Your Questions. Intelligent Answers.  
**Category:** AI-Powered Business Intelligence & Intelligent Dashboard Generation Platform

## 1. Product Vision
NEXUS BI enables users—from students and business owners to analysts and finance teams—to upload structured datasets (`CSV`, `XLSX`, `JSON`), inspect data quality automatically, describe analytical goals in natural language, and receive interactive, deterministically computed dashboards powered by Gemini AI planning and DuckDB/Pandas execution.

## 2. Core Differentiator
- **AI Plans, Backend Computes:** Gemini interprets user intent and dataset metadata to produce a strictly validated JSON dashboard specification. Every KPI, aggregation, trend, correlation, and outlier is computed deterministically by Pandas/DuckDB—zero fabricated numbers.
- **Conversational Dashboard Studio:** Users refine charts, add KPIs, filter slices, and ask analytical questions in natural language while preserving unrelated dashboard state.

## 3. Target User Workflows
1. **Authentication & Workspace:** Sign up, sign in, manage saved datasets, dashboards, and reports.
2. **Smart Data Ingestion & Quality Audit:** Drag-and-drop `CSV`/`XLSX`/`JSON`, column type detection (numeric, categorical, boolean, datetime), missing-value & duplicate counts, descriptive statistics, explicit reversible cleaning actions, and paginated preview.
3. **Dashboard Studio:** Natural-language dashboard generation, interactive Apache ECharts visualizations (bar, line, area, pie/donut, scatter, histogram, data table, KPI cards), global & date filters, inline chart-type switching, drag/reorder layout controls, save & version snapshots, duplicate dashboard.
4. **AI Analyst:** Grounded Q&A referencing computed metrics, period-over-period comparisons, top/bottom performers, anomaly detection, and conversational dashboard edits.
5. **Report Export:** PDF executive reports, multi-sheet Excel workbooks, and CSV summaries verified against dashboard computations.
6. **Settings:** Profile, dark/light theme preference, data management, integration status, and secure logout.
