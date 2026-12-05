# NEXUS BI — Testing Strategy

## 1. Backend Testing (`pytest`)
Located in `backend/tests/`:
- **Ingestion & Profiling:** CSV, XLSX, JSON parsing; invalid formats; empty/malformed files; duplicate columns; mixed types; missing values & duplicate detection; pagination; explicit cleaning.
- **Deterministic Analytics:** Known-value verification for KPI aggregations, grouped charts, time-series trends, period-over-period percentage changes, top/bottom performers, outlier detection, and correlations.
- **Dashboard & AI Validation:** Pydantic schema validation, invalid column rejection, prompt-injection resilience, Gemini mocked/error/timeout handling, deterministic fallback, and NVIDIA Nemotron reranking enabled/disabled/error degradation.
- **Security & Isolation:** Signup/login, cross-user access denial (403/404), path traversal rejection, oversized file rejection.
- **Report Exports:** PDF, XLSX, and CSV generation and verification of numeric values against computed dashboard state.

## 2. Frontend Testing (`vitest` + React Testing Library)
Located in `frontend/src/__tests__/`:
- Routing and protected route redirects.
- Auth forms validation and submission.
- File upload validation and error states.
- Dashboard Studio rendering (KPIs, chart wrappers, global filters, chart-type switching).
- AI Analyst panel interactions and dashboard updates.
- Responsive layout checks.

## 3. End-to-End Verification
- Live backend (`uvicorn`) + frontend (`vite` / production preview) verified with real sample datasets (`sample_datasets/`).
