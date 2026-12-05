# NEXUS BI — Security Architecture

## 1. Secrets Management
- All API keys (`GEMINI_API_KEY`, `NVIDIA_API_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, `LOCAL_JWT_SECRET`) are loaded exclusively on the backend from environment variables (`backend/.env`).
- Frontend `VITE_` variables contain only public values (`VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`, `VITE_API_BASE_URL`).
- `.gitignore` excludes all `.env` and `.env.*` files while preserving `.env.example` templates.

## 2. Authentication & Data Isolation
- Every dataset, dashboard, version, AI conversation, and report is owned by `user_id` derived strictly from the verified JWT—never from request body/query user IDs.
- Supabase migrations enforce Row Level Security (`auth.uid() = user_id`) on all tables and private storage paths (`{user_id}/{resource_id}/...`).
- Local mode enforces identical `user_id` ownership checks at the repository layer.

## 3. File Upload & Ingestion Security
- Strict extension allowlist (`.csv`, `.xlsx`, `.json`), MIME validation, magic-byte/parser verification, and configurable max upload size (`MAX_UPLOAD_SIZE_MB`) and row limit (`MAX_DATASET_ROWS`).
- Filenames are sanitized and stored under UUID-keyed private paths to prevent path traversal.
- Malformed or zip-bomb Excel files are safely rejected with structured HTTP 400/413 errors.

## 4. Prompt Injection & Query Safety
- Uploaded dataset cell values and column names are treated as untrusted data. AI prompts wrap metadata in explicit delimiters and instruct the model to ignore embedded directives.
- The AI never outputs raw SQL or Python code for execution. It outputs a Pydantic-validated JSON specification referencing validated column names and enum-restricted aggregations (`sum`, `avg`, `count`, `min`, `max`, `count_distinct`, `median`), executed via parameterized DuckDB/Pandas operations.

## 5. HTTP & API Protections
- Strict CORS allowlist via `ALLOWED_ORIGINS`.
- Rate limiting on auth, upload, and AI endpoints.
- Security response headers (`X-Content-Type-Options`, `X-Frame-Options`, `Referrer-Policy`).
- Safe error responses without stack traces or secret leakage in logs.
