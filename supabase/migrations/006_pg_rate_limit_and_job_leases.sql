-- VECTALIS Migration 006: PostgreSQL Atomic Rate Limiting & Durable Job Leases (Zero-Redis)

-- 1. Concurrency-safe API rate limits table
CREATE TABLE IF NOT EXISTS public.api_rate_limits (
    rate_key TEXT PRIMARY KEY,
    window_started_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    request_count INTEGER NOT NULL DEFAULT 0 CHECK (request_count >= 0),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_api_rate_limits_updated_at
    ON public.api_rate_limits(updated_at);

REVOKE ALL ON TABLE public.api_rate_limits FROM anon, authenticated, PUBLIC;
GRANT ALL ON TABLE public.api_rate_limits TO service_role;
ALTER TABLE public.api_rate_limits ENABLE ROW LEVEL SECURITY;

DROP FUNCTION IF EXISTS public.check_and_increment_rate_limit(TEXT, INTEGER, INTEGER);
CREATE OR REPLACE FUNCTION public.check_and_increment_rate_limit(
    p_key TEXT,
    p_limit INTEGER,
    p_window_seconds INTEGER
)
RETURNS TABLE (
    allowed BOOLEAN,
    current_count INTEGER,
    remaining INTEGER,
    retry_after_seconds INTEGER
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_now TIMESTAMPTZ := clock_timestamp();
    v_role TEXT := COALESCE(current_setting('request.jwt.claim.role', true), current_user);
    v_uid UUID := auth.uid();
    v_row RECORD;
BEGIN
    IF p_key IS NULL OR length(trim(p_key)) = 0 OR length(p_key) > 256 THEN
        RAISE EXCEPTION 'Invalid rate limit key';
    END IF;
    IF p_limit IS NULL OR p_limit < 1 OR p_window_seconds IS NULL OR p_window_seconds < 1 THEN
        RAISE EXCEPTION 'Invalid rate limit parameters';
    END IF;

    -- Prevent authenticated users from reading or exhausting another user's rate limit key
    IF v_role = 'authenticated' THEN
        IF v_uid IS NULL OR p_key NOT LIKE ('u:' || v_uid::text || ':%') THEN
            RAISE EXCEPTION 'Forbidden rate limit key scope';
        END IF;
    END IF;

    INSERT INTO public.api_rate_limits AS rl (rate_key, window_started_at, request_count, updated_at)
    VALUES (p_key, v_now, 1, v_now)
    ON CONFLICT (rate_key) DO UPDATE
    SET
        window_started_at = CASE
            WHEN rl.window_started_at + make_interval(secs => p_window_seconds) <= v_now
            THEN v_now
            ELSE rl.window_started_at
        END,
        request_count = CASE
            WHEN rl.window_started_at + make_interval(secs => p_window_seconds) <= v_now
            THEN 1
            WHEN rl.request_count >= p_limit
            THEN p_limit + 1
            ELSE rl.request_count + 1
        END,
        updated_at = v_now
    RETURNING rl.request_count, rl.window_started_at INTO v_row;

    -- Probabilistic cleanup of expired windows older than 1 day to protect storage quota
    IF random() < 0.02 THEN
        DELETE FROM public.api_rate_limits
        WHERE updated_at < v_now - INTERVAL '1 day';
    END IF;

    allowed := v_row.request_count <= p_limit;
    current_count := LEAST(v_row.request_count, p_limit);
    remaining := GREATEST(0, p_limit - v_row.request_count);
    IF allowed THEN
        retry_after_seconds := 0;
    ELSE
        retry_after_seconds := GREATEST(
            1,
            CEIL(EXTRACT(EPOCH FROM ((v_row.window_started_at + make_interval(secs => p_window_seconds)) - v_now)))::INTEGER
        );
    END IF;

    RETURN NEXT;
END;
$$;

REVOKE ALL ON FUNCTION public.check_and_increment_rate_limit(TEXT, INTEGER, INTEGER) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.check_and_increment_rate_limit(TEXT, INTEGER, INTEGER) TO authenticated, service_role;

-- 2. Extend public.jobs with lease fields and pending status compatibility
ALTER TABLE public.jobs
    ADD COLUMN IF NOT EXISTS lease_expires_at TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS worker_id TEXT;

ALTER TABLE public.jobs
    DROP CONSTRAINT IF EXISTS jobs_status_check;

ALTER TABLE public.jobs
    ADD CONSTRAINT jobs_status_check
    CHECK (status IN ('pending', 'queued', 'processing', 'completed', 'failed', 'cancelled'));

DROP INDEX IF EXISTS public.idx_jobs_user_idempotency;
CREATE UNIQUE INDEX IF NOT EXISTS idx_jobs_user_idempotency
    ON public.jobs(user_id, job_type, idempotency_key)
    WHERE idempotency_key IS NOT NULL AND status IN ('pending', 'queued', 'processing');

CREATE INDEX IF NOT EXISTS idx_jobs_claimable
    ON public.jobs(created_at ASC)
    WHERE status IN ('pending', 'queued');

CREATE INDEX IF NOT EXISTS idx_jobs_processing_lease
    ON public.jobs(lease_expires_at)
    WHERE status = 'processing';

DROP FUNCTION IF EXISTS public.reclaim_expired_jobs(UUID);
CREATE OR REPLACE FUNCTION public.reclaim_expired_jobs(p_user_id UUID DEFAULT NULL)
RETURNS INTEGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_now TIMESTAMPTZ := clock_timestamp();
    v_role TEXT := COALESCE(current_setting('request.jwt.claim.role', true), current_user);
    v_uid UUID := auth.uid();
    v_target_user UUID := p_user_id;
    v_count_requeued INTEGER := 0;
    v_count_failed INTEGER := 0;
BEGIN
    IF v_role = 'authenticated' THEN
        IF v_uid IS NULL THEN
            RAISE EXCEPTION 'Authentication required';
        END IF;
        v_target_user := v_uid;
    END IF;

    UPDATE public.jobs
    SET
        status = 'queued',
        retry_count = retry_count + 1,
        worker_id = NULL,
        lease_expires_at = NULL,
        stage_id = 'queued',
        stage_label = 'Queued for retry after expired worker lease'
    WHERE status = 'processing'
      AND lease_expires_at IS NOT NULL
      AND lease_expires_at < v_now
      AND retry_count < 3
      AND (v_target_user IS NULL OR user_id = v_target_user);
    GET DIAGNOSTICS v_count_requeued = ROW_COUNT;

    UPDATE public.jobs
    SET
        status = 'failed',
        completed_at = v_now,
        worker_id = NULL,
        lease_expires_at = NULL,
        stage_id = 'failed',
        stage_label = 'Job worker lease expired',
        safe_error_message = 'Job execution lease expired after maximum retries.'
    WHERE status = 'processing'
      AND lease_expires_at IS NOT NULL
      AND lease_expires_at < v_now
      AND retry_count >= 3
      AND (v_target_user IS NULL OR user_id = v_target_user);
    GET DIAGNOSTICS v_count_failed = ROW_COUNT;

    RETURN v_count_requeued + v_count_failed;
END;
$$;

REVOKE ALL ON FUNCTION public.reclaim_expired_jobs(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.reclaim_expired_jobs(UUID) TO authenticated, service_role;

DROP FUNCTION IF EXISTS public.claim_job(UUID, TEXT, INTEGER);
CREATE OR REPLACE FUNCTION public.claim_job(
    p_job_id UUID DEFAULT NULL,
    p_worker_id TEXT DEFAULT 'inline-worker',
    p_lease_seconds INTEGER DEFAULT 120
)
RETURNS SETOF public.jobs
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_now TIMESTAMPTZ := clock_timestamp();
    v_role TEXT := COALESCE(current_setting('request.jwt.claim.role', true), current_user);
    v_uid UUID := auth.uid();
    v_claimed_id UUID;
BEGIN
    IF p_lease_seconds IS NULL OR p_lease_seconds < 10 OR p_lease_seconds > 3600 THEN
        RAISE EXCEPTION 'Invalid lease duration';
    END IF;
    IF v_role = 'authenticated' AND v_uid IS NULL THEN
        RAISE EXCEPTION 'Authentication required';
    END IF;

    SELECT j.id INTO v_claimed_id
    FROM public.jobs j
    WHERE (p_job_id IS NULL OR j.id = p_job_id)
      AND (v_role <> 'authenticated' OR j.user_id = v_uid)
      AND (
          j.status IN ('pending', 'queued')
          OR (j.status = 'processing' AND j.lease_expires_at IS NOT NULL AND j.lease_expires_at < v_now AND j.retry_count < 3)
      )
    ORDER BY j.created_at ASC
    LIMIT 1
    FOR UPDATE SKIP LOCKED;

    IF v_claimed_id IS NULL THEN
        RETURN;
    END IF;

    RETURN QUERY
    UPDATE public.jobs j
    SET
        status = 'processing',
        worker_id = COALESCE(NULLIF(trim(p_worker_id), ''), 'inline-worker'),
        lease_expires_at = v_now + make_interval(secs => p_lease_seconds),
        started_at = COALESCE(j.started_at, v_now),
        retry_count = CASE WHEN j.status = 'processing' THEN j.retry_count + 1 ELSE j.retry_count END,
        stage_id = CASE WHEN j.stage_id IN ('queued', 'pending') THEN 'processing' ELSE j.stage_id END,
        stage_label = CASE WHEN j.stage_id IN ('queued', 'pending') THEN 'Processing job' ELSE j.stage_label END
    WHERE j.id = v_claimed_id
    RETURNING j.*;
END;
$$;

REVOKE ALL ON FUNCTION public.claim_job(UUID, TEXT, INTEGER) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.claim_job(UUID, TEXT, INTEGER) TO authenticated, service_role;
