import { AppError, toErrorBody, validationError } from '@gift-tree/core';
import type { Env } from './env';
import { errorMessage } from './db';
import type { UserRow } from './model';
import type { RateLimiter } from './rate-limit';

/** Same CSP the Node server sends in production. */
export const CSP = [
  "default-src 'self'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
  "object-src 'none'",
  "img-src 'self' data: blob: https://*.clarity.ms https://c.bing.com",
  "font-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "script-src 'self' https://www.clarity.ms https://*.clarity.ms",
  "connect-src 'self' https://*.clarity.ms https://c.bing.com",
  "frame-src https://*.clarity.ms",
].join('; ');

const MAX_BODY_BYTES = 16 * 1024;
const JSON_CONTENT_TYPE = /^application\/(?:[a-z0-9.+-]+\+)?json(?:\s*;|$)/i;
const ISO_JSON = /^application\/(?:[a-z0-9.+-]+\+)?json/i;

export interface ApiContext {
  request: Request;
  env: Env;
  url: URL;
  method: string;
  pathname: string;
  now: Date;
  cookies: Record<string, string>;
  setCookies: string[];
  visitorId: string;
  secureCookies: boolean;
  ip: string;
  user: UserRow | null;
  tokenHash: string | null;
  retryAfter: number | null;
}

export function addSecurityHeaders(headers: Headers): void {
  headers.set('X-Content-Type-Options', 'nosniff');
  headers.set('X-Frame-Options', 'DENY');
  headers.set('Referrer-Policy', 'strict-origin-when-cross-origin');
  headers.set('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=()');
  headers.set('Cross-Origin-Opener-Policy', 'same-origin');
  headers.set('Content-Security-Policy', CSP);
}

function apiHeaders(): Headers {
  const headers = new Headers();
  headers.set('Content-Type', 'application/json; charset=utf-8');
  headers.set('Cache-Control', 'no-store');
  addSecurityHeaders(headers);
  return headers;
}

function applyCookies(headers: Headers, setCookies: readonly string[]): void {
  for (const cookie of setCookies) headers.append('Set-Cookie', cookie);
}

export function jsonResponse(ctx: ApiContext, status: number, body: unknown): Response {
  const headers = apiHeaders();
  applyCookies(headers, ctx.setCookies);
  return new Response(JSON.stringify(body), { status, headers });
}

function writeError(
  status: number,
  error: AppError,
  setCookies: readonly string[] = [],
  retryAfter: number | null = null,
): Response {
  const headers = apiHeaders();
  if (retryAfter !== null) headers.set('Retry-After', String(retryAfter));
  applyCookies(headers, setCookies);
  return new Response(JSON.stringify(toErrorBody(error)), { status, headers });
}

/** Error response for failures that happen before the request context exists. */
export function standaloneErrorResponse(status: number, error: AppError): Response {
  return writeError(status, error);
}

/** Central error mapping: AppError is safe to expose; anything else becomes a generic 500. */
export function errorResponse(ctx: ApiContext, error: unknown): Response {
  if (error instanceof AppError) {
    return writeError(error.httpStatus, error, ctx.setCookies, ctx.retryAfter);
  }
  // Never log request bodies, cookies, passwords or message content.
  console.error(`[error] ${ctx.method} ${ctx.pathname}: ${errorMessage(error)}`);
  return writeError(
    500,
    new AppError('INTERNAL_ERROR', 500, '服务暂时开小差了，请稍后再试'),
    ctx.setCookies,
    null,
  );
}

export function requireUser(ctx: ApiContext): UserRow {
  if (!ctx.user) throw new AppError('AUTH_REQUIRED', 401, '请先登录');
  return ctx.user;
}

export function requireAdmin(ctx: ApiContext): UserRow {
  const user = requireUser(ctx);
  if (user.role !== 'admin') throw new AppError('FORBIDDEN', 403, '需要管理员权限');
  return user;
}

/** Enforces an isolate-local fixed-window rate limit; sets Retry-After on rejection. */
export function enforceRateLimit(
  ctx: ApiContext,
  limiter: RateLimiter,
  bucket: string,
  limit: number,
  windowMs: number,
  keySuffix?: string,
): void {
  const result = limiter.consume(`${bucket}:${keySuffix ?? ctx.ip}`, limit, windowMs, ctx.now.getTime());
  if (!result.allowed) {
    ctx.retryAfter = result.retryAfterSeconds;
    throw new AppError('RATE_LIMITED', 429, '操作有点频繁，请稍等一会儿再试');
  }
}

export function getClientIp(request: Request): string {
  // Cloudflare sets CF-Connecting-IP at the edge; it cannot be spoofed by clients.
  const cf = request.headers.get('cf-connecting-ip')?.trim();
  if (cf) return cf.slice(0, 64);
  const forwarded = request.headers.get('x-forwarded-for');
  if (forwarded) {
    const first = forwarded.split(',')[0]?.trim();
    if (first) return first.slice(0, 64);
  }
  // Local `wrangler dev` requests without headers share this bucket.
  return '127.0.0.1';
}

let warnedPublicBaseUrl = false;

/** Parsed, validated PUBLIC_BASE_URL (without trailing slash); invalid values are ignored. */
export function getPublicBaseUrl(env: Env): string | null {
  const raw = typeof env.PUBLIC_BASE_URL === 'string' ? env.PUBLIC_BASE_URL.trim() : '';
  if (!raw) return null;
  try {
    const parsed = new URL(raw);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      if (!warnedPublicBaseUrl) {
        warnedPublicBaseUrl = true;
        console.warn('[config] PUBLIC_BASE_URL 必须以 http:// 或 https:// 开头；已忽略该配置');
      }
      return null;
    }
    return parsed.toString().replace(/\/+$/, '');
  } catch {
    if (!warnedPublicBaseUrl) {
      warnedPublicBaseUrl = true;
      console.warn('[config] PUBLIC_BASE_URL 配置无效；已忽略该配置');
    }
    return null;
  }
}

/**
 * Same-origin guard for mutating API calls (CSRF defence-in-depth). Browsers
 * send Origin on same-origin POST/PATCH/DELETE; non-browser clients without an
 * Origin header are allowed, matching the Node server's production behaviour.
 */
export function isAllowedOrigin(request: Request, url: URL, env: Env): boolean {
  const origin = request.headers.get('origin');
  if (!origin) return true;
  try {
    const originHost = new URL(origin).host.toLowerCase();
    const allowed = new Set<string>();
    if (url.host) allowed.add(url.host.toLowerCase());
    const base = getPublicBaseUrl(env);
    if (base) {
      try {
        allowed.add(new URL(base).host.toLowerCase());
      } catch {
        // ignore invalid base URL here (already validated above)
      }
    }
    return allowed.has(originHost);
  } catch {
    return false;
  }
}

async function readBodyTextLimited(request: Request, maxBytes: number): Promise<string> {
  const body = request.body;
  if (!body) return '';
  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      total += value.byteLength;
      if (total > maxBytes) {
        try {
          await reader.cancel();
        } catch {
          // already closed
        }
        throw new AppError('PAYLOAD_TOO_LARGE', 413, '请求内容过大');
      }
      chunks.push(value);
    }
  } finally {
    try {
      reader.releaseLock();
    } catch {
      // ignore
    }
  }
  if (chunks.length === 0) return '';
  const combined = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    combined.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder('utf-8').decode(combined);
}

/**
 * Parses a JSON body with the same observable behaviour as the Node server's
 * `express.json({ limit: '16kb' })` + `bodyObject`:
 * - non-JSON content types (and empty bodies) behave like `{}`
 * - unsupported charsets / malformed JSON / scalar JSON → 400 VALIDATION_ERROR
 * - bodies over 16 KiB → 413 PAYLOAD_TOO_LARGE
 * - JSON arrays → `{}` (bodyObject only accepts plain objects)
 */
export async function readJsonBody(ctx: ApiContext): Promise<Record<string, unknown>> {
  if (ctx.method === 'GET' || ctx.method === 'HEAD') return {};
  const contentType = (ctx.request.headers.get('content-type') ?? '').trim();
  if (!JSON_CONTENT_TYPE.test(contentType)) return {};

  if (ISO_JSON.test(contentType)) {
    const charsetMatch = /charset\s*=\s*"?([^";\s]+)"?/i.exec(contentType);
    if (charsetMatch && !/^utf-?8$/i.test(charsetMatch[1] ?? '')) {
      throw validationError('请求格式不正确');
    }
  }

  const lengthHeader = ctx.request.headers.get('content-length');
  if (lengthHeader) {
    const declared = Number.parseInt(lengthHeader, 10);
    if (Number.isFinite(declared) && declared > MAX_BODY_BYTES) {
      throw new AppError('PAYLOAD_TOO_LARGE', 413, '请求内容过大');
    }
  }

  const text = (await readBodyTextLimited(ctx.request, MAX_BODY_BYTES)).replace(/^\uFEFF/, '');
  if (text.trim() === '') return {};

  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw validationError('请求格式不正确');
  }
  if (parsed === null || typeof parsed !== 'object') throw validationError('请求格式不正确');
  if (Array.isArray(parsed)) return {};
  return parsed as Record<string, unknown>;
}
