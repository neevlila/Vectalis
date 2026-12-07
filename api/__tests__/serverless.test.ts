import test from 'node:test';
import assert from 'node:assert/strict';
import healthHandler from '../health.js';
import capabilitiesHandler from '../v1/system/capabilities.js';
import aiDashboardHandler from '../v1/ai/dashboard.js';
import aiAskHandler from '../v1/ai/ask.js';
import googleLoginHandler from '../v1/auth/google/login.js';
import { createOAuthStateToken, verifyOAuthStateToken } from '../_lib/googleOAuth.js';
import { getServerConfig } from '../_lib/config.js';

function createMockReqRes(options: {
  method?: string;
  headers?: Record<string, string>;
  query?: Record<string, string>;
  body?: unknown;
} = {}) {
  const headersSent: Record<string, string> = {};
  let statusCode = 200;
  let jsonPayload: unknown = null;
  let ended = false;
  let redirectUrl = '';

  const req = {
    method: options.method || 'GET',
    headers: options.headers || {},
    query: options.query || {},
    body: options.body,
    socket: { remoteAddress: '127.0.0.1' },
  } as unknown as Parameters<typeof healthHandler>[0];

  const res = {
    setHeader(key: string, val: string) {
      headersSent[key] = val;
      return this;
    },
    status(code: number) {
      statusCode = code;
      return this;
    },
    json(data: unknown) {
      jsonPayload = data;
      ended = true;
      return this;
    },
    end() {
      ended = true;
      return this;
    },
    redirect(code: number, url: string) {
      statusCode = code;
      redirectUrl = url;
      ended = true;
    },
  } as unknown as Parameters<typeof healthHandler>[1];

  return {
    req,
    res,
    result: () => ({ statusCode, headersSent, jsonPayload, ended, redirectUrl }),
  };
}

test('GET /api/health returns minimal healthy payload without exposing secrets', () => {
  const { req, res, result } = createMockReqRes({ method: 'GET' });
  healthHandler(req, res);
  const out = result();
  assert.equal(out.statusCode, 200);
  const payload = out.jsonPayload as Record<string, unknown>;
  assert.equal(payload.status, 'ok');
  assert.equal(payload.health, 'healthy');
  assert.equal('env' in payload, false);
  assert.equal(out.headersSent['X-Content-Type-Options'], 'nosniff');
});

test('GET /api/v1/system/capabilities never leaks API keys and reports storage/limits', () => {
  const { req, res, result } = createMockReqRes({ method: 'GET' });
  capabilitiesHandler(req, res);
  const out = result();
  assert.equal(out.statusCode, 200);
  const text = JSON.stringify(out.jsonPayload);
  assert.equal(text.includes('AIza'), false);
  assert.equal(text.includes('nvapi-'), false);
  assert.equal(text.includes('GOCSPX'), false);
  const body = out.jsonPayload as Record<string, unknown>;
  assert.equal(body.max_upload_size_mb, 10);
  assert.equal(body.worker_enabled, false);
});

test('POST /api/v1/ai/dashboard enforces authentication & plans deterministic dashboard cleanly', async () => {
  const unauth = createMockReqRes({ method: 'POST', body: {} });
  await aiDashboardHandler(unauth.req, unauth.res);
  assert.equal(unauth.result().statusCode, 401);

  const prevUrl = process.env.SUPABASE_URL;
  const prevKey = process.env.SUPABASE_ANON_KEY;
  process.env.SUPABASE_URL = '';
  process.env.SUPABASE_ANON_KEY = '';
  try {
    const auth = createMockReqRes({
      method: 'POST',
      headers: { authorization: 'Bearer local-standalone-token' },
      body: {
        dataset_id: 'ds-1',
        prompt: 'Analyze monthly sales and region breakdown',
        columns: [
          { name: 'order_date', dtype: 'datetime64[ns]', semantic_type: 'datetime' },
          { name: 'region', dtype: 'object', semantic_type: 'categorical' },
          { name: 'revenue', dtype: 'float64', semantic_type: 'numeric' },
        ],
      },
    });
    await aiDashboardHandler(auth.req, auth.res);
    const out = auth.result();
    assert.equal(out.statusCode, 200);
    const data = out.jsonPayload as { spec: { kpis: unknown[]; charts: unknown[] }; ai_mode: string };
    assert.ok(data.spec.kpis.length >= 1);
    assert.ok(data.spec.charts.length >= 2);
  } finally {
    process.env.SUPABASE_URL = prevUrl;
    process.env.SUPABASE_ANON_KEY = prevKey;
  }
});

test('POST /api/v1/ai/ask answers Q&A and supports deterministic dashboard patch edits', async () => {
  const prevUrl = process.env.SUPABASE_URL;
  const prevKey = process.env.SUPABASE_ANON_KEY;
  process.env.SUPABASE_URL = '';
  process.env.SUPABASE_ANON_KEY = '';
  try {
    const askEdit = createMockReqRes({
      method: 'POST',
      headers: { authorization: 'Bearer local-standalone-token' },
      body: {
        dashboard_id: 'd1',
        question: 'Change the first chart to a pie chart',
        columns: [
          { name: 'region', dtype: 'object', semantic_type: 'categorical' },
          { name: 'revenue', dtype: 'float64', semantic_type: 'numeric' },
        ],
        current_spec: {
          title: 'Sales',
          description: '',
          filter_columns: ['region'],
          kpis: [],
          charts: [
            {
              id: 'c1',
              title: 'Revenue by Region',
              chart_type: 'bar',
              x_column: 'region',
              y_column: 'revenue',
              aggregation: 'sum',
            },
          ],
          active_filters: [],
        },
        payload: {
          kpis: [{ id: 'k1', title: 'Total Revenue', value: 5000, formatted_value: '$5,000.00' }],
          charts: [],
          filter_options: [],
          filtered_row_count: 6,
          total_row_count: 6,
          executive_summary: 'Total Revenue: $5,000.00',
        },
        insights: { key_findings: ['West leads revenue'] },
      },
    });
    await aiAskHandler(askEdit.req, askEdit.res);
    const out = askEdit.result();
    assert.equal(out.statusCode, 200);
    const data = out.jsonPayload as { intent: string; updated_spec?: { charts: { chart_type: string }[] } };
    assert.equal(data.intent, 'modify_dashboard');
    assert.equal(data.updated_spec?.charts[0].chart_type, 'pie');
  } finally {
    process.env.SUPABASE_URL = prevUrl;
    process.env.SUPABASE_ANON_KEY = prevKey;
  }
});

test('Google OAuth state JWT signs & rejects untrusted origins', async () => {
  const cfg = getServerConfig('https://vectalis.vercel.app');
  cfg.allowedOrigins = ['https://vectalis.vercel.app'];
  cfg.frontendAppUrl = 'https://vectalis.vercel.app';
  cfg.googleOauthClientSecret = 'unit-test-secret';

  const token = await createOAuthStateToken(cfg, 'https://vectalis.vercel.app');
  const verified = await verifyOAuthStateToken(token, cfg);
  assert.equal(verified, 'https://vectalis.vercel.app');

  const forged = await createOAuthStateToken(cfg, 'https://evil.example.com');
  const clamped = await verifyOAuthStateToken(forged, cfg);
  assert.equal(clamped, 'https://vectalis.vercel.app');

  // Calling /api/v1/auth/google/login without config returns clean 501
  const { req, res, result } = createMockReqRes({ method: 'GET' });
  await googleLoginHandler(req, res);
  assert.ok([200, 501].includes(result().statusCode));
});
