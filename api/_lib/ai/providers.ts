import type { z } from 'zod';
import type { ServerConfig } from '../config.js';
import {
  ConversationalActionSchema,
  type ProviderCallOutcome,
  StructuredDashboardPlanSchema,
} from './types.js';

function extractJsonObject(rawText: string): string {
  const cleaned = rawText.replace(/<think>[\s\S]*?<\/think>/g, '').trim();
  const fenceMatch = /```(?:json)?\s*(\{[\s\S]*?\})\s*```/.exec(cleaned);
  if (fenceMatch) return fenceMatch[1];
  const start = cleaned.indexOf('{');
  const end = cleaned.lastIndexOf('}');
  if (start !== -1 && end > start) return cleaned.slice(start, end + 1);
  return cleaned;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

const GEMINI_DASHBOARD_SCHEMA = {
  type: 'OBJECT',
  required: ['title', 'kpis', 'charts'],
  properties: {
    title: { type: 'STRING' },
    description: { type: 'STRING' },
    date_column: { type: 'STRING', nullable: true },
    filter_columns: { type: 'ARRAY', items: { type: 'STRING' } },
    kpis: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        required: ['id', 'title', 'column', 'aggregation', 'format'],
        properties: {
          id: { type: 'STRING' },
          title: { type: 'STRING' },
          column: { type: 'STRING' },
          aggregation: { type: 'STRING', enum: ['sum', 'avg', 'min', 'max', 'count', 'count_distinct', 'median'] },
          format: { type: 'STRING', enum: ['number', 'currency', 'percent'] },
          comparison_date_column: { type: 'STRING', nullable: true },
        },
      },
    },
    charts: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        required: ['id', 'title', 'chart_type', 'x_column', 'aggregation'],
        properties: {
          id: { type: 'STRING' },
          title: { type: 'STRING' },
          chart_type: {
            type: 'STRING',
            enum: ['bar', 'line', 'area', 'pie', 'donut', 'scatter', 'histogram', 'table'],
          },
          x_column: { type: 'STRING' },
          y_column: { type: 'STRING', nullable: true },
          aggregation: { type: 'STRING', enum: ['sum', 'avg', 'min', 'max', 'count', 'count_distinct', 'median'] },
          time_grain: { type: 'STRING', enum: ['day', 'week', 'month', 'quarter', 'year'], nullable: true },
          sort_by: { type: 'STRING', enum: ['value', 'label'] },
          sort_order: { type: 'STRING', enum: ['desc', 'asc'] },
          limit: { type: 'INTEGER' },
          bins: { type: 'INTEGER' },
          width: { type: 'INTEGER' },
          description: { type: 'STRING' },
        },
      },
    },
  },
};

const GEMINI_CONVERSATIONAL_SCHEMA = {
  type: 'OBJECT',
  required: ['intent', 'answer'],
  properties: {
    intent: { type: 'STRING', enum: ['qa', 'modify_dashboard'] },
    answer: { type: 'STRING' },
    update_charts: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        required: ['target_chart_id'],
        properties: {
          target_chart_id: { type: 'STRING' },
          chart_type: { type: 'STRING', nullable: true },
          title: { type: 'STRING', nullable: true },
          x_column: { type: 'STRING', nullable: true },
          y_column: { type: 'STRING', nullable: true },
          limit: { type: 'INTEGER', nullable: true },
          width: { type: 'INTEGER', nullable: true },
        },
      },
    },
    add_charts: GEMINI_DASHBOARD_SCHEMA.properties.charts,
    remove_chart_ids: { type: 'ARRAY', items: { type: 'STRING' } },
    add_kpis: GEMINI_DASHBOARD_SCHEMA.properties.kpis,
  },
};

export async function callGeminiStructured<T>(
  cfg: ServerConfig,
  systemPrompt: string,
  userPrompt: string,
  mode: 'dashboard' | 'conversational',
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  schema: z.ZodType<T, any, any>
): Promise<ProviderCallOutcome<T>> {
  if (!cfg.geminiApiKey) {
    return {
      provider: 'gemini',
      model: cfg.geminiModel,
      success: false,
      latency_ms: 0,
      error_type: 'not_configured',
    };
  }

  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(cfg.geminiModel)}:generateContent`;
  const t0 = performance.now();
  let lastErr = 'unknown_error';

  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const resp = await fetch(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': cfg.geminiApiKey,
        },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: systemPrompt }] },
          contents: [{ role: 'user', parts: [{ text: userPrompt }] }],
          generationConfig: {
            responseMimeType: 'application/json',
            responseSchema: mode === 'dashboard' ? GEMINI_DASHBOARD_SCHEMA : GEMINI_CONVERSATIONAL_SCHEMA,
            temperature: 0.2,
            maxOutputTokens: 4096,
          },
        }),
        signal: AbortSignal.timeout(25_000),
      });

      if (resp.status === 429 || resp.status >= 500) {
        lastErr = resp.status === 429 ? 'rate_limited' : `http_${resp.status}`;
        await sleep(500 * (attempt + 1));
        continue;
      }
      if (!resp.ok) {
        return {
          provider: 'gemini',
          model: cfg.geminiModel,
          success: false,
          latency_ms: performance.now() - t0,
          error_type: `http_${resp.status}`,
        };
      }

      const jsonBody = (await resp.json()) as {
        candidates?: { content?: { parts?: { text?: string }[] } }[];
        usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number };
      };
      const rawText = jsonBody.candidates?.[0]?.content?.parts?.[0]?.text || '';
      const parsed = schema.parse(JSON.parse(extractJsonObject(rawText)));

      return {
        provider: 'gemini',
        model: cfg.geminiModel,
        success: true,
        latency_ms: performance.now() - t0,
        prompt_tokens: jsonBody.usageMetadata?.promptTokenCount ?? null,
        completion_tokens: jsonBody.usageMetadata?.candidatesTokenCount ?? null,
        data: parsed,
      };
    } catch (err) {
      lastErr = err instanceof Error ? err.name : 'request_error';
      await sleep(400 * (attempt + 1));
    }
  }

  return {
    provider: 'gemini',
    model: cfg.geminiModel,
    success: false,
    latency_ms: performance.now() - t0,
    error_type: lastErr,
  };
}

export async function callNvidiaChatCompletion<T>(params: {
  providerId: string;
  url: string;
  apiKey: string;
  model: string;
  messages: { role: string; content: unknown }[];
  temperature?: number;
  maxTokens?: number;
  timeoutMs?: number;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  schema?: z.ZodType<T, any, any>;
  extraPayload?: Record<string, unknown>;
}): Promise<ProviderCallOutcome<T>> {
  const {
    providerId,
    url,
    apiKey,
    model,
    messages,
    temperature = 0.2,
    maxTokens = 2048,
    timeoutMs = 25_000,
    schema,
    extraPayload,
  } = params;

  if (!apiKey) {
    return {
      provider: providerId,
      model,
      success: false,
      latency_ms: 0,
      error_type: 'not_configured',
    };
  }

  const t0 = performance.now();
  let lastErr = 'unknown_error';

  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const body: Record<string, unknown> = {
        model,
        messages,
        temperature,
        top_p: 0.95,
        max_tokens: maxTokens,
        stream: false,
        ...(extraPayload || {}),
      };

      const resp = await fetch(url, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(timeoutMs),
      });

      if (resp.status === 429 || resp.status >= 500) {
        lastErr = resp.status === 429 ? 'rate_limited' : `http_${resp.status}`;
        await sleep(500 * (attempt + 1));
        continue;
      }
      if (!resp.ok) {
        return {
          provider: providerId,
          model,
          success: false,
          latency_ms: performance.now() - t0,
          error_type: `http_${resp.status}`,
        };
      }

      const payload = (await resp.json()) as {
        choices?: { message?: { content?: string } }[];
        usage?: { prompt_tokens?: number; completion_tokens?: number };
      };
      const rawContent = payload.choices?.[0]?.message?.content?.trim() || '';
      if (!rawContent) {
        lastErr = 'empty_content';
        continue;
      }

      const data = schema ? schema.parse(JSON.parse(extractJsonObject(rawContent))) : (rawContent as T);
      return {
        provider: providerId,
        model,
        success: true,
        latency_ms: performance.now() - t0,
        prompt_tokens: payload.usage?.prompt_tokens ?? null,
        completion_tokens: payload.usage?.completion_tokens ?? null,
        data,
      };
    } catch (err) {
      lastErr = err instanceof Error && err.name === 'TimeoutError' ? 'timeout' : 'validation_error';
      await sleep(400 * (attempt + 1));
    }
  }

  return {
    provider: providerId,
    model,
    success: false,
    latency_ms: performance.now() - t0,
    error_type: lastErr,
  };
}

export async function callNvidiaEmbedRetrieve(
  cfg: ServerConfig,
  query: string,
  passages: string[],
  topK = 12
): Promise<{ passages: string[]; embedded: boolean }> {
  if (!cfg.nvidiaEmbedEnabled || !cfg.nvidiaEmbedApiKey || passages.length === 0) {
    return { passages: passages.slice(0, topK), embedded: false };
  }

  const embedTexts = async (texts: string[], inputType: 'passage' | 'query') => {
    const resp = await fetch(cfg.nvidiaEmbedUrl, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${cfg.nvidiaEmbedApiKey}`,
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify({
        model: cfg.nvidiaEmbedModel,
        input: texts.map((t) => t.slice(0, 1500)),
        encoding_format: 'float',
        modality: 'text',
        input_type: inputType,
        truncate: 'END',
      }),
      signal: AbortSignal.timeout(10_000),
    });
    if (!resp.ok) return null;
    const body = (await resp.json()) as { data?: { index: number; embedding: number[] }[] };
    if (!Array.isArray(body.data) || body.data.length !== texts.length) return null;
    return [...body.data].sort((a, b) => a.index - b.index).map((d) => d.embedding);
  };

  try {
    const capped = passages.slice(0, 32);
    const [pVecs, qVecs] = await Promise.all([
      embedTexts(capped, 'passage'),
      embedTexts([query.slice(0, 1000)], 'query'),
    ]);
    if (!pVecs || !qVecs?.[0]) return { passages: passages.slice(0, topK), embedded: false };
    const qv = qVecs[0];
    const cosine = (a: number[], b: number[]) => {
      let dot = 0;
      let na = 0;
      let nb = 0;
      for (let i = 0; i < Math.min(a.length, b.length); i += 1) {
        dot += a[i] * b[i];
        na += a[i] * a[i];
        nb += b[i] * b[i];
      }
      const denom = Math.sqrt(na) * Math.sqrt(nb);
      return denom > 0 ? dot / denom : 0;
    };
    const scored = capped
      .map((text, idx) => ({ text, score: cosine(qv, pVecs[idx]) }))
      .sort((a, b) => b.score - a.score)
      .slice(0, topK)
      .map((x) => x.text);
    return { passages: scored, embedded: true };
  } catch {
    return { passages: passages.slice(0, topK), embedded: false };
  }
}

export async function callNvidiaRerank(
  cfg: ServerConfig,
  query: string,
  passages: string[],
  topK = 6
): Promise<{ passages: string[]; reranked: boolean }> {
  if (!cfg.nvidiaRerankEnabled || !cfg.nvidiaRerankApiKey || passages.length === 0) {
    return { passages: passages.slice(0, topK), reranked: false };
  }
  try {
    const resp = await fetch(cfg.nvidiaRerankUrl, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${cfg.nvidiaRerankApiKey}`,
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify({
        model: cfg.nvidiaRerankModel,
        query: { text: query.slice(0, 1000) },
        passages: passages.slice(0, 32).map((p) => ({ text: p.slice(0, 2000) })),
      }),
      signal: AbortSignal.timeout(8_000),
    });
    if (!resp.ok) return { passages: passages.slice(0, topK), reranked: false };
    const payload = (await resp.json()) as {
      rankings?: { index: number; logit?: number; relevance_score?: number; score?: number }[];
      results?: { index: number; logit?: number; relevance_score?: number; score?: number }[];
    };
    const items = payload.rankings || payload.results;
    if (!Array.isArray(items) || items.length === 0) {
      return { passages: passages.slice(0, topK), reranked: false };
    }
    const ordered = [...items]
      .filter((x) => Number.isInteger(x.index) && x.index >= 0 && x.index < passages.length)
      .sort(
        (a, b) =>
          (b.logit ?? b.relevance_score ?? b.score ?? 0) -
          (a.logit ?? a.relevance_score ?? a.score ?? 0)
      )
      .slice(0, topK)
      .map((x) => passages[x.index]);
    return { passages: ordered.length > 0 ? ordered : passages.slice(0, topK), reranked: ordered.length > 0 };
  } catch {
    return { passages: passages.slice(0, topK), reranked: false };
  }
}

export { StructuredDashboardPlanSchema, ConversationalActionSchema };
