import type { VercelRequest, VercelResponse } from '@vercel/node';
import { z } from 'zod';
import { callNvidiaChatCompletion } from '../../_lib/ai/providers.js';
import { enforceRateLimit, requireAuthenticatedUser } from '../../_lib/auth.js';
import { getServerConfig } from '../../_lib/config.js';
import { handlePreflight, parseJsonBody, sendError, sendJson } from '../../_lib/http.js';

const ParseDocSchema = z.object({
  image_base64: z.string().min(10).max(4_000_000),
  mime_type: z.enum(['image/png', 'image/jpeg', 'image/webp']).default('image/png'),
  instruction: z
    .string()
    .max(800)
    .default('Extract all tables and structured key-value metrics as clean Markdown.'),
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

  if (!cfg.nvidiaParseEnabled || !cfg.nvidiaParseApiKey) {
    sendJson(res, 200, {
      used_provider: false,
      model: cfg.nvidiaParseModel,
      extracted_markdown: '',
      tables_detected: 0,
      latency_ms: 0,
      reason: 'disabled',
      warnings: ['Nemotron 3.5 Parse is disabled (NVIDIA_PARSE_ENABLED=false).'],
    });
    return;
  }

  let body: z.infer<typeof ParseDocSchema>;
  try {
    body = ParseDocSchema.parse(parseJsonBody(req, 4 * 1024 * 1024));
  } catch (err) {
    sendError(res, 400, err instanceof Error ? err.message : 'Invalid document parsing payload.');
    return;
  }

  const dataUri = body.image_base64.startsWith('data:')
    ? body.image_base64
    : `data:${body.mime_type};base64,${body.image_base64}`;

  const outcome = await callNvidiaChatCompletion<string>({
    providerId: 'nvidia_parse',
    url: cfg.nvidiaParseUrl,
    apiKey: cfg.nvidiaParseApiKey,
    model: cfg.nvidiaParseModel,
    messages: [
      {
        role: 'user',
        content: [
          { type: 'text', text: body.instruction },
          { type: 'image_url', image_url: { url: dataUri } },
        ],
      },
    ],
    temperature: 0.1,
    maxTokens: 2048,
    timeoutMs: 30_000,
  });

  const md = outcome.data || '';
  const tablesDetected = (md.match(/\|[-:\s|]+\|/g) || []).length;

  sendJson(res, 200, {
    used_provider: outcome.success,
    model: outcome.model,
    extracted_markdown: md,
    tables_detected: tablesDetected,
    latency_ms: Math.round(outcome.latency_ms * 10) / 10,
    reason: outcome.error_type ?? null,
    warnings: outcome.success ? [] : [`Document parser returned ${outcome.error_type || 'error'}`],
  });
}
