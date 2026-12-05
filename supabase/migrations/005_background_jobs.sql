-- VECTALIS Migration 005: Durable Background Jobs Table with Strict Ownership RLS
CREATE TABLE IF NOT EXISTS public.jobs (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    job_type TEXT NOT NULL CHECK (job_type IN ('dataset_import', 'dashboard_generate', 'report_export')),
    status TEXT NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'processing', 'completed', 'failed', 'cancelled')),
    progress INTEGER NOT NULL DEFAULT 0 CHECK (progress >= 0 AND progress <= 100),
    stage_id TEXT NOT NULL DEFAULT 'queued',
    stage_label TEXT NOT NULL DEFAULT 'Queued for processing',
    idempotency_key TEXT,
    related_dataset_id UUID REFERENCES public.datasets(id) ON DELETE SET NULL,
    related_dashboard_id UUID REFERENCES public.dashboards(id) ON DELETE SET NULL,
    related_report_id UUID REFERENCES public.reports(id) ON DELETE SET NULL,
    result_metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
    safe_error_message TEXT,
    retry_count INTEGER NOT NULL DEFAULT 0 CHECK (retry_count >= 0),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    started_at TIMESTAMPTZ,
    completed_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_jobs_user_created ON public.jobs(user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_jobs_user_status ON public.jobs(user_id, status);
CREATE INDEX IF NOT EXISTS idx_jobs_related_dataset ON public.jobs(related_dataset_id);
CREATE INDEX IF NOT EXISTS idx_jobs_related_dashboard ON public.jobs(related_dashboard_id);
CREATE INDEX IF NOT EXISTS idx_jobs_related_report ON public.jobs(related_report_id);
CREATE UNIQUE INDEX IF NOT EXISTS idx_jobs_user_idempotency
    ON public.jobs(user_id, job_type, idempotency_key)
    WHERE idempotency_key IS NOT NULL AND status IN ('queued', 'processing');

REVOKE ALL ON TABLE public.jobs FROM anon, PUBLIC;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.jobs TO authenticated;
GRANT ALL ON TABLE public.jobs TO service_role;

ALTER TABLE public.jobs ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "jobs_own_select" ON public.jobs;
DROP POLICY IF EXISTS "jobs_own_insert" ON public.jobs;
DROP POLICY IF EXISTS "jobs_own_update" ON public.jobs;
DROP POLICY IF EXISTS "jobs_own_delete" ON public.jobs;

CREATE POLICY "jobs_own_select" ON public.jobs
    FOR SELECT TO authenticated
    USING ((SELECT auth.uid()) = user_id);

CREATE POLICY "jobs_own_insert" ON public.jobs
    FOR INSERT TO authenticated
    WITH CHECK (
        (SELECT auth.uid()) = user_id
        AND (
            related_dataset_id IS NULL OR EXISTS (
                SELECT 1 FROM public.datasets d
                WHERE d.id = related_dataset_id AND d.user_id = (SELECT auth.uid())
            )
        )
        AND (
            related_dashboard_id IS NULL OR EXISTS (
                SELECT 1 FROM public.dashboards db
                WHERE db.id = related_dashboard_id AND db.user_id = (SELECT auth.uid())
            )
        )
    );

CREATE POLICY "jobs_own_update" ON public.jobs
    FOR UPDATE TO authenticated
    USING ((SELECT auth.uid()) = user_id)
    WITH CHECK (
        (SELECT auth.uid()) = user_id
        AND (
            related_dataset_id IS NULL OR EXISTS (
                SELECT 1 FROM public.datasets d
                WHERE d.id = related_dataset_id AND d.user_id = (SELECT auth.uid())
            )
        )
        AND (
            related_dashboard_id IS NULL OR EXISTS (
                SELECT 1 FROM public.dashboards db
                WHERE db.id = related_dashboard_id AND db.user_id = (SELECT auth.uid())
            )
        )
    );

CREATE POLICY "jobs_own_delete" ON public.jobs
    FOR DELETE TO authenticated
    USING ((SELECT auth.uid()) = user_id);
