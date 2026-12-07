import type { VercelRequest, VercelResponse } from '@vercel/node';
import { z } from 'zod';
import { callNvidiaChatCompletion } from '../../_lib/ai/providers.js';
import { enforceRateLimit, requireAuthenticatedUser } from '../../_lib/auth.js';
import { getServerConfig } from '../../_lib/config.js';
import { handlePreflight, parseJsonBody, sendError, sendJson } from '../../_lib/http.js';

const ImageBodySchema = z.object({
  image_base64: z.string().min(10).max(4_000_000),
  mime_type: z.enum(['image/png', 'image/jpeg', 'image/webp']).default('image/png'),
  question: z
    .string()
    .max(1000)
    .default('Summarize the key trends, peaks, and anomalies visible in this chart.'),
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

  const allowed = await enforceRateLimit(res, cfg, 'ai', `user:${user.id}`, 15, user.access_token);
  if (!allowed) return;

  if (!cfg.nvidiaSuperVlEnabled || !cfg.nvidiaSuperVlApiKey) {
    sendJson(res, 200, {
      supported: false,
      provider: 'nvidia_super_vl',
      model: cfg.nvidiaSuperVlModel,
      analysis: '',
      latency_ms: 0,
      error_type: 'disabled',
    });
    return;
  }

  let body: z.infer<typeof ImageBodySchema>;
  try {
    body = ImageBodySchema.parse(parseJsonBody(req, 4 * 1024 * 1024));
  } catch (err) {
    sendError(res, 400, err instanceof Error ? err.message : 'Invalid visual analysis payload.');
    return;
  }

  const dataUri = body.image_base64.startsWith('data:')
    ? body.image_base64
    : `data:${body.mime_type};base64,${body.image_base64}`;

  const outcome = await callNvidiaChatCompletion<string>({
    providerId: 'nvidia_super_vl',
    url: cfg.nvidiaSuperVlUrl,
    apiKey: cfg.nvidiaSuperVlApiKey,
    model: cfg.nvidiaSuperVlModel,
    messages: [
      {
        role: 'system',
        content:
          'You are a Business Intelligence visual analyst. Describe only trends, labels, values, and anomalies visibly shown in the chart or report screenshot.',
      },
      {
        role: 'user',
        content: [
          { type: 'text', text: body.question },
          { type: 'image_url', image_url: { url: dataUri } },
        ],
      },
    ],
    temperature: 0.2,
    maxTokens: 1024,
    timeoutMs: 35_000,
  });

  sendJson(res, 200, {
    supported: outcome.success,
    provider: outcome.provider,
    model: outcome.model,
    analysis: outcome.data || '',
    latency_ms: Math.round(outcome.latency_ms * 10) / 10,
    error_type: outcome.error_type ?? null,
  });
}
