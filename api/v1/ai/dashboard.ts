import type { VercelRequest, VercelResponse } from '@vercel/node';
import { z } from 'zod';
import { planDashboardWithAI } from '../../_lib/ai/orchestrator.js';
import { enforceRateLimit, requireAuthenticatedUser } from '../../_lib/auth.js';
import { getServerConfig } from '../../_lib/config.js';
import { handlePreflight, parseJsonBody, sendError, sendJson } from '../../_lib/http.js';

const DashboardPlanBodySchema = z.object({
  dataset_id: z.string().min(1),
  prompt: z.string().min(2).max(1000),
  columns: z
    .array(
      z.object({
        name: z.string(),
        dtype: z.string(),
        semantic_type: z.enum(['numeric', 'categorical', 'datetime', 'boolean']),
        non_null_count: z.number().optional(),
        null_count: z.number().optional(),
        null_percentage: z.number().optional(),
        unique_count: z.number().optional(),
        sample_values: z.array(z.unknown()).optional(),
      })
    )
    .min(1)
    .max(200),
  quality: z
    .object({
      completeness_score: z.number().optional(),
      total_missing_cells: z.number().optional(),
      duplicate_rows: z.number().optional(),
    })
    .optional(),
});

export default async function handler(req: VercelRequest, res: VercelResponse) {
  const cfg = getServerConfig();
  if (handlePreflight(req, res, cfg)) return;

  if (req.method !== 'POST') {
    sendError(res, 405, 'Method not allowed');
    return;
  }

  const user = await requireAuthenticatedUser(req, res, cfg);
  if (!user) return;

  const allowed = await enforceRateLimit(res, cfg, 'ai', `user:${user.id}`, undefined, user.access_token);
  if (!allowed) return;

  let body: z.infer<typeof DashboardPlanBodySchema>;
  try {
    const raw = parseJsonBody(req, 256 * 1024);
    body = DashboardPlanBodySchema.parse(raw);
  } catch (err) {
    sendError(res, 400, err instanceof Error ? err.message : 'Invalid dashboard generation payload.');
    return;
  }

  const { spec, ai_mode } = await planDashboardWithAI(cfg, body.prompt, body.columns, body.quality);
  sendJson(res, 200, { spec, ai_mode });
}
