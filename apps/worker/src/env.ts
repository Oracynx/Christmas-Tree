/**
 * Minimal structural types for the Cloudflare Workers runtime + D1.
 *
 * We intentionally do not depend on `@cloudflare/workers-types` so the worker
 * can be typechecked with the repo's existing TypeScript install and no extra
 * global type packages. The shapes below match the public Workers / D1 API.
 */

export interface D1Meta {
  changes?: number;
  duration?: number;
  last_row_id?: number;
  rows_read?: number;
  rows_written?: number;
  [key: string]: unknown;
}

export interface D1Result<T = unknown> {
  results?: T[];
  success?: boolean;
  meta?: D1Meta;
  error?: string;
}

export interface D1PreparedStatement {
  bind(...values: unknown[]): D1PreparedStatement;
  first<T = Record<string, unknown>>(colName?: string): Promise<T | null>;
  all<T = Record<string, unknown>>(): Promise<D1Result<T>>;
  run<T = Record<string, unknown>>(): Promise<D1Result<T>>;
}

export interface D1Database {
  prepare(query: string): D1PreparedStatement;
  exec(query: string): Promise<{ count?: number; duration?: number }>;
  batch<T = unknown>(statements: D1PreparedStatement[]): Promise<D1Result<T>[]>;
}

/** A service/asset binding with a `fetch` entrypoint (e.g. `env.ASSETS`). */
export interface Fetcher {
  fetch(request: Request): Promise<Response>;
}

export interface ExecutionContext {
  waitUntil(promise: Promise<unknown>): void;
  passThroughOnException(): void;
}

export interface Env {
  /** D1 database binding (see `wrangler.jsonc` → `d1_databases[].binding = "DB"`). */
  DB: D1Database;
  /** Static assets binding for `apps/web/dist` (declared in `wrangler.jsonc`). */
  ASSETS: Fetcher;
  /** Administrator username used when lazily creating the first admin (default: `admin`). */
  ADMIN_USERNAME?: string;
  /** Administrator password secret. If unset, normal user features still work but no admin is created. */
  ADMIN_PASSWORD?: string;
  /** Optional canonical public origin, e.g. `https://tree.example.com` (used for OG/meta URLs). */
  PUBLIC_BASE_URL?: string;
  /** Optional extra blocked words, comma separated (mirrors the Node server's BLOCKED_WORDS). */
  BLOCKED_WORDS?: string;
  /** Optional Microsoft Clarity project id; unset/empty disables analytics. */
  CLARITY_PROJECT_ID?: string;
  /** Optional cookie Secure override: "1"/"true"/"0"/"false". Defaults to the request protocol (HTTPS → Secure). */
  COOKIE_SECURE?: string;
  [key: string]: unknown;
}

export interface ExportedWorker {
  fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response>;
}
