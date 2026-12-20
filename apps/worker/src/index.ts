import {
  AppError,
  normalizeClarityProjectId,
  parseExtraBlockedWords,
  parsePagination,
  validationError,
} from '@gift-tree/core';
import type { Env, ExportedWorker } from './env';
import { ensureSchema, errorMessage } from './db';
import {
  SESSION_COOKIE_NAME,
  VISITOR_COOKIE_NAME,
  buildClearSessionCookie,
  buildSessionCookie,
  buildVisitorCookie,
  parseCookies,
  resolveCookieSecure,
} from './cookies';
import {
  changeAccountPassword,
  deleteSessionByToken,
  ensureAdmin,
  loginAccount,
  registerAccount,
  resolveAdminUsername,
  resolveSession,
  userAgentOf,
  type AdminBootstrapState,
  type AuthResult,
} from './auth';
import { generateVisitorId, toSelfUser } from './model';
import { findUserByUsernameKey, getMeResponse } from './queries';
import {
  createMessage,
  createTree,
  deleteOpenedMessage,
  deleteTree,
  getCollection,
  getTreeDetail,
  openMessage,
  reportMessage,
  updateTreeTitle,
} from './tree';
import {
  adminDeleteTree,
  deleteAdminUser,
  getAdminOverview,
  listAdminReports,
  listAdminTrees,
  listAdminUsers,
  resetAdminUserPassword,
  resolveAdminReport,
  updateAdminTreeStatus,
  updateAdminUser,
} from './admin';
import {
  addSecurityHeaders,
  enforceRateLimit,
  errorResponse,
  getClientIp,
  isAllowedOrigin,
  jsonResponse,
  readJsonBody,
  requireAdmin,
  requireUser,
  standaloneErrorResponse,
  type ApiContext,
} from './http';
import {
  adminLimiter,
  changePasswordLimiter,
  loginIpLimiter,
  loginUserLimiter,
  messageIpHourLimiter,
  messageIpLimiter,
  ownerActionLimiter,
  registerIpLimiter,
  treeCreateIpLimiter,
  treeWriteLimiter,
} from './rate-limit';
import { fallbackPageMeta, renderMetaHtml, resolveOrigin, resolvePageMeta } from './meta';

const VISITOR_ID_PATTERN = /^[a-f0-9]{32}$/;
const PAGE_FILE_EXTENSION = /\.[a-zA-Z0-9]{1,8}$/;

function decodeParam(raw: string): string {
  try {
    return decodeURIComponent(raw);
  } catch {
    throw validationError('请求格式不正确');
  }
}

function isApiPath(pathname: string): boolean {
  return pathname === '/api' || pathname.startsWith('/api/');
}

/** Same SPA/static split as the Node server: no extension and not under /assets → index.html. */
function isSpaPath(pathname: string): boolean {
  if (pathname === '/index.html') return true;
  if (pathname.startsWith('/assets/')) return false;
  const lastSegment = pathname.split('/').pop() ?? '';
  return !PAGE_FILE_EXTENSION.test(lastSegment);
}

function textResponse(status: number, text: string): Response {
  const headers = new Headers();
  headers.set('Content-Type', 'text/plain; charset=utf-8');
  addSecurityHeaders(headers);
  return new Response(text, { status, headers });
}

function applyStaticCacheHeaders(headers: Headers, pathname: string): void {
  if (/^\/assets\/[^/]+-[A-Za-z0-9_-]{8,}\.(?:js|css)$/.test(pathname)) {
    headers.set('Cache-Control', 'public, max-age=31536000, immutable');
  } else if (pathname.startsWith('/assets/')) {
    headers.set('Cache-Control', 'public, max-age=604800');
  } else if (pathname.endsWith('.html')) {
    headers.set('Cache-Control', 'no-cache');
  } else {
    headers.set('Cache-Control', 'public, max-age=3600');
  }
}

/* ------------------------------------------------------------------ */
/* Health                                                              */
/* ------------------------------------------------------------------ */

async function handleHealth(env: Env, headOnly: boolean): Promise<Response> {
  const headers = new Headers();
  headers.set('Content-Type', 'application/json; charset=utf-8');
  headers.set('Cache-Control', 'no-store');
  addSecurityHeaders(headers);
  const now = new Date().toISOString();

  let dbOk = false;
  try {
    if (env.DB) {
      await env.DB.prepare('SELECT 1 AS ok').first();
      dbOk = true;
    }
  } catch (error) {
    console.error(`[health] database check failed: ${errorMessage(error)}`);
  }

  if (!dbOk) {
    const body = {
      ok: false,
      now,
      runtime: 'cloudflare-workers',
      error: {
        code: 'INTERNAL_ERROR',
        message: '数据库连接失败，请检查 D1 绑定 DB 是否正确配置',
      },
    };
    return new Response(headOnly ? null : JSON.stringify(body), { status: 503, headers });
  }

  const body = { ok: true, now, runtime: 'cloudflare-workers' };
  return new Response(headOnly ? null : JSON.stringify(body), { status: 200, headers });
}

/* ------------------------------------------------------------------ */
/* API dispatch                                                        */
/* ------------------------------------------------------------------ */

function sendAuth(ctx: ApiContext, status: number, result: AuthResult): Response {
  ctx.setCookies.push(
    buildSessionCookie(result.session.token, result.session.expiresAt, ctx.secureCookies, ctx.now.getTime()),
  );
  return jsonResponse(ctx, status, { user: toSelfUser(result.user), tree: result.tree });
}

function adminBootstrapErrorMessage(state: AdminBootstrapState): string {
  if (state === 'invalid_config') {
    return '管理员配置无效：请检查 ADMIN_PASSWORD（至少 8 位且同时包含字母和数字）与 ADMIN_USERNAME（2–20 位中英文、数字或下划线）';
  }
  if (state === 'not_configured') {
    return '管理员账号尚未初始化：请在 Cloudflare 控制台为 Worker 设置 ADMIN_PASSWORD 密钥后重试';
  }
  return '管理员初始化失败：请查看 Worker 日志并检查 ADMIN_PASSWORD / ADMIN_USERNAME 配置';
}

async function dispatchApi(ctx: ApiContext): Promise<Response> {
  const { env, url, method, pathname, now } = ctx;
  const db = env.DB;
  const extraBlockedWords = parseExtraBlockedWords(
    typeof env.BLOCKED_WORDS === 'string' ? env.BLOCKED_WORDS : undefined,
  );

  /* ---------------- Auth ---------------- */

  if (pathname === '/api/auth/register' || pathname === '/api/auth/register/') {
    if (method !== 'POST') throw new AppError('NOT_FOUND', 404, '接口不存在');
    enforceRateLimit(ctx, registerIpLimiter, 'register-ip', 10, 60 * 60 * 1000);
    // Create/reserve the admin account (if configured) before a regular user can claim its username.
    await ensureAdmin(env, now);
    const input = await readJsonBody(ctx);
    const result = await registerAccount(env, { username: input.username, password: input.password }, now, userAgentOf(ctx.request));
    return sendAuth(ctx, 201, result);
  }

  if (pathname === '/api/auth/login' || pathname === '/api/auth/login/') {
    if (method !== 'POST') throw new AppError('NOT_FOUND', 404, '接口不存在');
    enforceRateLimit(ctx, loginIpLimiter, 'login-ip', 60, 10 * 60 * 1000);
    const adminState = await ensureAdmin(env, now);
    const input = await readJsonBody(ctx);
    const rawUsername = typeof input.username === 'string' ? input.username : '';
    const usernameKey = rawUsername.normalize('NFKC').trim().toLowerCase() || 'unknown';
    const adminKey = resolveAdminUsername(env).usernameKey;

    // Make missing/invalid admin configuration obvious instead of a generic bad-password error,
    // but only when no regular account owns that username (never lock out a normal user).
    if (
      (adminState === 'not_configured' || adminState === 'invalid_config' || adminState === 'error') &&
      usernameKey === adminKey
    ) {
      const existingUser = await findUserByUsernameKey(db, usernameKey);
      if (!existingUser) throw new AppError('ADMIN_NOT_CONFIGURED', 503, adminBootstrapErrorMessage(adminState));
    }

    let result: AuthResult;
    try {
      result = await loginAccount(
        env,
        { username: input.username, password: input.password },
        now,
        userAgentOf(ctx.request),
      );
    } catch (error) {
      if (error instanceof AppError && error.code === 'INVALID_CREDENTIALS') {
        // Count only failed attempts (after password verification) so an attacker cannot lock out
        // a known account: a correct password still succeeds and clears the failure counter.
        const attempt = loginUserLimiter.consume(`login-fail-user:${usernameKey}`, 10, 10 * 60 * 1000, now.getTime());
        if (!attempt.allowed) {
          ctx.retryAfter = attempt.retryAfterSeconds;
          throw new AppError('RATE_LIMITED', 429, '登录尝试有点频繁，请稍后再试');
        }
      }
      throw error;
    }
    loginUserLimiter.reset(`login-fail-user:${usernameKey}`);
    return sendAuth(ctx, 200, result);
  }

  if (pathname === '/api/auth/logout' || pathname === '/api/auth/logout/') {
    if (method !== 'POST') throw new AppError('NOT_FOUND', 404, '接口不存在');
    const token = ctx.cookies[SESSION_COOKIE_NAME];
    await deleteSessionByToken(db, token);
    ctx.setCookies.push(buildClearSessionCookie(ctx.secureCookies));
    return jsonResponse(ctx, 200, { ok: true });
  }

  if (pathname === '/api/auth/me' || pathname === '/api/auth/me/') {
    if (method !== 'GET') throw new AppError('NOT_FOUND', 404, '接口不存在');
    return jsonResponse(ctx, 200, await getMeResponse(db, ctx.user));
  }

  if (pathname === '/api/auth/change-password' || pathname === '/api/auth/change-password/') {
    if (method !== 'POST') throw new AppError('NOT_FOUND', 404, '接口不存在');
    enforceRateLimit(ctx, changePasswordLimiter, 'change-password-ip', 20, 15 * 60 * 1000);
    const user = requireUser(ctx);
    const input = await readJsonBody(ctx);
    await changeAccountPassword(
      env,
      user,
      ctx.tokenHash ?? '',
      { currentPassword: input.currentPassword, newPassword: input.newPassword },
      now,
    );
    return jsonResponse(ctx, 200, { ok: true });
  }

  /* ---------------- Trees ---------------- */

  if (pathname === '/api/trees' || pathname === '/api/trees/') {
    if (method !== 'POST') throw new AppError('NOT_FOUND', 404, '接口不存在');
    // Production-equivalent IP limits: 20 trees / 24h / IP and 30 tree writes / 10min / IP.
    enforceRateLimit(ctx, treeCreateIpLimiter, 'tree-create-ip-day', 20, 24 * 60 * 60 * 1000);
    enforceRateLimit(ctx, treeWriteLimiter, 'tree-write-ip', 30, 10 * 60 * 1000);
    const user = requireUser(ctx);
    const input = await readJsonBody(ctx);
    const result = await createTree(
      db,
      user,
      { title: input.title, unlockAt: input.unlockAt },
      now,
      extraBlockedWords,
    );
    return jsonResponse(ctx, 201, result);
  }

  {
    const match = /^\/api\/trees\/([^/]+)\/?$/.exec(pathname);
    if (match) {
      const shareCode = decodeParam(match[1] ?? '');
      if (method === 'GET') {
        return jsonResponse(ctx, 200, await getTreeDetail(db, shareCode, ctx.user, now));
      }
      if (method === 'PATCH') {
        enforceRateLimit(ctx, treeWriteLimiter, 'tree-write-ip', 30, 10 * 60 * 1000);
        const user = requireUser(ctx);
        const input = await readJsonBody(ctx);
        const result = await updateTreeTitle(db, user, shareCode, { title: input.title }, now, extraBlockedWords);
        return jsonResponse(ctx, 200, result);
      }
      if (method === 'DELETE') {
        enforceRateLimit(ctx, treeWriteLimiter, 'tree-write-ip', 30, 10 * 60 * 1000);
        const user = requireUser(ctx);
        const input = await readJsonBody(ctx);
        const result = await deleteTree(db, user, shareCode, { confirmTitle: input.confirmTitle });
        return jsonResponse(ctx, 200, result);
      }
      throw new AppError('NOT_FOUND', 404, '接口不存在');
    }
  }

  /* ---------------- Messages / reveal / reports ---------------- */

  {
    const match = /^\/api\/trees\/([^/]+)\/messages\/?$/.exec(pathname);
    if (match) {
      if (method !== 'POST') throw new AppError('NOT_FOUND', 404, '接口不存在');
      enforceRateLimit(ctx, messageIpLimiter, 'message-ip', 40, 60 * 1000);
      enforceRateLimit(ctx, messageIpHourLimiter, 'message-ip-hour', 120, 60 * 60 * 1000);
      const input = await readJsonBody(ctx);
      const result = await createMessage(
        db,
        { user: ctx.user, visitorId: ctx.visitorId },
        decodeParam(match[1] ?? ''),
        {
          content: input.content,
          anonymous: input.anonymous,
          nickname: input.nickname,
          clientRequestId: input.clientRequestId,
        },
        now,
        extraBlockedWords,
      );
      return jsonResponse(ctx, result.status, result.body);
    }
  }

  {
    const match = /^\/api\/trees\/([^/]+)\/collection\/?$/.exec(pathname);
    if (match) {
      if (method !== 'GET') throw new AppError('NOT_FOUND', 404, '接口不存在');
      enforceRateLimit(ctx, ownerActionLimiter, 'owner-action-ip', 180, 60 * 1000);
      const user = requireUser(ctx);
      return jsonResponse(ctx, 200, await getCollection(db, user, decodeParam(match[1] ?? ''), now));
    }
  }

  {
    const match = /^\/api\/trees\/([^/]+)\/messages\/([^/]+)\/open\/?$/.exec(pathname);
    if (match) {
      if (method !== 'POST') throw new AppError('NOT_FOUND', 404, '接口不存在');
      enforceRateLimit(ctx, ownerActionLimiter, 'owner-action-ip', 180, 60 * 1000);
      const user = requireUser(ctx);
      const result = await openMessage(
        db,
        user,
        decodeParam(match[1] ?? ''),
        decodeParam(match[2] ?? ''),
        now,
      );
      return jsonResponse(ctx, 200, result);
    }
  }

  {
    const match = /^\/api\/trees\/([^/]+)\/messages\/([^/]+)\/report\/?$/.exec(pathname);
    if (match) {
      if (method !== 'POST') throw new AppError('NOT_FOUND', 404, '接口不存在');
      enforceRateLimit(ctx, ownerActionLimiter, 'owner-action-ip', 180, 60 * 1000);
      const user = requireUser(ctx);
      const input = await readJsonBody(ctx);
      const result = await reportMessage(
        db,
        user,
        decodeParam(match[1] ?? ''),
        decodeParam(match[2] ?? ''),
        { reason: input.reason, detail: input.detail },
        now,
      );
      return jsonResponse(ctx, result.status, result.body);
    }
  }

  {
    const match = /^\/api\/trees\/([^/]+)\/messages\/([^/]+)\/?$/.exec(pathname);
    if (match) {
      if (method !== 'DELETE') throw new AppError('NOT_FOUND', 404, '接口不存在');
      enforceRateLimit(ctx, ownerActionLimiter, 'owner-action-ip', 180, 60 * 1000);
      const user = requireUser(ctx);
      const result = await deleteOpenedMessage(
        db,
        user,
        decodeParam(match[1] ?? ''),
        decodeParam(match[2] ?? ''),
        now,
      );
      return jsonResponse(ctx, 200, result);
    }
  }

  /* ---------------- Admin ---------------- */

  const isAdminPath = pathname === '/api/admin' || pathname.startsWith('/api/admin/');
  if (isAdminPath) {
    enforceRateLimit(ctx, adminLimiter, 'admin-ip', 300, 60 * 1000);
    requireAdmin(ctx);

    if (pathname === '/api/admin/overview' || pathname === '/api/admin/overview/') {
      if (method !== 'GET') throw new AppError('NOT_FOUND', 404, '接口不存在');
      return jsonResponse(ctx, 200, await getAdminOverview(db, now));
    }

    if (pathname === '/api/admin/reports' || pathname === '/api/admin/reports/') {
      if (method !== 'GET') throw new AppError('NOT_FOUND', 404, '接口不存在');
      const { limit, offset } = parsePagination(url.searchParams.get('limit'), url.searchParams.get('offset'));
      return jsonResponse(
        ctx,
        200,
        await listAdminReports(db, { status: url.searchParams.get('status'), limit, offset }),
      );
    }

    {
      const match = /^\/api\/admin\/reports\/([^/]+)\/?$/.exec(pathname);
      if (match) {
        if (method !== 'PATCH') throw new AppError('NOT_FOUND', 404, '接口不存在');
        const admin = requireAdmin(ctx);
        const input = await readJsonBody(ctx);
        const result = await resolveAdminReport(db, decodeParam(match[1] ?? ''), { action: input.action }, admin, now);
        return jsonResponse(ctx, 200, result);
      }
    }

    if (pathname === '/api/admin/users' || pathname === '/api/admin/users/') {
      if (method !== 'GET') throw new AppError('NOT_FOUND', 404, '接口不存在');
      const { limit, offset } = parsePagination(url.searchParams.get('limit'), url.searchParams.get('offset'));
      return jsonResponse(
        ctx,
        200,
        await listAdminUsers(db, {
          query: url.searchParams.get('query'),
          role: url.searchParams.get('role'),
          status: url.searchParams.get('status'),
          limit,
          offset,
        }),
      );
    }

    {
      const match = /^\/api\/admin\/users\/([^/]+)\/reset-password\/?$/.exec(pathname);
      if (match) {
        if (method !== 'POST') throw new AppError('NOT_FOUND', 404, '接口不存在');
        const admin = requireAdmin(ctx);
        const input = await readJsonBody(ctx);
        const result = await resetAdminUserPassword(db, decodeParam(match[1] ?? ''), { newPassword: input.newPassword }, admin);
        return jsonResponse(ctx, 200, result);
      }
    }

    {
      const match = /^\/api\/admin\/users\/([^/]+)\/?$/.exec(pathname);
      if (match) {
        const userId = decodeParam(match[1] ?? '');
        if (method === 'PATCH') {
          const admin = requireAdmin(ctx);
          const input = await readJsonBody(ctx);
          const result = await updateAdminUser(db, userId, { status: input.status, role: input.role }, admin, now);
          return jsonResponse(ctx, 200, result);
        }
        if (method === 'DELETE') {
          const admin = requireAdmin(ctx);
          return jsonResponse(ctx, 200, await deleteAdminUser(db, userId, admin));
        }
        throw new AppError('NOT_FOUND', 404, '接口不存在');
      }
    }

    if (pathname === '/api/admin/trees' || pathname === '/api/admin/trees/') {
      if (method !== 'GET') throw new AppError('NOT_FOUND', 404, '接口不存在');
      const { limit, offset } = parsePagination(url.searchParams.get('limit'), url.searchParams.get('offset'));
      return jsonResponse(
        ctx,
        200,
        await listAdminTrees(
          db,
          { query: url.searchParams.get('query'), status: url.searchParams.get('status'), limit, offset },
          now,
        ),
      );
    }

    {
      const match = /^\/api\/admin\/trees\/([^/]+)\/?$/.exec(pathname);
      if (match) {
        const shareCode = decodeParam(match[1] ?? '');
        if (method === 'PATCH') {
          requireAdmin(ctx);
          const input = await readJsonBody(ctx);
          return jsonResponse(ctx, 200, await updateAdminTreeStatus(db, shareCode, { status: input.status }, now));
        }
        if (method === 'DELETE') {
          requireAdmin(ctx);
          return jsonResponse(ctx, 200, await adminDeleteTree(db, shareCode));
        }
        throw new AppError('NOT_FOUND', 404, '接口不存在');
      }
    }
  }

  throw new AppError('NOT_FOUND', 404, '接口不存在');
}

async function handleApi(request: Request, env: Env, url: URL): Promise<Response> {
  const pathname = url.pathname;
  const method = request.method.toUpperCase();

  if ((method === 'GET' || method === 'HEAD') && (pathname === '/api/health' || pathname === '/api/health/')) {
    return handleHealth(env, method === 'HEAD');
  }

  const now = new Date();
  const cookies = parseCookies(request.headers.get('cookie'));
  const secureCookies = resolveCookieSecure(env, url);
  const setCookies: string[] = [];

  let visitorId = cookies[VISITOR_COOKIE_NAME];
  if (!visitorId || !VISITOR_ID_PATTERN.test(visitorId)) {
    visitorId = generateVisitorId();
    setCookies.push(buildVisitorCookie(visitorId, secureCookies, now.getTime()));
  }

  const ctx: ApiContext = {
    request,
    env,
    url,
    method,
    pathname,
    now,
    cookies,
    setCookies,
    visitorId,
    secureCookies,
    ip: getClientIp(request),
    user: null,
    tokenHash: null,
    retryAfter: null,
  };

  try {
    // CSRF defence-in-depth: mutating API calls with an Origin header must be same-origin.
    if (method !== 'GET' && method !== 'HEAD' && method !== 'OPTIONS') {
      if (!isAllowedOrigin(request, url, env)) {
        throw new AppError('ORIGIN_MISMATCH', 403, '请求来源校验失败，请刷新页面后重试');
      }
    }

    if (!env.DB) {
      throw new AppError(
        'INTERNAL_ERROR',
        500,
        'D1 数据库未绑定：请检查 wrangler.jsonc 中的 d1_databases（binding 必须为 DB）并重新部署',
      );
    }

    try {
      await ensureSchema(env);
    } catch (error) {
      console.error(`[db] schema init failed: ${errorMessage(error)}`);
      throw new AppError('INTERNAL_ERROR', 500, '服务暂时开小差了，请稍后再试');
    }

    const sessionToken = cookies[SESSION_COOKIE_NAME];
    if (sessionToken) {
      const resolved = await resolveSession(env.DB, sessionToken, now);
      if (resolved) {
        ctx.user = resolved.user;
        ctx.tokenHash = resolved.tokenHash;
      } else {
        ctx.setCookies.push(buildClearSessionCookie(secureCookies));
      }
    }

    return await dispatchApi(ctx);
  } catch (error) {
    return errorResponse(ctx, error);
  }
}

/* ------------------------------------------------------------------ */
/* Static assets + SPA shell with per-route meta                        */
/* ------------------------------------------------------------------ */

const INDEX_CACHE_CONTROL = 'no-cache';
const INDEX_CANDIDATES = ['/', '/index.html'];

async function loadIndexTemplate(env: Env, url: URL): Promise<string | null> {
  if (!env.ASSETS) return null;
  for (const candidate of INDEX_CANDIDATES) {
    try {
      const target = new URL(candidate, url);
      const response = await env.ASSETS.fetch(
        new Request(target.toString(), {
          method: 'GET',
          headers: { Accept: 'text/html' },
          redirect: 'follow',
        }),
      );
      if (!response.ok) continue;
      const contentType = response.headers.get('content-type') ?? '';
      if (!contentType.includes('text/html')) continue;
      const text = await response.text();
      if (/<html[\s>]/i.test(text) || /<!doctype\s+html/i.test(text)) return text;
    } catch (error) {
      console.error(`[assets] failed to load index.html via ${candidate}: ${errorMessage(error)}`);
    }
  }
  return null;
}

async function handlePage(request: Request, env: Env, url: URL, method: string): Promise<Response> {
  const pathname = url.pathname;
  const template = await loadIndexTemplate(env, url);
  if (template === null) {
    if (pathname === '/') {
      return textResponse(503, 'Web 前端尚未构建。请先运行 npm run build:worker，或使用 npm run dev:worker 进行开发。');
    }
    return textResponse(404, 'Not found');
  }

  const origin = resolveOrigin(env, url);
  let meta = fallbackPageMeta(pathname);
  try {
    let db: Env['DB'] | null = env.DB;
    if (db) {
      try {
        await ensureSchema(env);
      } catch (error) {
        console.error(`[meta] schema init failed: ${errorMessage(error)}`);
        db = null;
      }
    }
    meta = await resolvePageMeta(db, pathname);
  } catch (error) {
    console.error(`[meta] lookup failed for ${pathname}: ${errorMessage(error)}`);
    meta = fallbackPageMeta(pathname);
  }

  const html = renderMetaHtml(
    template,
    meta,
    origin,
    undefined,
    normalizeClarityProjectId(env.CLARITY_PROJECT_ID),
  );
  const headers = new Headers();
  headers.set('Content-Type', 'text/html; charset=utf-8');
  headers.set('Cache-Control', INDEX_CACHE_CONTROL);
  addSecurityHeaders(headers);
  return new Response(method === 'HEAD' ? null : html, { status: 200, headers });
}

async function handlePageOrAsset(request: Request, env: Env, url: URL): Promise<Response> {
  const pathname = url.pathname;
  const method = request.method.toUpperCase();

  if (method !== 'GET' && method !== 'HEAD') {
    return textResponse(404, 'Not found');
  }

  if (isSpaPath(pathname)) {
    return handlePage(request, env, url, method);
  }

  // Static asset: serve through the assets binding, add security + cache headers.
  if (!env.ASSETS) {
    return textResponse(404, 'Not found');
  }
  const assetResponse = await env.ASSETS.fetch(request);
  if (assetResponse.status === 404) {
    return textResponse(404, 'Not found');
  }
  const contentType = assetResponse.headers.get('content-type') ?? '';
  if (contentType.includes('text/html') && pathname !== '/index.html') {
    // A request for a missing file with an extension must not receive the SPA shell.
    return textResponse(404, 'Not found');
  }
  const headers = new Headers(assetResponse.headers);
  addSecurityHeaders(headers);
  applyStaticCacheHeaders(headers, pathname);
  if (method === 'HEAD') {
    return new Response(null, { status: assetResponse.status, statusText: assetResponse.statusText, headers });
  }
  return new Response(assetResponse.body, {
    status: assetResponse.status,
    statusText: assetResponse.statusText,
    headers,
  });
}

/* ------------------------------------------------------------------ */
/* Entrypoint                                                          */
/* ------------------------------------------------------------------ */

async function handleRequest(request: Request, env: Env): Promise<Response> {
  const url = new URL(request.url);
  const pathname = url.pathname;

  // Reject non-canonical paths (//api/..., /./, /../) the same way as the Node server.
  if (pathname.startsWith('//') || pathname.includes('/./') || pathname.includes('/../')) {
    return standaloneErrorResponse(404, new AppError('NOT_FOUND', 404, '接口不存在'));
  }

  if (isApiPath(pathname)) {
    return handleApi(request, env, url);
  }
  return handlePageOrAsset(request, env, url);
}

const worker: ExportedWorker = {
  async fetch(request: Request, env: Env): Promise<Response> {
    try {
      return await handleRequest(request, env);
    } catch (error) {
      const pathname = (() => {
        try {
          return new URL(request.url).pathname;
        } catch {
          return '?';
        }
      })();
      console.error(`[fatal] ${request.method} ${pathname}: ${errorMessage(error)}`);
      return textResponse(500, '服务暂时不可用，请稍后再试');
    }
  },
};

export default worker;

export { handleRequest };
