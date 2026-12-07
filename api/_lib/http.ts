import type { VercelRequest, VercelResponse } from '@vercel/node';
import crypto from 'node:crypto';
import type { ServerConfig } from './config.js';

export function applySecurityHeaders(
  req: VercelRequest,
  res: VercelResponse,
  cfg: ServerConfig
): string {
  const reqId =
    (typeof req.headers['x-request-id'] === 'string' && req.headers['x-request-id'].trim()) ||
    crypto.randomBytes(6).toString('hex');

  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Request-ID', reqId);

  const originHeader = typeof req.headers.origin === 'string' ? req.headers.origin.replace(/\/+$/, '') : '';
  if (originHeader && cfg.allowedOrigins.includes(originHeader)) {
    res.setHeader('Access-Control-Allow-Origin', originHeader);
    res.setHeader('Access-Control-Allow-Credentials', 'true');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PATCH, DELETE, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type, X-Health-Token');
    res.setHeader('Vary', 'Origin');
  }
  return reqId;
}

export function handlePreflight(req: VercelRequest, res: VercelResponse, cfg: ServerConfig): boolean {
  applySecurityHeaders(req, res, cfg);
  if (req.method === 'OPTIONS') {
    res.status(204).end();
    return true;
  }
  return false;
}

export function sendJson(res: VercelResponse, status: number, body: unknown): void {
  res.status(status).setHeader('Content-Type', 'application/json; charset=utf-8').json(body);
}

export function sendError(
  res: VercelResponse,
  status: number,
  detail: string,
  extraHeaders?: Record<string, string>
): void {
  if (extraHeaders) {
    for (const [k, v] of Object.entries(extraHeaders)) {
      res.setHeader(k, v);
    }
  }
  sendJson(res, status, { detail });
}

export function getClientIp(req: VercelRequest): string {
  const fwd = req.headers['x-forwarded-for'];
  if (typeof fwd === 'string' && fwd.trim()) {
    return fwd.split(',')[0].trim();
  }
  const realIp = req.headers['x-real-ip'];
  if (typeof realIp === 'string' && realIp.trim()) {
    return realIp.trim();
  }
  return req.socket?.remoteAddress || 'unknown';
}

export function parseJsonBody<T>(req: VercelRequest, maxBytes = 512 * 1024): T {
  const raw = req.body;
  if (raw === undefined || raw === null) {
    throw new Error('Request body is required.');
  }
  if (typeof raw === 'string') {
    if (Buffer.byteLength(raw, 'utf8') > maxBytes) {
      throw new Error('Request payload too large.');
    }
    return JSON.parse(raw) as T;
  }
  if (typeof raw === 'object') {
    const serializedLen = Buffer.byteLength(JSON.stringify(raw), 'utf8');
    if (serializedLen > maxBytes) {
      throw new Error('Request payload too large.');
    }
    return raw as T;
  }
  throw new Error('Unsupported request body format.');
}
