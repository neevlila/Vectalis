import type { VercelRequest, VercelResponse } from '@vercel/node';
import { createClient } from '@supabase/supabase-js';
import { isSupabaseServerConfigured, type ServerConfig } from './config.js';
import { sendError } from './http.js';

export interface AuthenticatedUser {
  id: string;
  email: string;
  full_name: string;
  avatar_url: string;
  access_token: string;
}

export interface RateLimitResult {
  allowed: boolean;
  limit: number;
  remaining: number;
  retryAfter: number;
  backend: 'supabase_postgres' | 'memory_fallback' | 'disabled';
}

// Bounded in-memory fallback rate limiter per serverless isolate when Supabase RPC is unavailable
const memoryBuckets = new Map<string, { windowStartMs: number; count: number }>();

function checkMemoryRateLimit(key: string, limit: number, windowSeconds: number): RateLimitResult {
  const now = Date.now();
  const windowMs = windowSeconds * 1000;
  if (memoryBuckets.size > 1000) {
    for (const [k, v] of memoryBuckets.entries()) {
      if (v.windowStartMs + windowMs <= now) memoryBuckets.delete(k);
    }
  }
  const cur = memoryBuckets.get(key);
  if (!cur || cur.windowStartMs + windowMs <= now) {
    memoryBuckets.set(key, { windowStartMs: now, count: 1 });
    return { allowed: true, limit, remaining: Math.max(0, limit - 1), retryAfter: 0, backend: 'memory_fallback' };
  }
  const nextCount = cur.count >= limit ? limit + 1 : cur.count + 1;
  cur.count = nextCount;
  const allowed = nextCount <= limit;
  const retryAfter = allowed
    ? 0
    : Math.max(1, Math.ceil((cur.windowStartMs + windowMs - now) / 1000));
  return {
    allowed,
    limit,
    remaining: Math.max(0, limit - nextCount),
    retryAfter,
    backend: 'memory_fallback',
  };
}

export async function enforceRateLimit(
  res: VercelResponse,
  cfg: ServerConfig,
  opClass: 'general' | 'auth' | 'ai',
  subject: string,
  limitOverride?: number,
  authToken?: string
): Promise<boolean> {
  if (!cfg.rateLimitEnabled) return true;

  const limit =
    limitOverride ??
    (opClass === 'auth' ? cfg.rateLimitAuth : opClass === 'ai' ? cfg.rateLimitAi : cfg.rateLimitGeneral);

  const isUser = subject.startsWith('user:');
  const uid = isUser ? subject.slice(5).trim() : '';
  const rateKey = isUser ? `u:${uid}:${opClass}` : `ip:${opClass}:${subject}`;

  let result: RateLimitResult | null = null;
  if (isSupabaseServerConfigured(cfg)) {
    try {
      const apiKey = isUser
        ? cfg.supabaseAnonKey
        : cfg.supabaseServiceRoleKey || cfg.supabaseAnonKey;

      const rpcKey = isUser ? rateKey : `ip:${opClass}:${subject}`;
      if ((isUser && authToken) || cfg.supabaseServiceRoleKey) {
        const endpoint = `${cfg.supabaseUrl.replace(/\/+$/, '')}/rest/v1/rpc/check_and_increment_rate_limit`;
        const bearer = isUser && authToken ? authToken : cfg.supabaseServiceRoleKey;
        const headers: Record<string, string> = {
          apikey: apiKey,
          Authorization: `Bearer ${bearer}`,
          'Content-Type': 'application/json',
        };

        const resp = await fetch(endpoint, {
          method: 'POST',
          headers,
          body: JSON.stringify({
            p_key: rpcKey,
            p_limit: limit,
            p_window_seconds: cfg.rateLimitWindowSeconds,
          }),
          signal: AbortSignal.timeout(4000),
        });
        if (resp.ok) {
          const rows = (await resp.json()) as {
            allowed: boolean;
            remaining: number;
            retry_after_seconds: number;
          }[];
          if (Array.isArray(rows) && rows[0]) {
            result = {
              allowed: Boolean(rows[0].allowed),
              limit,
              remaining: Number(rows[0].remaining ?? 0),
              retryAfter: Number(rows[0].retry_after_seconds ?? 0),
              backend: 'supabase_postgres',
            };
          }
        }
      }
    } catch {
      result = null;
    }
  }

  if (!result) {
    result = checkMemoryRateLimit(rateKey, limit, cfg.rateLimitWindowSeconds);
  }

  if (!result.allowed) {
    sendError(res, 429, 'Rate limit exceeded. Please wait before retrying.', {
      'Retry-After': String(result.retryAfter),
      'X-RateLimit-Limit': String(result.limit),
      'X-RateLimit-Remaining': '0',
      'X-RateLimit-Backend': result.backend,
    });
    return false;
  }
  return true;
}

export function extractBearerToken(req: VercelRequest): string | null {
  const authHeader = req.headers.authorization;
  if (!authHeader || typeof authHeader !== 'string') return null;
  if (!authHeader.toLowerCase().startsWith('bearer ')) return null;
  const token = authHeader.slice(7).trim();
  return token || null;
}

export async function requireAuthenticatedUser(
  req: VercelRequest,
  res: VercelResponse,
  cfg: ServerConfig
): Promise<AuthenticatedUser | null> {
  const token = extractBearerToken(req);
  if (!token) {
    sendError(res, 401, 'Missing Bearer authentication token.');
    return null;
  }

  if (!isSupabaseServerConfigured(cfg)) {
    if (token === 'local-standalone-token') {
      return {
        id: 'local-standalone-user',
        email: 'analyst@vectalis.local',
        full_name: 'VECTALIS Analyst',
        avatar_url: '',
        access_token: token,
      };
    }
    sendError(res, 401, 'Invalid authentication token.');
    return null;
  }

  try {
    const sb = createClient(cfg.supabaseUrl, cfg.supabaseAnonKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const { data, error } = await sb.auth.getUser(token);
    if (error || !data.user || !data.user.email) {
      sendError(res, 401, 'Invalid or expired Supabase session token.');
      return null;
    }
    (req as unknown as { __authToken?: string }).__authToken = token;
    const meta = (data.user.user_metadata || {}) as Record<string, unknown>;
    return {
      id: data.user.id,
      email: data.user.email.toLowerCase(),
      full_name: String(meta.full_name || meta.name || ''),
      avatar_url: String(meta.avatar_url || meta.picture || ''),
      access_token: token,
    };
  } catch {
    sendError(res, 502, 'Unable to reach authentication service.');
    return null;
  }
}
