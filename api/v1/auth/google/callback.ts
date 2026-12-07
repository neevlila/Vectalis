import type { VercelRequest, VercelResponse } from '@vercel/node';
import { createClient } from '@supabase/supabase-js';
import { getServerConfig, isSupabaseServerConfigured } from '../../../_lib/config.js';
import {
  exchangeGoogleAuthCode,
  resolveSafeFrontendOrigin,
  verifyOAuthStateToken,
} from '../../../_lib/googleOAuth.js';
import { applySecurityHeaders } from '../../../_lib/http.js';

function redirectWithError(res: VercelResponse, frontendBase: string, message: string): void {
  const params = new URLSearchParams({ error: message });
  res.redirect(302, `${frontendBase}/auth/callback?${params.toString()}`);
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  const cfg = getServerConfig();
  applySecurityHeaders(req, res, cfg);

  let frontendBase = cfg.frontendAppUrl;
  const stateParam = typeof req.query.state === 'string' ? req.query.state : '';
  const codeParam = typeof req.query.code === 'string' ? req.query.code : '';
  const errParam = typeof req.query.error === 'string' ? req.query.error : '';

  if (stateParam) {
    try {
      frontendBase = await verifyOAuthStateToken(stateParam, cfg);
    } catch {
      frontendBase = resolveSafeFrontendOrigin(cfg);
    }
  }

  if (errParam) {
    const msg =
      errParam === 'access_denied'
        ? 'Google sign-in was cancelled.'
        : `Google sign-in failed (${errParam}).`;
    redirectWithError(res, frontendBase, msg);
    return;
  }

  if (!codeParam || !stateParam) {
    redirectWithError(res, frontendBase, 'Missing Google OAuth authorization parameters.');
    return;
  }

  try {
    frontendBase = await verifyOAuthStateToken(stateParam, cfg);
    const hostHeader =
      (typeof req.headers['x-forwarded-host'] === 'string' && req.headers['x-forwarded-host']) ||
      (typeof req.headers.host === 'string' ? req.headers.host : undefined);

    const { email, fullName, idToken, avatarUrl } = await exchangeGoogleAuthCode(
      codeParam,
      cfg,
      hostHeader
    );

    if (!isSupabaseServerConfigured(cfg)) {
      redirectWithError(
        res,
        frontendBase,
        'Supabase URL and Anon Key must be configured on Vercel to complete Google sign-in.'
      );
      return;
    }

    const tokenResp = await fetch(
      `${cfg.supabaseUrl.replace(/\/+$/, '')}/auth/v1/token?grant_type=id_token`,
      {
        method: 'POST',
        headers: {
          apikey: cfg.supabaseAnonKey,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ provider: 'google', id_token: idToken }),
        signal: AbortSignal.timeout(12_000),
      }
    );

    if (!tokenResp.ok) {
      redirectWithError(
        res,
        frontendBase,
        'Supabase rejected the Google identity token. Verify Google provider client ID in Supabase Auth.'
      );
      return;
    }

    const tokenData = (await tokenResp.json()) as {
      access_token?: string;
      refresh_token?: string;
      user?: { id?: string; email?: string };
    };
    const supaToken = tokenData.access_token || '';
    const supaRefresh = tokenData.refresh_token || '';
    const uid = tokenData.user?.id || '';

    if (!supaToken || !uid) {
      redirectWithError(res, frontendBase, 'Supabase session exchange did not return a user session.');
      return;
    }

    // Ensure profile exists under the authenticated user's RLS scope
    const sb = createClient(cfg.supabaseUrl, cfg.supabaseAnonKey, {
      auth: { persistSession: false, autoRefreshToken: false },
      global: { headers: { Authorization: `Bearer ${supaToken}` } },
    });
    await sb
      .from('profiles')
      .upsert({
        id: uid,
        email: (tokenData.user?.email || email).toLowerCase(),
        full_name: fullName,
        avatar_url: avatarUrl,
      })
      .select('id');

    const fragParts = [`token=${encodeURIComponent(supaToken)}`];
    if (supaRefresh) {
      fragParts.push(`refresh_token=${encodeURIComponent(supaRefresh)}`);
    }
    res.redirect(302, `${frontendBase}/auth/callback#${fragParts.join('&')}`);
  } catch (err) {
    redirectWithError(
      res,
      frontendBase,
      err instanceof Error ? err.message : 'Unable to complete Google OAuth sign-in.'
    );
  }
}
