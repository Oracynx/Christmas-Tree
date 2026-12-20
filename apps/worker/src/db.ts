import type { D1Database, D1PreparedStatement, Env } from './env';

/**
 * D1 schema. Kept in sync with `apps/worker/migrations/0001_init.sql` and, where
 * it matters for the API contract, with the Node server's SQLite schema.
 *
 * Differences from the Node schema and why:
 * - No `PRAGMA` statements (WAL / foreign_keys / user_version do not exist on D1).
 * - `users.recovery_code` is `NOT NULL UNIQUE` (D1 has no partial unique index
 *   requirement since every user always has a code on creation).
 * - `messages.content_key` stores `meaningfulText(content)` so the 24h
 *   duplicate-content guard can be enforced atomically inside the INSERT.
 * - Idempotency uses a partial unique index on active messages, matching the
 *   documented "same sender + tree + active message" semantics exactly.
 * - Foreign keys are declared for documentation/defence in depth, but all
 *   deletes are performed explicitly in `db.batch()` so cascades do not depend
 *   on D1's foreign-key enforcement settings.
 *
 * The schema is created lazily on the first database-backed request via a
 * single `CREATE TABLE IF NOT EXISTS` batch (`ensureSchema`). This is safe to
 * run concurrently: every statement is idempotent. No manual migration is
 * required; `migrations/0001_init.sql` is provided for operators who prefer
 * `wrangler d1 execute`.
 */
export const SCHEMA = `
CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  username TEXT NOT NULL,
  username_key TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'user' CHECK (role IN ('user', 'admin')),
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'disabled')),
  created_at TEXT NOT NULL,
  last_login_at TEXT,
  recovery_code TEXT NOT NULL UNIQUE
);

CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  user_agent TEXT
);
CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);
CREATE INDEX IF NOT EXISTS idx_sessions_expires ON sessions(expires_at);

CREATE TABLE IF NOT EXISTS trees (
  id TEXT PRIMARY KEY,
  share_code TEXT NOT NULL UNIQUE,
  owner_id TEXT NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  unlock_at TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'blocked')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_trees_created ON trees(created_at);

CREATE TABLE IF NOT EXISTS tree_creation_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_tree_creation_user ON tree_creation_log(user_id, created_at);

CREATE TABLE IF NOT EXISTS messages (
  id TEXT PRIMARY KEY,
  tree_id TEXT NOT NULL REFERENCES trees(id) ON DELETE CASCADE,
  slot INTEGER NOT NULL,
  sender_key TEXT NOT NULL,
  sender_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  content TEXT NOT NULL,
  content_key TEXT NOT NULL,
  anonymous INTEGER NOT NULL DEFAULT 0 CHECK (anonymous IN (0, 1)),
  display_name TEXT NOT NULL,
  created_at TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'deleted')),
  deleted_at TEXT,
  client_request_id TEXT NOT NULL,
  UNIQUE (tree_id, slot)
);
CREATE INDEX IF NOT EXISTS idx_messages_tree_slot ON messages(tree_id, slot);
CREATE INDEX IF NOT EXISTS idx_messages_tree_sender ON messages(tree_id, sender_key, created_at);
CREATE INDEX IF NOT EXISTS idx_messages_sender_created ON messages(sender_key, created_at);
CREATE UNIQUE INDEX IF NOT EXISTS idx_messages_idempotency ON messages(tree_id, sender_key, client_request_id) WHERE status = 'active';

CREATE TABLE IF NOT EXISTS opened_messages (
  tree_id TEXT NOT NULL REFERENCES trees(id) ON DELETE CASCADE,
  message_id TEXT NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
  owner_user_id TEXT NOT NULL,
  opened_at TEXT NOT NULL,
  PRIMARY KEY (tree_id, message_id)
);
CREATE INDEX IF NOT EXISTS idx_opened_tree ON opened_messages(tree_id);

CREATE TABLE IF NOT EXISTS reports (
  id TEXT PRIMARY KEY,
  tree_id TEXT NOT NULL REFERENCES trees(id) ON DELETE CASCADE,
  message_id TEXT NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
  reporter_user_id TEXT NOT NULL,
  reason TEXT NOT NULL,
  detail TEXT,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'dismissed', 'actioned')),
  created_at TEXT NOT NULL,
  resolved_at TEXT,
  resolved_by TEXT
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_reports_one_pending ON reports(message_id) WHERE status = 'pending';
CREATE INDEX IF NOT EXISTS idx_reports_message ON reports(message_id);
CREATE INDEX IF NOT EXISTS idx_reports_status ON reports(status, created_at);
`.trim();

/**
 * The schema split into individual statements. D1's `exec()` treats each LINE
 * as a separate query (so multi-line CREATE TABLE statements fail there), while
 * `batch()` with prepared statements accepts full multi-line statements and
 * runs them as one transaction. We therefore use a batch of prepared DDL
 * statements for lazy initialisation.
 */
export const SCHEMA_STATEMENTS: readonly string[] = SCHEMA.split(';')
  .map((statement) => statement.trim())
  .filter((statement) => statement.length > 0);

/**
 * Per-isolate lazy schema promise. Cloudflare reuses an isolate across requests,
 * so the CREATE TABLE batch runs once per isolate. A failed attempt resets the
 * promise so the next request retries.
 */
let schemaPromise: Promise<void> | null = null;

export function ensureSchema(env: Env): Promise<void> {
  if (!env.DB) return Promise.reject(new Error('D1 binding "DB" is not configured'));
  if (!schemaPromise) {
    const db = env.DB;
    schemaPromise = db
      .batch(SCHEMA_STATEMENTS.map((statement) => db.prepare(statement)))
      .then(() => undefined)
      .catch((error: unknown) => {
        schemaPromise = null;
        throw error;
      });
  }
  return schemaPromise;
}

/** Test helper: forget the cached schema promise (e.g. between mock databases). */
export function resetSchemaState(): void {
  schemaPromise = null;
}

export function errorMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  return String(error);
}

/** True for UNIQUE / PRIMARY KEY constraint failures (D1 and SQLite wording). */
export function isUniqueError(error: unknown): boolean {
  return /unique constraint failed|sqlite_constraint_unique|primary key/i.test(errorMessage(error));
}

export function escapeLike(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/%/g, '\\%').replace(/_/g, '\\_');
}

export async function dbFirst<T>(
  db: D1Database,
  sql: string,
  ...params: unknown[]
): Promise<T | null> {
  return db.prepare(sql).bind(...params).first<T>();
}

export async function dbAll<T>(
  db: D1Database,
  sql: string,
  ...params: unknown[]
): Promise<T[]> {
  const result = await db.prepare(sql).bind(...params).all<T>();
  return result.results ?? [];
}

export async function dbRun(
  db: D1Database,
  sql: string,
  ...params: unknown[]
): Promise<{ changes: number }> {
  const result = await db.prepare(sql).bind(...params).run();
  return { changes: Number(result.meta?.changes ?? 0) };
}

export async function dbBatch(
  db: D1Database,
  statements: D1PreparedStatement[],
): Promise<Array<{ changes: number; results: unknown[] }>> {
  const results = await db.batch(statements);
  return results.map((result) => ({
    changes: Number(result.meta?.changes ?? 0),
    results: result.results ?? [],
  }));
}
