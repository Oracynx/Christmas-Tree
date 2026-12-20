-- Optional reference schema for the Cloudflare Workers + D1 version.
--
-- The Worker creates these tables automatically on the first database-backed
-- request (`ensureSchema` in apps/worker/src/db.ts), so you do NOT need to run
-- this file for a normal deployment. It is provided for operators who prefer
-- to apply the schema manually:
--
--   npx wrangler d1 execute christmas-tree --remote --file=apps/worker/migrations/0001_init.sql
--
-- Keep this file in sync with SCHEMA in apps/worker/src/db.ts.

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
