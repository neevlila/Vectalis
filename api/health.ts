import crypto from 'node:crypto';
import type { VercelRequest, VercelResponse } from '@vercel/node';
import { getServerConfig } from './_lib/config.js';
import { applySecurityHeaders, sendError, sendJson } from './_lib/http.js';

export default function handler(req: VercelRequest, res: VercelResponse) {
  const cfg = getServerConfig();
  applySecurityHeaders(req, res, cfg);

  if (req.method !== 'GET') {
    sendError(res, 405, 'Method not allowed');
    return;
  }

  if (cfg.healthCheckSecret) {
    const provided =
      (typeof req.headers['x-health-token'] === 'string' && req.headers['x-health-token'].trim()) || '';
    const expectedBuf = Buffer.from(cfg.healthCheckSecret, 'utf8');
    const providedBuf = Buffer.from(provided, 'utf8');
    const match =
      expectedBuf.length === providedBuf.length &&
      crypto.timingSafeEqual(expectedBuf, providedBuf);
    if (!match) {
      sendError(res, 401, 'Invalid health check authorization.');
      return;
    }
  }

  sendJson(res, 200, {
    status: 'ok',
    health: 'healthy',
    timestamp: new Date().toISOString(),
    version: '2.0.0',
  });
}
