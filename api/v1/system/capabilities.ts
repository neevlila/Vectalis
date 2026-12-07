import type { VercelRequest, VercelResponse } from '@vercel/node';
import { listCapabilities } from '../../_lib/ai/orchestrator.js';
import { getServerConfig, isSupabaseServerConfigured } from '../../_lib/config.js';
import { isGoogleOAuthConfigured } from '../../_lib/googleOAuth.js';
import { handlePreflight, sendError, sendJson } from '../../_lib/http.js';

export default function handler(req: VercelRequest, res: VercelResponse) {
  const cfg = getServerConfig();
  if (handlePreflight(req, res, cfg)) return;

  if (req.method !== 'GET') {
    sendError(res, 405, 'Method not allowed');
    return;
  }

  const providers = listCapabilities(cfg);
  sendJson(res, 200, {
    ai_primary_provider: cfg.aiPrimaryProvider,
    ai_fallback_provider: cfg.aiFallbackProvider,
    ai_fallback_enabled: cfg.aiFallbackEnabled,
    gemini_enabled: Boolean(cfg.geminiApiKey),
    gemini_model: cfg.geminiApiKey ? cfg.geminiModel : 'deterministic_fallback',
    nvidia_bolt_enabled: cfg.nvidiaBoltEnabled && Boolean(cfg.nvidiaBoltApiKey),
    nvidia_lightning_enabled: cfg.nvidiaLightningEnabled && Boolean(cfg.nvidiaLightningApiKey),
    nvidia_super_vl_enabled: cfg.nvidiaSuperVlEnabled && Boolean(cfg.nvidiaSuperVlApiKey),
    nvidia_embed_enabled: cfg.nvidiaEmbedEnabled && Boolean(cfg.nvidiaEmbedApiKey),
    nvidia_rerank_enabled: cfg.nvidiaRerankEnabled && Boolean(cfg.nvidiaRerankApiKey),
    nvidia_parse_enabled: cfg.nvidiaParseEnabled && Boolean(cfg.nvidiaParseApiKey),
    kumo_tabular_enabled: cfg.kumoTabularEnabled && Boolean(cfg.kumoApiKey),
    google_oauth_enabled:
      isGoogleOAuthConfigured(cfg) ||
      (cfg.supabaseGoogleOauthEnabled && Boolean(cfg.supabaseUrl)),
    supabase_google_oauth_enabled: cfg.supabaseGoogleOauthEnabled,
    providers,
    storage_mode: isSupabaseServerConfigured(cfg) ? 'supabase' : 'local_browser_idb',
    worker_enabled: false,
    rate_limit_enabled: cfg.rateLimitEnabled,
    rate_limit_backend: isSupabaseServerConfigured(cfg) ? 'supabase_postgres' : 'memory_fallback',
    max_upload_size_mb: cfg.maxUploadSizeMb,
    max_dataset_rows: cfg.maxDatasetRows,
  });
}
