import type { VercelRequest, VercelResponse } from '@vercel/node';
import { enforceRateLimit } from '../../../_lib/auth.js';
import { getServerConfig } from '../../../_lib/config.js';
import { buildGoogleAuthorizeUrl } from '../../../_lib/googleOAuth.js';
import { getClientIp, handlePreflight, sendError, sendJson } from '../../../_lib/http.js';

export default async function handler(req: VercelRequest, res: VercelResponse) {
  const originHint =
    (typeof req.query.frontend_origin === 'string' && req.query.frontend_origin) ||
    (typeof req.headers.origin === 'string' ? req.headers.origin : undefined);

  const cfg = getServerConfig(originHint);
  if (handlePreflight(req, res, cfg)) return;

  if (req.method !== 'GET') {
    sendError(res, 405, 'Method not allowed');
    return;
  }

  const allowed = await enforceRateLimit(res, cfg, 'auth', `oauth:${getClientIp(req)}`);
  if (!allowed) return;

  try {
    const hostHeader =
      (typeof req.headers['x-forwarded-host'] === 'string' && req.headers['x-forwarded-host']) ||
      (typeof req.headers.host === 'string' ? req.headers.host : undefined);
    const authUrl = await buildGoogleAuthorizeUrl(cfg, hostHeader, originHint);
    sendJson(res, 200, { auth_url: authUrl });
  } catch (err) {
    sendError(
      res,
      501,
      err instanceof Error ? err.message : 'Google OAuth is not configured on the server.'
    );
  }
}
