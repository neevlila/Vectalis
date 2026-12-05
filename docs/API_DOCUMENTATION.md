# NEXUS BI — API Documentation

Base URL: `/api/v1` (Health check at `/health`)

## Authentication
All protected routes require `Authorization: Bearer <access_token>`.
- `POST /api/v1/auth/signup` — Register account (`email`, `password`, `full_name`)
- `POST /api/v1/auth/login` — Authenticate and receive JWT access token
- `POST /api/v1/auth/logout` — End session
- `GET /api/v1/auth/me` — Get current user profile
- `PATCH /api/v1/auth/me` — Update profile or theme preference

## Datasets
- `GET /api/v1/datasets` — List user datasets (search/sort)
- `POST /api/v1/datasets/upload` — Upload CSV/XLSX/JSON (`multipart/form-data`)
- `GET /api/v1/datasets/{dataset_id}` — Dataset metadata & quality profile
- `GET /api/v1/datasets/{dataset_id}/preview` — Paginated rows (`page`, `page_size`)
- `POST /api/v1/datasets/{dataset_id}/clean` — Apply explicit reversible cleaning step (e.g. drop duplicates, fill missing)
- `POST /api/v1/datasets/{dataset_id}/insights` — Deterministic statistical insights, outliers & correlations
- `DELETE /api/v1/datasets/{dataset_id}` — Delete dataset and stored file

## Dashboards & AI
- `GET /api/v1/dashboards` — List user dashboards
- `POST /api/v1/dashboards` — Create/save dashboard specification
- `POST /api/v1/dashboards/generate` — Generate dashboard spec + computed data from natural language prompt
- `GET /api/v1/dashboards/{dashboard_id}` — Load dashboard spec & recompute live widget data (supports filter query/body)
- `POST /api/v1/dashboards/{dashboard_id}/query` — Recompute dashboard widgets with global/date filters
- `PATCH /api/v1/dashboards/{dashboard_id}` — Update dashboard title, layout, or widgets (saves new version)
- `POST /api/v1/dashboards/{dashboard_id}/duplicate` — Duplicate dashboard
- `DELETE /api/v1/dashboards/{dashboard_id}` — Delete dashboard
- `GET /api/v1/dashboards/{dashboard_id}/versions` — List saved dashboard versions

## AI Analyst
- `POST /api/v1/ai/ask` — Ask analytical question or request conversational dashboard modification
- `GET /api/v1/ai/conversations/{dashboard_id}` — Retrieve conversation messages

## Reports
- `GET /api/v1/reports` — List generated reports
- `POST /api/v1/reports/export` — Generate PDF, XLSX, or CSV report for a dashboard
- `GET /api/v1/reports/{report_id}/download` — Download generated report artifact
- `DELETE /api/v1/reports/{report_id}` — Delete report
