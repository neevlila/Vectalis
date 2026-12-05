/**
 * VECTALIS Render Backend Keep-Alive Cloudflare Worker
 *
 * Executes independently on a native Cloudflare Cron Trigger (`* /12 * * * *` UTC)
 * to keep the Render Free FastAPI instance warm without cron-job.org or Redis.
 */

export interface KeepAliveEnv {
  BACKEND_HEALTH_URL?: string;
  REQUEST_TIMEOUT_MS?: string;
  HEALTH_CHECK_SECRET?: string;
}

export interface KeepAliveResult {
  ok: boolean;
  status: number | null;
  durationMs: number;
  health?: string;
  error?: string;
  skippedOverlap?: boolean;
}

interface ScheduledControllerLike {
  cron?: string;
  scheduledTime?: number;
}

interface ExecutionContextLike {
  waitUntil(promise: Promise<unknown>): void;
}

let activePingPromise: Promise<KeepAliveResult> | null = null;

export function parseTimeoutMs(raw?: string): number {
  const parsed = Number(raw);
  if (!Number.isFinite(parsed)) return 8000;
  return Math.max(1000, Math.min(25000, Math.round(parsed)));
}

export async function pingBackendHealth(
  env: KeepAliveEnv,
  fetchImpl: typeof fetch = fetch
): Promise<KeepAliveResult> {
  if (activePingPromise) {
    return {
      ok: false,
      status: null,
      durationMs: 0,
      skippedOverlap: true,
      error: "Skipped overlapping keep-alive execution.",
    };
  }

  const run = async (): Promise<KeepAliveResult> => {
    const targetUrl = (
      env.BACKEND_HEALTH_URL || "https://vectalis-api.onrender.com/api/health"
    ).trim();
    const timeoutMs = parseTimeoutMs(env.REQUEST_TIMEOUT_MS);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    const startedAt = Date.now();

    const headers: Record<string, string> = {
      Accept: "application/json",
      "User-Agent": "vectalis-keepalive-worker/1.0",
    };
    if (env.HEALTH_CHECK_SECRET && env.HEALTH_CHECK_SECRET.trim()) {
      headers["X-Health-Token"] = env.HEALTH_CHECK_SECRET.trim();
    }

    try {
      const response = await fetchImpl(targetUrl, {
        method: "GET",
        headers,
        signal: controller.signal,
        redirect: "error",
      });
      const durationMs = Date.now() - startedAt;

      if (!response.ok) {
        const result: KeepAliveResult = {
          ok: false,
          status: response.status,
          durationMs,
          error: `Unexpected HTTP status ${response.status}`,
        };
        console.error(
          `[keepalive] unhealthy response status=${result.status} duration_ms=${result.durationMs}`
        );
        return result;
      }

      let payload: Record<string, unknown> | null = null;
      try {
        payload = (await response.json()) as Record<string, unknown>;
      } catch {
        const result: KeepAliveResult = {
          ok: false,
          status: response.status,
          durationMs,
          error: "Health endpoint returned invalid JSON",
        };
        console.error(
          `[keepalive] invalid payload status=${result.status} duration_ms=${result.durationMs}`
        );
        return result;
      }

      const isHealthy =
        payload?.status === "ok" &&
        (payload?.health === "healthy" || payload?.health === undefined);
      if (!isHealthy) {
        const result: KeepAliveResult = {
          ok: false,
          status: response.status,
          durationMs,
          health: typeof payload?.health === "string" ? payload.health : undefined,
          error: "Health endpoint reported unhealthy state",
        };
        console.error(
          `[keepalive] degraded payload status=${result.status} duration_ms=${result.durationMs}`
        );
        return result;
      }

      const result: KeepAliveResult = {
        ok: true,
        status: response.status,
        durationMs,
        health: typeof payload?.health === "string" ? payload.health : "healthy",
      };
      console.log(
        `[keepalive] healthy status=${result.status} duration_ms=${result.durationMs}`
      );
      return result;
    } catch (err) {
      const durationMs = Date.now() - startedAt;
      const isAbort = err instanceof Error && err.name === "AbortError";
      const safeError = isAbort
        ? `Request timed out after ${timeoutMs}ms`
        : err instanceof Error
          ? err.name
          : "NetworkError";
      console.error(
        `[keepalive] request failed error=${safeError} duration_ms=${durationMs}`
      );
      return {
        ok: false,
        status: null,
        durationMs,
        error: safeError,
      };
    } finally {
      clearTimeout(timer);
    }
  };

  activePingPromise = run();
  try {
    return await activePingPromise;
  } finally {
    activePingPromise = null;
  }
}

export default {
  async fetch(): Promise<Response> {
    return new Response(
      JSON.stringify({
        worker: "vectalis-backend-keepalive",
        mode: "scheduled-cron-only",
        schedule: "*/12 * * * *",
      }),
      {
        status: 405,
        headers: {
          "Content-Type": "application/json",
          "Allow": "SCHEDULED",
          "Cache-Control": "no-store",
        },
      }
    );
  },

  async scheduled(
    _controller: ScheduledControllerLike,
    env: KeepAliveEnv,
    ctx: ExecutionContextLike
  ): Promise<void> {
    ctx.waitUntil(
      pingBackendHealth(env).then((res) => {
        if (!res.ok && !res.skippedOverlap) {
          throw new Error(`Keep-alive failed: ${res.error || res.status}`);
        }
      })
    );
  },
};
