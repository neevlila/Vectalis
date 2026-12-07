import type { VercelRequest, VercelResponse } from '@vercel/node';
import { z } from 'zod';
import { answerOrEditWithAI } from '../../_lib/ai/orchestrator.js';
import { StructuredDashboardPlanSchema } from '../../_lib/ai/types.js';
import { enforceRateLimit, requireAuthenticatedUser } from '../../_lib/auth.js';
import { getServerConfig } from '../../_lib/config.js';
import { handlePreflight, parseJsonBody, sendError, sendJson } from '../../_lib/http.js';

const AskBodySchema = z.object({
  dashboard_id: z.string().min(1),
  question: z.string().min(2).max(1500),
  columns: z
    .array(
      z.object({
        name: z.string(),
        dtype: z.string(),
        semantic_type: z.enum(['numeric', 'categorical', 'datetime', 'boolean']),
      })
    )
    .max(200)
    .default([]),
  current_spec: StructuredDashboardPlanSchema,
  payload: z.object({
    kpis: z.array(
      z.object({
        id: z.string(),
        title: z.string(),
        value: z.number().nullable(),
        formatted_value: z.string(),
        delta_pct: z.number().nullable().optional(),
        delta_label: z.string().nullable().optional(),
      })
    ),
    charts: z.array(
      z.object({
        id: z.string(),
        title: z.string(),
        categories: z.array(z.string()),
        series: z.array(z.object({ name: z.string(), data: z.array(z.unknown()) })),
      })
    ),
    filter_options: z.array(
      z.object({
        column: z.string(),
        values: z.array(z.unknown()),
      })
    ),
    filtered_row_count: z.number(),
    total_row_count: z.number(),
    executive_summary: z.string(),
  }),
  insights: z
    .object({
      key_findings: z.array(z.string()),
    })
    .default({ key_findings: [] }),
  history: z
    .array(z.object({ role: z.string(), content: z.string() }))
    .max(20)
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

  let body: z.infer<typeof AskBodySchema>;
  try {
    const raw = parseJsonBody(req, 512 * 1024);
    body = AskBodySchema.parse(raw);
  } catch (err) {
    sendError(res, 400, err instanceof Error ? err.message : 'Invalid conversational analytics payload.');
    return;
  }

  const result = await answerOrEditWithAI({
    cfg,
    question: body.question,
    columns: body.columns,
    currentSpec: body.current_spec,
    payload: body.payload,
    insights: body.insights,
    history: body.history,
  });

  sendJson(res, 200, result);
}
