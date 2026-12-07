import type { VercelRequest, VercelResponse } from '@vercel/node';
import { createClient } from '@supabase/supabase-js';
import { z } from 'zod';
import { enforceRateLimit } from '../../../_lib/auth.js';
import { getServerConfig, isSupabaseServerConfigured } from '../../../_lib/config.js';
import { getClientIp, handlePreflight, parseJsonBody, sendError, sendJson } from '../../../_lib/http.js';

const BodySchema = z.object({
  access_token: z.string().min(10),
});

export default async function handler(req: VercelRequest, res: VercelResponse) {
  const cfg = getServerConfig();
  if (handlePreflight(req, res, cfg)) return;

  if (req.method !== 'POST') {
    sendError(res, 405, 'Method not allowed');
    return;
  }

  const allowed = await enforceRateLimit(res, cfg, 'auth', `oauth_supa:${getClientIp(req)}`);
  if (!allowed) return;

  if (!isSupabaseServerConfigured(cfg)) {
    sendError(res, 400, 'Supabase is not configured on this deployment.');
    return;
  }

  let accessToken = '';
  try {
    accessToken = BodySchema.parse(parseJsonBody(req, 32 * 1024)).access_token;
  } catch (err) {
    sendError(res, 400, err instanceof Error ? err.message : 'Invalid OAuth exchange request.');
    return;
  }

  const sb = createClient(cfg.supabaseUrl, cfg.supabaseAnonKey, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { headers: { Authorization: `Bearer ${accessToken}` } },
  });

  const { data: userData, error } = await sb.auth.getUser(accessToken);
  if (error || !userData.user || !userData.user.email) {
    sendError(res, 401, 'Invalid or expired Supabase OAuth token.');
    return;
  }

  const u = userData.user;
  const userEmail = u.email || '';
  const meta = (u.user_metadata || {}) as Record<string, unknown>;
  const fullName = String(meta.full_name || meta.name || '');
  const avatarUrl = String(meta.avatar_url || meta.picture || '');

  const { data: existing } = await sb.from('profiles').select('*').eq('id', u.id).limit(1);
  let profile = existing?.[0] as Record<string, unknown> | undefined;

  if (!profile) {
    const { data: created } = await sb
      .from('profiles')
      .upsert({
        id: u.id,
        email: userEmail.toLowerCase(),
        full_name: fullName,
        avatar_url: avatarUrl,
        theme: 'dark',
        allow_dataset_deletion: true,
      })
      .select('*')
      .limit(1);
    profile = created?.[0] as Record<string, unknown> | undefined;
  }

  sendJson(res, 200, {
    access_token: accessToken,
    token_type: 'bearer',
    user: {
      id: String(profile?.id || u.id),
      email: String(profile?.email || userEmail),
      full_name: String(profile?.full_name || fullName),
      avatar_url: String(profile?.avatar_url || avatarUrl),
      theme: profile?.theme === 'light' ? 'light' : 'dark',
      allow_dataset_deletion: profile?.allow_dataset_deletion !== false,
      created_at: String(profile?.created_at || new Date().toISOString()),
    },
  });
}
