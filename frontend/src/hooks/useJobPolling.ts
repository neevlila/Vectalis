import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '@/services/apiClient';
import type { JobRecord } from '@/types/api';

const POLL_INTERVAL_MS = 650;
const MAX_WAIT_MS = 180_000;

export function useJobPolling() {
  const [job, setJob] = useState<JobRecord | null>(null);
  const [error, setError] = useState<string | null>(null);
  const timerRef = useRef<number | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  const stop = useCallback(() => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    if (abortRef.current) {
      abortRef.current.abort();
      abortRef.current = null;
    }
  }, []);

  useEffect(() => () => stop(), [stop]);

  const reset = useCallback(() => {
    stop();
    setJob(null);
    setError(null);
  }, [stop]);

  const pollUntilDone = useCallback(
    (initialJob: JobRecord): Promise<JobRecord> => {
      stop();
      setJob(initialJob);
      setError(null);

      if (initialJob.status === 'completed') {
        return Promise.resolve(initialJob);
      }
      if (initialJob.status === 'failed' || initialJob.status === 'cancelled') {
        const msg = initialJob.safe_error_message || 'Background job failed.';
        setError(msg);
        return Promise.reject(new Error(msg));
      }

      const startedAt = Date.now();
      return new Promise<JobRecord>((resolve, reject) => {
        const tick = async () => {
          if (Date.now() - startedAt > MAX_WAIT_MS) {
            const timeoutMsg = 'Operation timed out waiting for background worker.';
            setError(timeoutMsg);
            reject(new Error(timeoutMsg));
            return;
          }
          const controller = new AbortController();
          abortRef.current = controller;
          try {
            const latest = await api.getJob(initialJob.id, controller.signal);
            setJob(latest);
            if (latest.status === 'completed') {
              resolve(latest);
              return;
            }
            if (latest.status === 'failed' || latest.status === 'cancelled') {
              const msg = latest.safe_error_message || 'Background job failed.';
              setError(msg);
              reject(new Error(msg));
              return;
            }
            timerRef.current = window.setTimeout(() => void tick(), POLL_INTERVAL_MS);
          } catch (err) {
            if (err instanceof DOMException && err.name === 'AbortError') {
              return;
            }
            const msg = err instanceof Error ? err.message : 'Unable to check job status';
            setError(msg);
            reject(new Error(msg));
          }
        };
        timerRef.current = window.setTimeout(() => void tick(), POLL_INTERVAL_MS);
      });
    },
    [stop]
  );

  return { job, error, pollUntilDone, reset, stop };
}
