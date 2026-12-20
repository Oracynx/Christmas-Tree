import type { Env } from './env';

export const SESSION_COOKIE_NAME = 'gt_session';
export const VISITOR_COOKIE_NAME = 'gt_visitor';
const VISITOR_COOKIE_MAX_AGE_SECONDS = 60 * 60 * 24 * 365;

/** Parses a `Cookie` request header into a name→value map. Mirrors the Node server. */
export function parseCookies(header: string | null | undefined): Record<string, string> {
  const result: Record<string, string> = {};
  if (!header) return result;
  for (const part of header.split(';')) {
    const index = part.indexOf('=');
    if (index < 0) continue;
    const name = part.slice(0, index).trim();
    if (!name) continue;
    const rawValue = part.slice(index + 1).trim();
    try {
      result[name] = decodeURIComponent(rawValue);
    } catch {
      result[name] = rawValue;
    }
  }
  return result;
}

function cookieAttributes(secure: boolean, maxAgeSeconds: number, expires: string): string {
  const parts = ['Path=/', 'HttpOnly', 'SameSite=Lax', `Max-Age=${maxAgeSeconds}`, `Expires=${expires}`];
  if (secure) parts.push('Secure');
  return parts.join('; ');
}

export function buildSessionCookie(token: string, expiresAt: Date, secure: boolean, nowMs: number = Date.now()): string {
  const maxAge = Math.max(0, Math.floor((expiresAt.getTime() - nowMs) / 1000));
  return `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}; ${cookieAttributes(secure, maxAge, expiresAt.toUTCString())}`;
}

export function buildClearSessionCookie(secure: boolean): string {
  return `${SESSION_COOKIE_NAME}=; ${cookieAttributes(secure, 0, new Date(0).toUTCString())}`;
}

export function buildVisitorCookie(visitorId: string, secure: boolean, nowMs: number = Date.now()): string {
  const expires = new Date(nowMs + VISITOR_COOKIE_MAX_AGE_SECONDS * 1000);
  return `${VISITOR_COOKIE_NAME}=${encodeURIComponent(visitorId)}; ${cookieAttributes(secure, VISITOR_COOKIE_MAX_AGE_SECONDS, expires.toUTCString())}`;
}

/**
 * Workers deployments are HTTPS by default, so the Secure flag follows the
 * actual request protocol unless the operator explicitly overrides it.
 * (`wrangler dev` runs on http://localhost, where Secure cookies would break.)
 */
export function resolveCookieSecure(env: Env, url: URL): boolean {
  const raw = typeof env.COOKIE_SECURE === 'string' ? env.COOKIE_SECURE.trim().toLowerCase() : '';
  if (raw !== '') return ['1', 'true', 'yes', 'on'].includes(raw);
  return url.protocol === 'https:';
}
