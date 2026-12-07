export type AIPrimaryProvider = 'gemini' | 'nvidia_bolt';
export type AIFallbackProvider = 'nvidia_bolt' | 'gemini' | 'none';

export interface ServerConfig {
  appEnv: string;
  frontendAppUrl: string;
  allowedOrigins: string[];
  maxUploadSizeMb: number;
  maxDatasetRows: number;
  healthCheckSecret: string;

  // Auth & OAuth
  localJwtSecret: string;
  supabaseUrl: string;
  supabaseAnonKey: string;
  supabaseServiceRoleKey: string;
  supabaseJwtSecret: string;
  googleOauthClientId: string;
  googleOauthClientSecret: string;
  googleOauthRedirectUri: string;
  supabaseGoogleOauthEnabled: boolean;

  // AI Routing
  aiPrimaryProvider: AIPrimaryProvider;
  aiFallbackProvider: AIFallbackProvider;
  aiFallbackEnabled: boolean;

  // Gemini
  geminiApiKey: string;
  geminiModel: string;

  // NVIDIA NIM
  nvidiaSharedApiKey: string;
  nvidiaBoltEnabled: boolean;
  nvidiaBoltModel: string;
  nvidiaBoltUrl: string;
  nvidiaBoltApiKey: string;

  nvidiaLightningEnabled: boolean;
  nvidiaLightningModel: string;
  nvidiaLightningUrl: string;
  nvidiaLightningApiKey: string;

  nvidiaSuperVlEnabled: boolean;
  nvidiaSuperVlModel: string;
  nvidiaSuperVlUrl: string;
  nvidiaSuperVlApiKey: string;

  nvidiaEmbedEnabled: boolean;
  nvidiaEmbedModel: string;
  nvidiaEmbedUrl: string;
  nvidiaEmbedApiKey: string;

  nvidiaRerankEnabled: boolean;
  nvidiaRerankModel: string;
  nvidiaRerankUrl: string;
  nvidiaRerankApiKey: string;

  nvidiaParseEnabled: boolean;
  nvidiaParseModel: string;
  nvidiaParseUrl: string;
  nvidiaParseApiKey: string;

  kumoTabularEnabled: boolean;
  kumoApiKey: string;
  kumoApiUrl: string;

  // Rate limiting
  rateLimitEnabled: boolean;
  rateLimitWindowSeconds: number;
  rateLimitGeneral: number;
  rateLimitAuth: number;
  rateLimitAi: number;
}

function envStr(name: string, fallback = ''): string {
  return (process.env[name] ?? fallback).trim();
}

function envBool(name: string, fallback = false): boolean {
  const raw = envStr(name);
  if (!raw) return fallback;
  return ['1', 'true', 'yes', 'on'].includes(raw.toLowerCase());
}

function envInt(name: string, fallback: number, min: number, max: number): number {
  const parsed = Number.parseInt(envStr(name), 10);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.max(min, Math.min(parsed, max));
}

export function getServerConfig(requestOrigin?: string): ServerConfig {
  const vercelUrl = envStr('VERCEL_URL');
  const defaultFrontend =
    envStr('FRONTEND_APP_URL') ||
    (vercelUrl ? `https://${vercelUrl}` : 'http://localhost:5173');

  const rawOrigins = envStr('ALLOWED_ORIGINS', defaultFrontend);
  const allowedOrigins = rawOrigins
    .split(',')
    .map((o) => o.trim().replace(/\/+$/, ''))
    .filter(Boolean);

  if (vercelUrl) {
    const httpsVercel = `https://${vercelUrl}`;
    if (!allowedOrigins.includes(httpsVercel)) allowedOrigins.push(httpsVercel);
  }
  const prodUrl = envStr('VERCEL_PROJECT_PRODUCTION_URL');
  if (prodUrl) {
    const httpsProd = `https://${prodUrl}`;
    if (!allowedOrigins.includes(httpsProd)) allowedOrigins.push(httpsProd);
  }
  if (requestOrigin) {
    const norm = requestOrigin.trim().replace(/\/+$/, '');
    if (norm && allowedOrigins.length === 0) allowedOrigins.push(norm);
  }

  const sharedNv = envStr('NVIDIA_API_KEY');
  const primaryRaw = envStr('AI_PRIMARY_PROVIDER', 'gemini');
  const fallbackRaw = envStr('AI_FALLBACK_PROVIDER', 'nvidia_bolt');

  return {
    appEnv: envStr('APP_ENV', envStr('VERCEL_ENV', 'production')),
    frontendAppUrl: defaultFrontend.replace(/\/+$/, ''),
    allowedOrigins,
    maxUploadSizeMb: envInt('MAX_UPLOAD_SIZE_MB', 10, 1, 100),
    maxDatasetRows: envInt('MAX_DATASET_ROWS', 100_000, 100, 1_000_000),
    healthCheckSecret: envStr('HEALTH_CHECK_SECRET'),

    localJwtSecret: envStr('LOCAL_JWT_SECRET'),
    supabaseUrl: envStr('SUPABASE_URL') || envStr('VITE_SUPABASE_URL'),
    supabaseAnonKey: envStr('SUPABASE_ANON_KEY') || envStr('VITE_SUPABASE_ANON_KEY'),
    supabaseServiceRoleKey: envStr('SUPABASE_SERVICE_ROLE_KEY'),
    supabaseJwtSecret: envStr('SUPABASE_JWT_SECRET'),
    googleOauthClientId: envStr('GOOGLE_OAUTH_CLIENT_ID'),
    googleOauthClientSecret: envStr('GOOGLE_OAUTH_CLIENT_SECRET'),
    googleOauthRedirectUri: envStr('GOOGLE_OAUTH_REDIRECT_URI'),
    supabaseGoogleOauthEnabled: envBool('SUPABASE_GOOGLE_OAUTH_ENABLED', false),

    aiPrimaryProvider: primaryRaw === 'nvidia_bolt' ? 'nvidia_bolt' : 'gemini',
    aiFallbackProvider:
      fallbackRaw === 'gemini' || fallbackRaw === 'none' ? fallbackRaw : 'nvidia_bolt',
    aiFallbackEnabled: envBool('AI_FALLBACK_ENABLED', true),

    geminiApiKey: envStr('GEMINI_API_KEY'),
    geminiModel: envStr('GEMINI_MODEL', 'gemini-2.5-flash'),

    nvidiaSharedApiKey: sharedNv,
    nvidiaBoltEnabled: envBool('NVIDIA_BOLT_ENABLED', Boolean(envStr('NVIDIA_BOLT_API_KEY') || sharedNv)),
    nvidiaBoltModel: envStr('NVIDIA_BOLT_MODEL', 'nvidia/nemotron-3.5-bolt-e4b'),
    nvidiaBoltUrl: envStr('NVIDIA_BOLT_URL', 'https://integrate.api.nvidia.com/v1/chat/completions'),
    nvidiaBoltApiKey: envStr('NVIDIA_BOLT_API_KEY') || sharedNv,

    nvidiaLightningEnabled: envBool('NVIDIA_LIGHTNING_ENABLED', false),
    nvidiaLightningModel: envStr('NVIDIA_LIGHTNING_MODEL', 'nvidia/nemotron-3.5-lightning-30b-a3b'),
    nvidiaLightningUrl: envStr('NVIDIA_LIGHTNING_URL', 'https://integrate.api.nvidia.com/v1/chat/completions'),
    nvidiaLightningApiKey: envStr('NVIDIA_LIGHTNING_API_KEY') || sharedNv,

    nvidiaSuperVlEnabled: envBool('NVIDIA_SUPER_VL_ENABLED', false),
    nvidiaSuperVlModel: envStr('NVIDIA_SUPER_VL_MODEL', 'nvidia/nemotron-3.5-super-vl-120b-a12b'),
    nvidiaSuperVlUrl: envStr('NVIDIA_SUPER_VL_URL', 'https://integrate.api.nvidia.com/v1/chat/completions'),
    nvidiaSuperVlApiKey: envStr('NVIDIA_SUPER_VL_API_KEY') || sharedNv,

    nvidiaEmbedEnabled: envBool('NVIDIA_EMBED_ENABLED', false),
    nvidiaEmbedModel: envStr('NVIDIA_EMBED_MODEL', 'nvidia/nemotron-3.5-embed-1b'),
    nvidiaEmbedUrl: envStr('NVIDIA_EMBED_URL', 'https://integrate.api.nvidia.com/v1/embeddings'),
    nvidiaEmbedApiKey: envStr('NVIDIA_EMBED_API_KEY') || sharedNv,

    nvidiaRerankEnabled: envBool('NVIDIA_RERANK_ENABLED', false),
    nvidiaRerankModel: envStr('NVIDIA_RERANK_MODEL', 'nvidia/nemotron-3.5-rerank-1b'),
    nvidiaRerankUrl: envStr(
      'NVIDIA_RERANK_URL',
      'https://ai.api.nvidia.com/v1/retrieval/nvidia/nemotron-3.5-rerank-1b/reranking'
    ),
    nvidiaRerankApiKey: envStr('NVIDIA_RERANK_API_KEY') || sharedNv,

    nvidiaParseEnabled: envBool('NVIDIA_PARSE_ENABLED', false),
    nvidiaParseModel: envStr('NVIDIA_PARSE_MODEL', 'nvidia/nemotron-3.5-parse'),
    nvidiaParseUrl: envStr('NVIDIA_PARSE_URL', 'https://integrate.api.nvidia.com/v1/chat/completions'),
    nvidiaParseApiKey: envStr('NVIDIA_PARSE_API_KEY') || sharedNv,

    kumoTabularEnabled: envBool('KUMO_TABULAR_ENABLED', false),
    kumoApiKey: envStr('KUMO_API_KEY'),
    kumoApiUrl: envStr('KUMO_API_URL'),

    rateLimitEnabled: envBool('RATE_LIMIT_ENABLED', true),
    rateLimitWindowSeconds: envInt('RATE_LIMIT_WINDOW_SECONDS', 60, 10, 3600),
    rateLimitGeneral: envInt('RATE_LIMIT_GENERAL', 120, 10, 10000),
    rateLimitAuth: envInt('RATE_LIMIT_AUTH', 20, 5, 1000),
    rateLimitAi: envInt('RATE_LIMIT_AI', 30, 5, 1000),
  };
}

export function isSupabaseServerConfigured(cfg: ServerConfig): boolean {
  return Boolean(cfg.supabaseUrl && cfg.supabaseAnonKey);
}
