-- VECTALIS Migration 003: Complete Schema Alignment, Profile Auto-Provisioning,
-- Explicit RLS Policies (with WITH CHECK), Data API Grants, and Private Storage Buckets.
-- Reproducible & safe to apply after 001_initial_schema.sql and 002_dataset_deletion_permission.sql.

-- 1. Reconcile columns with application & specification requirements
ALTER TABLE public.profiles
    ADD COLUMN IF NOT EXISTS avatar_url TEXT NOT NULL DEFAULT '',
    ADD COLUMN IF NOT EXISTS preferences_json JSONB NOT NULL DEFAULT '{}'::jsonb;

ALTER TABLE public.datasets
    ADD COLUMN IF NOT EXISTS processing_status TEXT NOT NULL DEFAULT 'ready';

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'datasets_processing_status_check'
    ) THEN
        ALTER TABLE public.datasets
            ADD CONSTRAINT datasets_processing_status_check
            CHECK (processing_status IN ('uploading', 'processing', 'ready', 'failed'));
    END IF;
END $$;

ALTER TABLE public.ai_conversations
    ADD COLUMN IF NOT EXISTS title TEXT NOT NULL DEFAULT '';

ALTER TABLE public.reports
    ADD COLUMN IF NOT EXISTS dataset_id UUID REFERENCES public.datasets(id) ON DELETE CASCADE;

UPDATE public.reports r
SET dataset_id = d.dataset_id
FROM public.dashboards d
WHERE r.dashboard_id = d.id AND r.dataset_id IS NULL;

-- 2. Performance & RLS Indexes
CREATE INDEX IF NOT EXISTS idx_dashboards_dataset_id ON public.dashboards(dataset_id);
CREATE INDEX IF NOT EXISTS idx_dashboard_versions_user_id ON public.dashboard_versions(user_id);
CREATE INDEX IF NOT EXISTS idx_ai_conversations_user_dashboard ON public.ai_conversations(user_id, dashboard_id);
CREATE INDEX IF NOT EXISTS idx_ai_messages_user_id ON public.ai_messages(user_id);
CREATE INDEX IF NOT EXISTS idx_reports_dashboard_id ON public.reports(dashboard_id);
CREATE INDEX IF NOT EXISTS idx_reports_dataset_id ON public.reports(dataset_id);

-- 3. Updated-at & Auth User -> Profile Sync Triggers
CREATE OR REPLACE FUNCTION public.set_updated_at()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
    NEW.updated_at = NOW();
    RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.set_updated_at() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_profiles_updated_at ON public.profiles;
CREATE TRIGGER trg_profiles_updated_at
    BEFORE UPDATE ON public.profiles
    FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

DROP TRIGGER IF EXISTS trg_datasets_updated_at ON public.datasets;
CREATE TRIGGER trg_datasets_updated_at
    BEFORE UPDATE ON public.datasets
    FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

DROP TRIGGER IF EXISTS trg_dashboards_updated_at ON public.dashboards;
CREATE TRIGGER trg_dashboards_updated_at
    BEFORE UPDATE ON public.dashboards
    FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

DROP TRIGGER IF EXISTS trg_ai_conversations_updated_at ON public.ai_conversations;
CREATE TRIGGER trg_ai_conversations_updated_at
    BEFORE UPDATE ON public.ai_conversations
    FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    resolved_email TEXT;
    resolved_name TEXT;
    resolved_avatar TEXT;
BEGIN
    resolved_email := LOWER(COALESCE(NEW.email, ''));
    resolved_name := COALESCE(
        NULLIF(TRIM(COALESCE(NEW.raw_user_meta_data->>'full_name', '')), ''),
        NULLIF(TRIM(COALESCE(NEW.raw_user_meta_data->>'name', '')), ''),
        ''
    );
    resolved_avatar := COALESCE(
        NULLIF(TRIM(COALESCE(NEW.raw_user_meta_data->>'avatar_url', '')), ''),
        NULLIF(TRIM(COALESCE(NEW.raw_user_meta_data->>'picture', '')), ''),
        ''
    );

    INSERT INTO public.profiles (id, email, full_name, avatar_url, theme, allow_dataset_deletion)
    VALUES (NEW.id, resolved_email, resolved_name, resolved_avatar, 'dark', true)
    ON CONFLICT (id) DO UPDATE SET
        email = CASE WHEN EXCLUDED.email <> '' THEN EXCLUDED.email ELSE public.profiles.email END,
        full_name = CASE WHEN public.profiles.full_name = '' THEN EXCLUDED.full_name ELSE public.profiles.full_name END,
        avatar_url = CASE WHEN public.profiles.avatar_url = '' THEN EXCLUDED.avatar_url ELSE public.profiles.avatar_url END,
        updated_at = NOW();

    RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.handle_new_user() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;
CREATE TRIGGER on_auth_user_created
    AFTER INSERT ON auth.users
    FOR EACH ROW EXECUTE FUNCTION public.handle_new_user();

-- 4. Explicit Data API Privileges (Revoke anon access from private tables; grant to authenticated)
REVOKE ALL ON TABLE
    public.profiles,
    public.datasets,
    public.dashboards,
    public.dashboard_versions,
    public.ai_conversations,
    public.ai_messages,
    public.reports
FROM anon, PUBLIC;

GRANT SELECT, INSERT, UPDATE ON TABLE public.profiles TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE
    public.datasets,
    public.dashboards,
    public.dashboard_versions,
    public.ai_conversations,
    public.ai_messages,
    public.reports
TO authenticated;

GRANT ALL ON TABLE
    public.profiles,
    public.datasets,
    public.dashboards,
    public.dashboard_versions,
    public.ai_conversations,
    public.ai_messages,
    public.reports
TO service_role;

-- 5. Strict Per-Operation RLS Policies (USING + WITH CHECK, scoped TO authenticated)
ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.datasets ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.dashboards ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.dashboard_versions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ai_conversations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ai_messages ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.reports ENABLE ROW LEVEL SECURITY;

-- Profiles
DROP POLICY IF EXISTS "profiles_own_select" ON public.profiles;
DROP POLICY IF EXISTS "profiles_own_insert" ON public.profiles;
DROP POLICY IF EXISTS "profiles_own_update" ON public.profiles;

CREATE POLICY "profiles_own_select" ON public.profiles
    FOR SELECT TO authenticated
    USING ((SELECT auth.uid()) = id);

CREATE POLICY "profiles_own_insert" ON public.profiles
    FOR INSERT TO authenticated
    WITH CHECK ((SELECT auth.uid()) = id);

CREATE POLICY "profiles_own_update" ON public.profiles
    FOR UPDATE TO authenticated
    USING ((SELECT auth.uid()) = id)
    WITH CHECK ((SELECT auth.uid()) = id);

-- Datasets
DROP POLICY IF EXISTS "datasets_own_all" ON public.datasets;
DROP POLICY IF EXISTS "datasets_own_select" ON public.datasets;
DROP POLICY IF EXISTS "datasets_own_insert" ON public.datasets;
DROP POLICY IF EXISTS "datasets_own_update" ON public.datasets;
DROP POLICY IF EXISTS "datasets_own_delete" ON public.datasets;

CREATE POLICY "datasets_own_select" ON public.datasets
    FOR SELECT TO authenticated
    USING ((SELECT auth.uid()) = user_id);

CREATE POLICY "datasets_own_insert" ON public.datasets
    FOR INSERT TO authenticated
    WITH CHECK ((SELECT auth.uid()) = user_id);

CREATE POLICY "datasets_own_update" ON public.datasets
    FOR UPDATE TO authenticated
    USING ((SELECT auth.uid()) = user_id)
    WITH CHECK ((SELECT auth.uid()) = user_id);

CREATE POLICY "datasets_own_delete" ON public.datasets
    FOR DELETE TO authenticated
    USING ((SELECT auth.uid()) = user_id);

-- Dashboards (enforces user_id AND dataset ownership)
DROP POLICY IF EXISTS "dashboards_own_all" ON public.dashboards;
DROP POLICY IF EXISTS "dashboards_own_select" ON public.dashboards;
DROP POLICY IF EXISTS "dashboards_own_insert" ON public.dashboards;
DROP POLICY IF EXISTS "dashboards_own_update" ON public.dashboards;
DROP POLICY IF EXISTS "dashboards_own_delete" ON public.dashboards;

CREATE POLICY "dashboards_own_select" ON public.dashboards
    FOR SELECT TO authenticated
    USING ((SELECT auth.uid()) = user_id);

CREATE POLICY "dashboards_own_insert" ON public.dashboards
    FOR INSERT TO authenticated
    WITH CHECK (
        (SELECT auth.uid()) = user_id
        AND EXISTS (
            SELECT 1 FROM public.datasets d
            WHERE d.id = dataset_id AND d.user_id = (SELECT auth.uid())
        )
    );

CREATE POLICY "dashboards_own_update" ON public.dashboards
    FOR UPDATE TO authenticated
    USING ((SELECT auth.uid()) = user_id)
    WITH CHECK (
        (SELECT auth.uid()) = user_id
        AND EXISTS (
            SELECT 1 FROM public.datasets d
            WHERE d.id = dataset_id AND d.user_id = (SELECT auth.uid())
        )
    );

CREATE POLICY "dashboards_own_delete" ON public.dashboards
    FOR DELETE TO authenticated
    USING ((SELECT auth.uid()) = user_id);

-- Dashboard Versions (enforces user_id AND dashboard ownership)
DROP POLICY IF EXISTS "dashboard_versions_own_all" ON public.dashboard_versions;
DROP POLICY IF EXISTS "dashboard_versions_own_select" ON public.dashboard_versions;
DROP POLICY IF EXISTS "dashboard_versions_own_insert" ON public.dashboard_versions;
DROP POLICY IF EXISTS "dashboard_versions_own_update" ON public.dashboard_versions;
DROP POLICY IF EXISTS "dashboard_versions_own_delete" ON public.dashboard_versions;

CREATE POLICY "dashboard_versions_own_select" ON public.dashboard_versions
    FOR SELECT TO authenticated
    USING ((SELECT auth.uid()) = user_id);

CREATE POLICY "dashboard_versions_own_insert" ON public.dashboard_versions
    FOR INSERT TO authenticated
    WITH CHECK (
        (SELECT auth.uid()) = user_id
        AND EXISTS (
            SELECT 1 FROM public.dashboards db
            WHERE db.id = dashboard_id AND db.user_id = (SELECT auth.uid())
        )
    );

CREATE POLICY "dashboard_versions_own_update" ON public.dashboard_versions
    FOR UPDATE TO authenticated
    USING ((SELECT auth.uid()) = user_id)
    WITH CHECK (
        (SELECT auth.uid()) = user_id
        AND EXISTS (
            SELECT 1 FROM public.dashboards db
            WHERE db.id = dashboard_id AND db.user_id = (SELECT auth.uid())
        )
    );

CREATE POLICY "dashboard_versions_own_delete" ON public.dashboard_versions
    FOR DELETE TO authenticated
    USING ((SELECT auth.uid()) = user_id);

-- AI Conversations
DROP POLICY IF EXISTS "ai_conversations_own_all" ON public.ai_conversations;
DROP POLICY IF EXISTS "ai_conversations_own_select" ON public.ai_conversations;
DROP POLICY IF EXISTS "ai_conversations_own_insert" ON public.ai_conversations;
DROP POLICY IF EXISTS "ai_conversations_own_update" ON public.ai_conversations;
DROP POLICY IF EXISTS "ai_conversations_own_delete" ON public.ai_conversations;

CREATE POLICY "ai_conversations_own_select" ON public.ai_conversations
    FOR SELECT TO authenticated
    USING ((SELECT auth.uid()) = user_id);

CREATE POLICY "ai_conversations_own_insert" ON public.ai_conversations
    FOR INSERT TO authenticated
    WITH CHECK (
        (SELECT auth.uid()) = user_id
        AND EXISTS (
            SELECT 1 FROM public.dashboards db
            WHERE db.id = dashboard_id
              AND db.user_id = (SELECT auth.uid())
              AND db.dataset_id = dataset_id
        )
    );

CREATE POLICY "ai_conversations_own_update" ON public.ai_conversations
    FOR UPDATE TO authenticated
    USING ((SELECT auth.uid()) = user_id)
    WITH CHECK (
        (SELECT auth.uid()) = user_id
        AND EXISTS (
            SELECT 1 FROM public.dashboards db
            WHERE db.id = dashboard_id
              AND db.user_id = (SELECT auth.uid())
              AND db.dataset_id = dataset_id
        )
    );

CREATE POLICY "ai_conversations_own_delete" ON public.ai_conversations
    FOR DELETE TO authenticated
    USING ((SELECT auth.uid()) = user_id);

-- AI Messages
DROP POLICY IF EXISTS "ai_messages_own_all" ON public.ai_messages;
DROP POLICY IF EXISTS "ai_messages_own_select" ON public.ai_messages;
DROP POLICY IF EXISTS "ai_messages_own_insert" ON public.ai_messages;
DROP POLICY IF EXISTS "ai_messages_own_update" ON public.ai_messages;
DROP POLICY IF EXISTS "ai_messages_own_delete" ON public.ai_messages;

CREATE POLICY "ai_messages_own_select" ON public.ai_messages
    FOR SELECT TO authenticated
    USING ((SELECT auth.uid()) = user_id);

CREATE POLICY "ai_messages_own_insert" ON public.ai_messages
    FOR INSERT TO authenticated
    WITH CHECK (
        (SELECT auth.uid()) = user_id
        AND EXISTS (
            SELECT 1 FROM public.ai_conversations c
            WHERE c.id = conversation_id AND c.user_id = (SELECT auth.uid())
        )
    );

CREATE POLICY "ai_messages_own_update" ON public.ai_messages
    FOR UPDATE TO authenticated
    USING ((SELECT auth.uid()) = user_id)
    WITH CHECK (
        (SELECT auth.uid()) = user_id
        AND EXISTS (
            SELECT 1 FROM public.ai_conversations c
            WHERE c.id = conversation_id AND c.user_id = (SELECT auth.uid())
        )
    );

CREATE POLICY "ai_messages_own_delete" ON public.ai_messages
    FOR DELETE TO authenticated
    USING ((SELECT auth.uid()) = user_id);

-- Reports
DROP POLICY IF EXISTS "reports_own_all" ON public.reports;
DROP POLICY IF EXISTS "reports_own_select" ON public.reports;
DROP POLICY IF EXISTS "reports_own_insert" ON public.reports;
DROP POLICY IF EXISTS "reports_own_update" ON public.reports;
DROP POLICY IF EXISTS "reports_own_delete" ON public.reports;

CREATE POLICY "reports_own_select" ON public.reports
    FOR SELECT TO authenticated
    USING ((SELECT auth.uid()) = user_id);

CREATE POLICY "reports_own_insert" ON public.reports
    FOR INSERT TO authenticated
    WITH CHECK (
        (SELECT auth.uid()) = user_id
        AND EXISTS (
            SELECT 1 FROM public.dashboards db
            WHERE db.id = dashboard_id AND db.user_id = (SELECT auth.uid())
        )
    );

CREATE POLICY "reports_own_update" ON public.reports
    FOR UPDATE TO authenticated
    USING ((SELECT auth.uid()) = user_id)
    WITH CHECK (
        (SELECT auth.uid()) = user_id
        AND EXISTS (
            SELECT 1 FROM public.dashboards db
            WHERE db.id = dashboard_id AND db.user_id = (SELECT auth.uid())
        )
    );

CREATE POLICY "reports_own_delete" ON public.reports
    FOR DELETE TO authenticated
    USING ((SELECT auth.uid()) = user_id);

-- 6. Private Storage Buckets & Strict Storage Ownership RLS
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
    'nexus-datasets',
    'nexus-datasets',
    false,
    52428800,
    ARRAY[
        'text/csv',
        'text/plain',
        'application/csv',
        'application/vnd.ms-excel',
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        'application/json',
        'application/octet-stream',
        'application/vnd.apache.parquet'
    ]
)
ON CONFLICT (id) DO UPDATE SET
    public = false,
    file_size_limit = EXCLUDED.file_size_limit,
    allowed_mime_types = EXCLUDED.allowed_mime_types;

INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
    'nexus-reports',
    'nexus-reports',
    false,
    52428800,
    ARRAY[
        'application/pdf',
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        'text/csv',
        'text/plain',
        'application/octet-stream'
    ]
)
ON CONFLICT (id) DO UPDATE SET
    public = false,
    file_size_limit = EXCLUDED.file_size_limit,
    allowed_mime_types = EXCLUDED.allowed_mime_types;

DROP POLICY IF EXISTS "storage_own_select" ON storage.objects;
DROP POLICY IF EXISTS "storage_own_insert" ON storage.objects;
DROP POLICY IF EXISTS "storage_own_update" ON storage.objects;
DROP POLICY IF EXISTS "storage_own_delete" ON storage.objects;
DROP POLICY IF EXISTS "vectalis_storage_own_select" ON storage.objects;
DROP POLICY IF EXISTS "vectalis_storage_own_insert" ON storage.objects;
DROP POLICY IF EXISTS "vectalis_storage_own_update" ON storage.objects;
DROP POLICY IF EXISTS "vectalis_storage_own_delete" ON storage.objects;

CREATE POLICY "vectalis_storage_own_select" ON storage.objects
    FOR SELECT TO authenticated
    USING (
        bucket_id IN ('nexus-datasets', 'nexus-reports')
        AND (storage.foldername(name))[1] = (SELECT auth.uid())::text
    );

CREATE POLICY "vectalis_storage_own_insert" ON storage.objects
    FOR INSERT TO authenticated
    WITH CHECK (
        bucket_id IN ('nexus-datasets', 'nexus-reports')
        AND (storage.foldername(name))[1] = (SELECT auth.uid())::text
    );

CREATE POLICY "vectalis_storage_own_update" ON storage.objects
    FOR UPDATE TO authenticated
    USING (
        bucket_id IN ('nexus-datasets', 'nexus-reports')
        AND (storage.foldername(name))[1] = (SELECT auth.uid())::text
    )
    WITH CHECK (
        bucket_id IN ('nexus-datasets', 'nexus-reports')
        AND (storage.foldername(name))[1] = (SELECT auth.uid())::text
    );

CREATE POLICY "vectalis_storage_own_delete" ON storage.objects
    FOR DELETE TO authenticated
    USING (
        bucket_id IN ('nexus-datasets', 'nexus-reports')
        AND (storage.foldername(name))[1] = (SELECT auth.uid())::text
    );
