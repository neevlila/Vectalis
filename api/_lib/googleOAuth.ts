import { SignJWT, jwtVerify } from 'jose';
import type { ServerConfig } from './config.js';

function getStateSecretBytes(cfg: ServerConfig): Uint8Array {
  const secret =
    cfg.supabaseJwtSecret ||
    cfg.localJwtSecret ||
    cfg.googleOauthClientSecret ||
    'vectalis-oauth-ephemeral-fallback';
  return new TextEncoder().encode(secret);
}

export function resolveSafeFrontendOrigin(cfg: ServerConfig, originHint?: string | null): string {
  const defaultBase = cfg.frontendAppUrl.replace(/\/+$/, '');
  if (!originHint) return defaultBase;
  const clean = originHint.trim().replace(/\/+$/, '');
  if (cfg.allowedOrigins.includes(clean)) return clean;
  if (clean === defaultBase) return clean;
  return defaultBase;
}

export function resolveRedirectUri(cfg: ServerConfig, hostHeader?: string): string {
  const configured = cfg.googleOauthRedirectUri.trim();
  if (configured && !configured.includes('localhost')) {
    return configured;
  }
  if (hostHeader) {
    const cleanHost = hostHeader.trim();
    const proto = cleanHost.startsWith('localhost') || cleanHost.startsWith('127.0.0.1') ? 'http' : 'https';
    if (!configured || !cleanHost.startsWith('localhost')) {
      return `${proto}://${cleanHost}/api/v1/auth/google/callback`;
    }
  }
  return configured || `${cfg.frontendAppUrl}/api/v1/auth/google/callback`;
}

export function isGoogleOAuthConfigured(cfg: ServerConfig): boolean {
  return Boolean(cfg.googleOauthClientId && cfg.googleOauthClientSecret);
}

export async function createOAuthStateToken(
  cfg: ServerConfig,
  frontendOrigin: string
): Promise<string> {
  return new SignJWT({ purpose: 'google_oauth', origin: frontendOrigin })
    .setProtectedHeader({ alg: 'HS256' })
    .setIssuedAt()
    .setExpirationTime('10m')
    .sign(getStateSecretBytes(cfg));
}

export async function verifyOAuthStateToken(
  stateToken: string,
  cfg: ServerConfig
): Promise<string> {
  const { payload } = await jwtVerify(stateToken, getStateSecretBytes(cfg), {
    algorithms: ['HS256'],
  });
  if (payload.purpose !== 'google_oauth' || typeof payload.origin !== 'string') {
    throw new Error('Invalid OAuth state payload.');
  }
  return resolveSafeFrontendOrigin(cfg, payload.origin);
}

export async function buildGoogleAuthorizeUrl(
  cfg: ServerConfig,
  hostHeader?: string,
  frontendOrigin?: string | null
): Promise<string> {
  const safeOrigin = resolveSafeFrontendOrigin(cfg, frontendOrigin);
  if (isGoogleOAuthConfigured(cfg)) {
    const state = await createOAuthStateToken(cfg, safeOrigin);
    const redirectUri = resolveRedirectUri(cfg, hostHeader);
    const params = new URLSearchParams({
      client_id: cfg.googleOauthClientId,
      redirect_uri: redirectUri,
      response_type: 'code',
      scope: 'openid email profile',
      access_type: 'offline',
      prompt: 'select_account',
      state,
    });
    return `https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`;
  }

  if (cfg.supabaseGoogleOauthEnabled && cfg.supabaseUrl) {
    const params = new URLSearchParams({
      provider: 'google',
      redirect_to: `${safeOrigin}/auth/callback`,
    });
    return `${cfg.supabaseUrl.replace(/\/+$/, '')}/auth/v1/authorize?${params.toString()}`;
  }

  throw new Error('Google OAuth is not configured on the server.');
}

export async function exchangeGoogleAuthCode(
  code: string,
  cfg: ServerConfig,
  hostHeader?: string
): Promise<{ email: string; fullName: string; idToken: string; avatarUrl: string }> {
  const redirectUri = resolveRedirectUri(cfg, hostHeader);
  const body = new URLSearchParams({
    code,
    client_id: cfg.googleOauthClientId,
    client_secret: cfg.googleOauthClientSecret,
    redirect_uri: redirectUri,
    grant_type: 'authorization_code',
  });

  const tokenResp = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: body.toString(),
    signal: AbortSignal.timeout(15_000),
  });
  if (!tokenResp.ok) {
    throw new Error('Failed to verify Google authorization code.');
  }
  const tokenJson = (await tokenResp.json()) as {
    access_token?: string;
    id_token?: string;
  };
  if (!tokenJson.access_token || !tokenJson.id_token) {
    throw new Error('Google did not return required identity tokens.');
  }

  const userResp = await fetch('https://www.googleapis.com/oauth2/v3/userinfo', {
    headers: { Authorization: `Bearer ${tokenJson.access_token}` },
    signal: AbortSignal.timeout(10_000),
  });
  if (!userResp.ok) {
    throw new Error('Unable to fetch verified Google profile.');
  }
  const info = (await userResp.json()) as {
    email?: string;
    email_verified?: boolean;
    name?: string;
    picture?: string;
  };
  if (!info.email || !info.email_verified) {
    throw new Error('Google account email must be verified.');
  }

  return {
    email: info.email.trim().toLowerCase(),
    fullName: (info.name || info.email.split('@')[0]).trim(),
    idToken: tokenJson.id_token,
    avatarUrl: (info.picture || '').trim(),
  };
}
