import type { VercelRequest, VercelResponse } from '@vercel/node';
import { getTelemetrySummary } from '../../_lib/ai/orchestrator.js';
import { requireAuthenticatedUser } from '../../_lib/auth.js';
import { getServerConfig } from '../../_lib/config.js';
import { handlePreflight, sendError, sendJson } from '../../_lib/http.js';

export default async function handler(req: VercelRequest, res: VercelResponse) {
  const cfg = getServerConfig();
  if (handlePreflight(req, res, cfg)) return;

  if (req.method !== 'GET') {
    sendError(res, 405, 'Method not allowed');
    return;
  }

  const user = await requireAuthenticatedUser(req, res, cfg);
  if (!user) return;

  sendJson(res, 200, getTelemetrySummary());
}
