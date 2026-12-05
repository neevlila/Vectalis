# NEXUS BI — Development Roadmap

## Phases
- **Phase 0 — Environment & Docs:** Inspect workspace/runtimes, initialize repository, author core specs and env templates.
- **Phase 1 — Foundation:** Scaffold FastAPI backend (Python 3.12 `.venv`) and React/Vite/Tailwind frontend with design system tokens.
- **Phase 2 — Data Ingestion & Analytics Engine:** Implement safe CSV/XLSX/JSON ingestion, profiling, quality metrics, DuckDB/Pandas aggregations, period comparisons, outlier & correlation detection.
- **Phase 3 — Dashboard & AI Engines:** Implement Pydantic dashboard specs, KPI/chart execution, Gemini structured planner/conversational editor, deterministic fallback, and NVIDIA Nemotron rerank adapter.
- **Phase 4 — Persistence & Exports:** Implement Supabase SQL migrations + RLS, repository layer (Supabase + local SQLite parity), PDF/Excel/CSV report exports.
- **Phase 5 — Frontend Application:** Landing page, Auth, Workspace, Data Import & Preview, Dashboard Studio with ECharts & AI Analyst panel, Reports, and Settings.
- **Phase 6 — Verification & Deployment:** Pytest backend suite, Vitest/RTL frontend suite, live browser verification, Vercel/Render/Supabase configs, and final engineering review.
