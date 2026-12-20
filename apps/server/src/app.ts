import fs from 'node:fs';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import compression from 'compression';
import express, { type NextFunction, type Request, type Response } from 'express';
import {
  AppError,
  parsePagination,
  toErrorBody,
  validationError,
  type AuthResponse,
  type ChangePasswordRequest,
  type DeleteTreeRequest,
  type ReportMessageRequest,
  type UpdateTreeRequest,
} from '@gift-tree/core';
import type { AppConfig } from './config.js';
import {
  SESSION_COOKIE_NAME,
  buildClearSessionCookie,
  buildSessionCookie,
  buildVisitorCookie,
  changeAccountPassword,
  createSession,
  deleteSessionByToken,
  loginAccount,
  parseCookies,
  registerAccount,
  resolveSession,
  type AuthResult,
  type SessionResult,
} from './auth.js';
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
} from './adminService.js';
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
} from './treeService.js';
import { getMeResponse } from './queries.js';
import { renderMetaHtml, resolveOrigin, resolvePageMeta } from './meta.js';
import { RateLimiter, rateLimitMiddleware } from './rate-limit.js';
import {
  generateVisitorId,
  toSelfUser,
  type TreeRow,
  type UserRow,
} from './model.js';

/**
 * CSP for the app. Microsoft Clarity (optional, only loaded when CLARITY_PROJECT_ID
 * is configured) needs its tag script + collection endpoints; those domains are
 * allowed only when Clarity is enabled.
 * Ref: https://learn.microsoft.com/clarity/setup-and-installation/clarity-csp
 */
const CLARITY_SCRIPT_SRC = 'https://www.clarity.ms https://*.clarity.ms';
const CLARITY_CONNECT_SRC = 'https://*.clarity.ms https://c.bing.com';
const CLARITY_IMG_SRC = 'https://*.clarity.ms https://c.bing.com';

function buildContentSecurityPolicy(clarityEnabled: boolean): string {
  return [
    "default-src 'self'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
    "object-src 'none'",
    `img-src 'self' data: blob:${clarityEnabled ? ` ${CLARITY_IMG_SRC}` : ''}`,
    "font-src 'self'",
    "style-src 'self' 'unsafe-inline'",
    `script-src 'self'${clarityEnabled ? ` ${CLARITY_SCRIPT_SRC}` : ''}`,
    `connect-src 'self'${clarityEnabled ? ` ${CLARITY_CONNECT_SRC}` : ''}`,
    ...(clarityEnabled ? ["frame-src https://*.clarity.ms"] : []),
  ].join('; ');
}

const VISITOR_ID_PATTERN = /^[a-f0-9]{32}$/;

type RouteHandler = (req: Request, res: Response, next: NextFunction) => unknown | Promise<unknown>;

function route(handler: RouteHandler) {
  return (req: Request, res: Response, next: NextFunction): void => {
    void Promise.resolve()
      .then(() => handler(req, res, next))
      .catch(next);
  };
}

function bodyObject(req: Request): Record<string, unknown> {
  if (!req.body || typeof req.body !== 'object' || Array.isArray(req.body)) return {};
  return req.body as Record<string, unknown>;
}

function getSessionUser(res: Response): UserRow | null {
  const user = res.locals.user as UserRow | undefined;
  return user ?? null;
}

function requireUser(res: Response): UserRow {
  const user = getSessionUser(res);
  if (!user) {
    throw new AppError('AUTH_REQUIRED', 401, '请先登录');
  }
  return user;
}

function requireAdmin(res: Response): UserRow {
  const user = requireUser(res);
  if (user.role !== 'admin') {
    throw new AppError('FORBIDDEN', 403, '需要管理员权限');
  }
  return user;
}

function param(req: Request, name: string): string {
  const value = req.params[name];
  return typeof value === 'string' ? value : '';
}

function authResponse(result: AuthResult): AuthResponse {
  return { user: toSelfUser(result.user), tree: result.tree };
}

function setSessionCookie(res: Response, session: SessionResult, config: AppConfig): void {
  res.append('Set-Cookie', buildSessionCookie(session.token, session.expiresAt, config.cookieSecure));
}

function sendAuth(res: Response, status: number, result: AuthResult, config: AppConfig): void {
  setSessionCookie(res, result.session, config);
  res.status(status).json(authResponse(result));
}

function staticCacheHeaders(res: Response, filePath: string): void {
  const normalized = filePath.replace(/\\/g, '/');
  if (/\/assets\/[^/]+-[A-Za-z0-9_-]{8,}\.(?:js|css)$/.test(normalized)) {
    res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
    return;
  }
  if (/\/assets\//.test(normalized)) {
    res.setHeader('Cache-Control', 'public, max-age=604800');
    return;
  }
  if (normalized.endsWith('.html')) {
    res.setHeader('Cache-Control', 'no-cache');
    return;
  }
  res.setHeader('Cache-Control', 'public, max-age=3600');
}

export interface CreateAppOptions {
  db: DatabaseSync;
  config: AppConfig;
  /** Serve the built web app from apps/web/dist. Disable for API-only tests. */
  serveStatic?: boolean;
}

export function createApp({ db, config, serveStatic = false }: CreateAppOptions): express.Express {
  const app = express();
  app.disable('x-powered-by');
  const csp = buildContentSecurityPolicy(Boolean(config.clarityProjectId));
  if (config.trustProxy !== false) {
    app.set('trust proxy', config.trustProxy);
  }

  // Reject non-canonical paths like `//api/admin/overview`, `/./`, `/../`, or
  // backslash variants early. Express would otherwise fall through to the SPA
  // and answer 200 HTML for an API-looking URL.
  app.use((req: Request, res: Response, next: NextFunction) => {
    const originalPath = req.originalUrl.split('?')[0] ?? '';
    const rawPath = originalPath.replace(/\\/g, '/');
    if (
      originalPath.includes('\\') ||
      rawPath.startsWith('//') ||
      rawPath.includes('/./') ||
      rawPath.includes('/../')
    ) {
      res.status(404).json(toErrorBody(new AppError('NOT_FOUND', 404, '接口不存在')));
      return;
    }
    next();
  });

  // Shared limiters (single-instance, in-memory).
  const loginIpLimiter = new RateLimiter();
  const loginUserLimiter = new RateLimiter();
  const registerIpLimiter = new RateLimiter();
  const changePasswordLimiter = new RateLimiter();
  const messageIpLimiter = new RateLimiter();
  const messageIpHourLimiter = new RateLimiter();
  const treeWriteLimiter = new RateLimiter();
  const treeCreateIpLimiter = new RateLimiter();
  const ownerActionLimiter = new RateLimiter();
  const adminLimiter = new RateLimiter();

  app.use((req: Request, res: Response, next: NextFunction) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=()');
    res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
    if (config.isProduction) {
      res.setHeader('Content-Security-Policy', csp);
    }
    next();
  });
  app.use(compression());

  // Same-origin guard for mutating API calls in production (CSRF defence-in-depth).
  app.use('/api', (req: Request, _res: Response, next: NextFunction) => {
    if (!config.isProduction) return next();
    if (req.method === 'GET' || req.method === 'HEAD' || req.method === 'OPTIONS') return next();
    const origin = req.get('origin');
    if (!origin) return next();
    try {
      const originHost = new URL(origin).host.toLowerCase();
      const allowed = new Set<string>();
      const host = req.get('host');
      if (host) allowed.add(host.toLowerCase());
      if (config.publicBaseUrl) allowed.add(new URL(config.publicBaseUrl).host.toLowerCase());
      if (allowed.has(originHost)) return next();
    } catch {
      // fall through to rejection
    }
    next(new AppError('ORIGIN_MISMATCH', 403, '请求来源校验失败，请刷新页面后重试'));
  });

  app.use('/api', express.json({ limit: '16kb' }));

  // Request context: visitor cookie + session resolution. No DB access for static assets.
  app.use('/api', (req: Request, res: Response, next: NextFunction) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      const cookies = parseCookies(req.headers.cookie);
      let visitorId = cookies['gt_visitor'];
      if (!visitorId || !VISITOR_ID_PATTERN.test(visitorId)) {
        visitorId = generateVisitorId();
        res.append('Set-Cookie', buildVisitorCookie(visitorId, config.cookieSecure));
      }
      res.locals.visitorId = visitorId;

      const sessionToken = cookies[SESSION_COOKIE_NAME];
      if (sessionToken) {
        const resolved = resolveSession(db, sessionToken, new Date());
        if (resolved) {
          res.locals.user = resolved.user;
          res.locals.sessionTokenHash = resolved.tokenHash;
        } else {
          res.append('Set-Cookie', buildClearSessionCookie(config.cookieSecure));
        }
      }
      next();
    } catch (error) {
      next(error);
    }
  });

  /* ------------------------------------------------------------------ */
  /* Health                                                              */
  /* ------------------------------------------------------------------ */

  app.get(
    '/api/health',
    route((_req, res) => {
      res.json({ ok: true, now: new Date().toISOString() });
    }),
  );

  /* ------------------------------------------------------------------ */
  /* Auth                                                                */
  /* ------------------------------------------------------------------ */

  app.post(
    '/api/auth/register',
    rateLimitMiddleware({ limiter: registerIpLimiter, bucket: 'register-ip', limit: 10, windowMs: 60 * 60 * 1000 }),
    route(async (req, res) => {
      const input = bodyObject(req);
      const result = await registerAccount(
        db,
        { username: input.username, password: input.password },
        new Date(),
        req.get('user-agent') ?? null,
      );
      sendAuth(res, 201, result, config);
    }),
  );

  app.post(
    '/api/auth/login',
    // IP-level cap bounds password-hashing work (60 requests / 10 minutes).
    rateLimitMiddleware({ limiter: loginIpLimiter, bucket: 'login-ip', limit: 60, windowMs: 10 * 60 * 1000 }),
    route(async (req, res) => {
      const input = bodyObject(req);
      const rawUsername = typeof input.username === 'string' ? input.username : '';
      const usernameKey = rawUsername.normalize('NFKC').trim().toLowerCase() || 'unknown';
      const failureKey = `login-fail-user:${usernameKey}`;

      // Verify the password FIRST, then count only failed attempts. This prevents an
      // attacker from locking a known account (e.g. `admin`) out by sending a handful of
      // wrong passwords: the right password still succeeds and resets the failure counter.
      // Brute-force attempts are still capped per username and per IP.
      let result;
      try {
        result = await loginAccount(
          db,
          { username: input.username, password: input.password },
          new Date(),
          req.get('user-agent') ?? null,
        );
      } catch (error) {
        if (error instanceof AppError && error.code === 'INVALID_CREDENTIALS') {
          const attempt = loginUserLimiter.consume(failureKey, 10, 10 * 60 * 1000);
          if (!attempt.allowed) {
            res.setHeader('Retry-After', String(attempt.retryAfterSeconds));
            throw new AppError('RATE_LIMITED', 429, '登录尝试有点频繁，请稍后再试');
          }
        }
        throw error;
      }
      loginUserLimiter.reset(failureKey);
      sendAuth(res, 200, result, config);
    }),
  );

  app.post(
    '/api/auth/logout',
    route((req, res) => {
      const cookies = parseCookies(req.headers.cookie);
      deleteSessionByToken(db, cookies[SESSION_COOKIE_NAME]);
      res.append('Set-Cookie', buildClearSessionCookie(config.cookieSecure));
      res.json({ ok: true });
    }),
  );

  app.get(
    '/api/auth/me',
    route((_req, res) => {
      res.json(getMeResponse(db, getSessionUser(res)));
    }),
  );

  app.post(
    '/api/auth/change-password',
    rateLimitMiddleware({
      limiter: changePasswordLimiter,
      bucket: 'change-password-ip',
      limit: 20,
      windowMs: 15 * 60 * 1000,
    }),
    route(async (req, res) => {
      const user = requireUser(res);
      const tokenHash = res.locals.sessionTokenHash as string;
      const input = bodyObject(req) as Partial<ChangePasswordRequest>;
      await changeAccountPassword(
        db,
        user,
        tokenHash,
        { currentPassword: input.currentPassword, newPassword: input.newPassword },
        new Date(),
      );
      res.json({ ok: true });
    }),
  );

  /* ------------------------------------------------------------------ */
  /* Trees                                                               */
  /* ------------------------------------------------------------------ */

  app.get(
    '/api/trees/:shareCode',
    route((req, res) => {
      const detail = getTreeDetail(db, param(req, 'shareCode'), getSessionUser(res), new Date());
      res.json(detail);
    }),
  );

  app.post(
    '/api/trees',
    rateLimitMiddleware({ limiter: treeWriteLimiter, bucket: 'tree-write-ip', limit: 30, windowMs: 10 * 60 * 1000 }),
    route((req, res) => {
      const user = requireUser(res);
      // Production-only daily IP cap on planting trees (anti-abuse for throwaway
      // accounts created from the same address). Counted AFTER authentication so
      // unauthenticated/failed requests cannot burn a shared NAT's daily quota.
      // Per-account churn is capped durably in createTree via tree_creation_log.
      if (config.isProduction) {
        const limit = treeCreateIpLimiter.consume(
          `tree-create-ip-day:${req.ip ?? 'unknown'}`,
          20,
          24 * 60 * 60 * 1000,
        );
        if (!limit.allowed) {
          res.setHeader('Retry-After', String(limit.retryAfterSeconds));
          throw new AppError('RATE_LIMITED', 429, '今天种的树有点多，明天再来吧');
        }
      }
      const input = bodyObject(req);
      const result = createTree(
        db,
        user,
        { title: input.title, unlockAt: input.unlockAt },
        new Date(),
        config.extraBlockedWords,
      );
      res.status(201).json(result);
    }),
  );

  app.patch(
    '/api/trees/:shareCode',
    rateLimitMiddleware({ limiter: treeWriteLimiter, bucket: 'tree-write-ip', limit: 30, windowMs: 10 * 60 * 1000 }),
    route((req, res) => {
      const user = requireUser(res);
      const input = bodyObject(req) as Partial<UpdateTreeRequest>;
      const result = updateTreeTitle(
        db,
        user,
        param(req, 'shareCode'),
        { title: input.title },
        new Date(),
        config.extraBlockedWords,
      );
      res.json(result);
    }),
  );

  app.delete(
    '/api/trees/:shareCode',
    rateLimitMiddleware({ limiter: treeWriteLimiter, bucket: 'tree-write-ip', limit: 30, windowMs: 10 * 60 * 1000 }),
    route((req, res) => {
      const user = requireUser(res);
      const input = bodyObject(req) as Partial<DeleteTreeRequest>;
      const result = deleteTree(db, user, param(req, 'shareCode'), { confirmTitle: input.confirmTitle });
      res.json(result);
    }),
  );

  /* ------------------------------------------------------------------ */
  /* Messages                                                            */
  /* ------------------------------------------------------------------ */

  app.post(
    '/api/trees/:shareCode/messages',
    rateLimitMiddleware({ limiter: messageIpLimiter, bucket: 'message-ip', limit: 40, windowMs: 60 * 1000 }),
    rateLimitMiddleware({
      limiter: messageIpHourLimiter,
      bucket: 'message-ip-hour',
      limit: 120,
      windowMs: 60 * 60 * 1000,
    }),
    route((req, res) => {
      const input = bodyObject(req);
      const result = createMessage(
        db,
        { user: getSessionUser(res), visitorId: String(res.locals.visitorId) },
        param(req, 'shareCode'),
        {
          content: input.content,
          anonymous: input.anonymous,
          nickname: input.nickname,
          clientRequestId: input.clientRequestId,
        },
        new Date(),
        config.extraBlockedWords,
      );
      res.status(result.status).json(result.body);
    }),
  );

  app.post(
    '/api/trees/:shareCode/messages/:messageId/open',
    rateLimitMiddleware({
      limiter: ownerActionLimiter,
      bucket: 'owner-action-ip',
      limit: 180,
      windowMs: 60 * 1000,
    }),
    route((req, res) => {
      const user = requireUser(res);
      const result = openMessage(db, user, param(req, 'shareCode'), param(req, 'messageId'), new Date());
      res.json(result);
    }),
  );

  app.get(
    '/api/trees/:shareCode/collection',
    rateLimitMiddleware({
      limiter: ownerActionLimiter,
      bucket: 'owner-action-ip',
      limit: 180,
      windowMs: 60 * 1000,
    }),
    route((req, res) => {
      const user = requireUser(res);
      const result = getCollection(db, user, param(req, 'shareCode'), new Date());
      res.json(result);
    }),
  );

  app.delete(
    '/api/trees/:shareCode/messages/:messageId',
    rateLimitMiddleware({
      limiter: ownerActionLimiter,
      bucket: 'owner-action-ip',
      limit: 180,
      windowMs: 60 * 1000,
    }),
    route((req, res) => {
      const user = requireUser(res);
      const result = deleteOpenedMessage(db, user, param(req, 'shareCode'), param(req, 'messageId'), new Date());
      res.json(result);
    }),
  );

  app.post(
    '/api/trees/:shareCode/messages/:messageId/report',
    rateLimitMiddleware({
      limiter: ownerActionLimiter,
      bucket: 'owner-action-ip',
      limit: 180,
      windowMs: 60 * 1000,
    }),
    route((req, res) => {
      const user = requireUser(res);
      const input = bodyObject(req) as Partial<ReportMessageRequest>;
      const result = reportMessage(
        db,
        user,
        param(req, 'shareCode'),
        param(req, 'messageId'),
        { reason: input.reason, detail: input.detail },
        new Date(),
      );
      res.status(result.status).json(result.body);
    }),
  );

  /* ------------------------------------------------------------------ */
  /* Admin                                                               */
  /* ------------------------------------------------------------------ */

  app.use(
    '/api/admin',
    rateLimitMiddleware({ limiter: adminLimiter, bucket: 'admin-ip', limit: 300, windowMs: 60 * 1000 }),
    (_req: Request, res: Response, next: NextFunction) => {
      try {
        requireAdmin(res);
        next();
      } catch (error) {
        next(error);
      }
    },
  );

  app.get(
    '/api/admin/overview',
    route((_req, res) => {
      res.json(getAdminOverview(db, new Date()));
    }),
  );

  app.get(
    '/api/admin/reports',
    route((req, res) => {
      const { limit, offset } = parsePagination(req.query.limit, req.query.offset);
      res.json(listAdminReports(db, { status: req.query.status, limit, offset }));
    }),
  );

  app.patch(
    '/api/admin/reports/:reportId',
    route((req, res) => {
      const admin = requireAdmin(res);
      const input = bodyObject(req);
      const result = resolveAdminReport(db, param(req, 'reportId'), { action: input.action }, admin, new Date());
      res.json(result);
    }),
  );

  app.get(
    '/api/admin/users',
    route((req, res) => {
      const { limit, offset } = parsePagination(req.query.limit, req.query.offset);
      res.json(
        listAdminUsers(db, {
          query: req.query.query,
          role: req.query.role,
          status: req.query.status,
          limit,
          offset,
        }),
      );
    }),
  );

  app.patch(
    '/api/admin/users/:userId',
    route((req, res) => {
      const admin = requireAdmin(res);
      const input = bodyObject(req);
      const result = updateAdminUser(
        db,
        param(req, 'userId'),
        { status: input.status, role: input.role },
        admin,
        new Date(),
      );
      res.json(result);
    }),
  );

  app.post(
    '/api/admin/users/:userId/reset-password',
    route(async (req, res) => {
      const admin = requireAdmin(res);
      const input = bodyObject(req);
      const result = await resetAdminUserPassword(db, param(req, 'userId'), { newPassword: input.newPassword }, admin);
      res.json(result);
    }),
  );

  app.delete(
    '/api/admin/users/:userId',
    route((req, res) => {
      const admin = requireAdmin(res);
      res.json(deleteAdminUser(db, param(req, 'userId'), admin));
    }),
  );

  app.get(
    '/api/admin/trees',
    route((req, res) => {
      const { limit, offset } = parsePagination(req.query.limit, req.query.offset);
      res.json(
        listAdminTrees(
          db,
          { query: req.query.query, status: req.query.status, limit, offset },
          new Date(),
        ),
      );
    }),
  );

  app.patch(
    '/api/admin/trees/:shareCode',
    route((req, res) => {
      requireAdmin(res);
      const input = bodyObject(req);
      res.json(updateAdminTreeStatus(db, param(req, 'shareCode'), { status: input.status }, new Date()));
    }),
  );

  app.delete(
    '/api/admin/trees/:shareCode',
    route((req, res) => {
      requireAdmin(res);
      res.json(adminDeleteTree(db, param(req, 'shareCode')));
    }),
  );

  app.use('/api', (_req: Request, _res: Response, next: NextFunction) => {
    next(new AppError('NOT_FOUND', 404, '接口不存在'));
  });

  /* ------------------------------------------------------------------ */
  /* Static assets + SPA (production)                                    */
  /* ------------------------------------------------------------------ */

  const indexPath = path.join(config.webDistDir, 'index.html');
  const indexTemplate = serveStatic && fs.existsSync(indexPath) ? fs.readFileSync(indexPath, 'utf8') : null;

  if (indexTemplate) {
    app.use(
      express.static(config.webDistDir, {
        index: false,
        fallthrough: true,
        setHeaders: staticCacheHeaders,
      }),
    );

    app.use((req: Request, res: Response, next: NextFunction) => {
      if (req.method !== 'GET' && req.method !== 'HEAD') return next();
      if (req.path.startsWith('/api/') || req.path === '/api') return next();
      if (req.path.startsWith('/assets/')) return next();
      // Missing files with an extension should 404 rather than render the SPA.
      const lastSegment = req.path.split('/').pop() ?? '';
      if (/\.[a-zA-Z0-9]{1,8}$/.test(lastSegment)) return next();
      try {
        const origin = resolveOrigin(config, req.protocol, req.get('host'));
        const meta = resolvePageMeta(db, req.path, origin);
        const html = renderMetaHtml(indexTemplate, meta, origin, undefined, config.clarityProjectId);
        res.status(200);
        res.setHeader('Cache-Control', 'no-cache');
        res.type('html').send(html);
      } catch (error) {
        next(error);
      }
    });
  }

  app.use((req: Request, res: Response) => {
    if (req.path.startsWith('/api')) {
      res.status(404).json(toErrorBody(new AppError('NOT_FOUND', 404, '接口不存在')));
      return;
    }
    if (req.method === 'GET' && req.path === '/' && !indexTemplate) {
      res
        .status(503)
        .type('text/plain; charset=utf-8')
        .send('Web 前端尚未构建。请先运行 npm run build，或使用 npm run dev 进行开发。');
      return;
    }
    res.status(404).type('text/plain; charset=utf-8').send('Not found');
  });

  // Central error handler. Never leak stack traces or internal details to clients.
  app.use((error: unknown, req: Request, res: Response, next: NextFunction) => {
    if (res.headersSent) {
      next(error);
      return;
    }
    if (error instanceof AppError) {
      if (req.path.startsWith('/api')) {
        res.status(error.httpStatus).json(toErrorBody(error));
      } else {
        res.status(error.httpStatus).type('text/plain; charset=utf-8').send(error.message);
      }
      return;
    }

    const maybe = error as { type?: string; status?: number; statusCode?: number };
    const status = maybe?.status ?? maybe?.statusCode;
    if (maybe?.type === 'entity.too.large' || status === 413) {
      res.status(413).json(toErrorBody(new AppError('PAYLOAD_TOO_LARGE', 413, '请求内容过大')));
      return;
    }
    if (maybe?.type === 'entity.parse.failed' || (error instanceof SyntaxError && status === 400)) {
      res.status(400).json(toErrorBody(validationError('请求格式不正确')));
      return;
    }
    // Unsupported charset / encoding / malformed body from body-parser should be a client error,
    // never a 500.
    if (
      status === 400 ||
      status === 415 ||
      maybe?.type === 'charset.unsupported' ||
      maybe?.type === 'encoding.unsupported'
    ) {
      res.status(400).json(toErrorBody(validationError('请求格式不正确')));
      return;
    }

    console.error(`[error] ${req.method} ${req.path}`, error);
    if (req.path.startsWith('/api')) {
      res.status(500).json(toErrorBody(new AppError('INTERNAL_ERROR', 500, '服务暂时开小差了，请稍后再试')));
    } else {
      res.status(500).type('text/plain; charset=utf-8').send('服务暂时不可用，请稍后再试');
    }
  });

  return app;
}

export { createSession, type TreeRow };
