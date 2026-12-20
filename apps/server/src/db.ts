import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { generateRecoveryCode } from './model.js';

const SCHEMA = `
CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  username TEXT NOT NULL,
  username_key TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'user' CHECK (role IN ('user', 'admin')),
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'disabled')),
  created_at TEXT NOT NULL,
  last_login_at TEXT,
  recovery_code TEXT NOT NULL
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

-- Records tree creations (including trees later deleted) so one account cannot
-- churn out meaningless trees indefinitely; bounded by a rolling 24h window.
CREATE TABLE IF NOT EXISTS tree_creation_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_tree_creation_user ON tree_creation_log(user_id, created_at);

-- Durable per-sender anti-abuse history. Unlike counting live messages rows, this
-- survives message deletion and tree deletion, so the 24h volume cap and the
-- duplicate-content check cannot be reset by deleting a tree or a wish.
CREATE TABLE IF NOT EXISTS message_abuse_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  sender_key TEXT NOT NULL,
  content_key TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_message_abuse_sender ON message_abuse_log(sender_key, created_at);
CREATE INDEX IF NOT EXISTS idx_message_abuse_content ON message_abuse_log(sender_key, content_key, created_at);

CREATE TABLE IF NOT EXISTS messages (
  id TEXT PRIMARY KEY,
  tree_id TEXT NOT NULL REFERENCES trees(id) ON DELETE CASCADE,
  slot INTEGER NOT NULL,
  sender_key TEXT NOT NULL,
  sender_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  content TEXT NOT NULL,
  anonymous INTEGER NOT NULL DEFAULT 0 CHECK (anonymous IN (0, 1)),
  display_name TEXT NOT NULL,
  created_at TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'deleted')),
  deleted_at TEXT,
  client_request_id TEXT NOT NULL,
  UNIQUE (tree_id, slot),
  UNIQUE (tree_id, sender_key, client_request_id)
);
CREATE INDEX IF NOT EXISTS idx_messages_tree_slot ON messages(tree_id, slot);
CREATE INDEX IF NOT EXISTS idx_messages_tree_sender ON messages(tree_id, sender_key, created_at);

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

PRAGMA user_version = 2;
`;

/**
 * Adds the persistent identity-confirmation code to existing databases and
 * backfills it for accounts created before this feature. Fresh databases
 * already have the NOT NULL column from SCHEMA.
 */
function migrateRecoveryCodes(db: DatabaseSync): void {
  const columns = db.prepare('PRAGMA table_info(users)').all() as unknown as Array<{ name: string }>;
  if (!columns.some((column) => column.name === 'recovery_code')) {
    db.exec('ALTER TABLE users ADD COLUMN recovery_code TEXT');
  }

  const missing = db
    .prepare("SELECT id FROM users WHERE recovery_code IS NULL OR recovery_code = ''")
    .all() as unknown as Array<{ id: string }>;
  if (missing.length > 0) {
    const existing = db
      .prepare("SELECT recovery_code FROM users WHERE recovery_code IS NOT NULL AND recovery_code != ''")
      .all() as unknown as Array<{ recovery_code: string }>;
    const used = new Set(existing.map((row) => row.recovery_code));
    const update = db.prepare('UPDATE users SET recovery_code = ? WHERE id = ?');
    for (const row of missing) {
      let code = generateRecoveryCode();
      let attempts = 0;
      while (used.has(code) && attempts < 20) {
        code = generateRecoveryCode();
        attempts += 1;
      }
      if (used.has(code)) throw new Error('Unable to allocate a unique identity code while migrating users');
      used.add(code);
      update.run(code, row.id);
    }
  }

  db.exec(
    'CREATE UNIQUE INDEX IF NOT EXISTS idx_users_recovery_code ON users(recovery_code) WHERE recovery_code IS NOT NULL',
  );
}

function restrictPermissions(filePath: string, mode: number): void {
  try {
    if (fs.existsSync(filePath)) fs.chmodSync(filePath, mode);
  } catch {
    // Windows / filesystems without POSIX modes: best effort only.
  }
}

export function openDatabase(dbPath: string): DatabaseSync {
  // Keep the data directory and SQLite files private to the service user on POSIX hosts.
  fs.mkdirSync(path.dirname(dbPath), { recursive: true, mode: 0o700 });
  const db = new DatabaseSync(dbPath);
  db.exec('PRAGMA journal_mode = WAL;');
  db.exec('PRAGMA foreign_keys = ON;');
  db.exec('PRAGMA busy_timeout = 5000;');
  db.exec('PRAGMA synchronous = NORMAL;');
  db.exec(SCHEMA);
  migrateRecoveryCodes(db);
  restrictPermissions(dbPath, 0o600);
  restrictPermissions(`${dbPath}-wal`, 0o600);
  restrictPermissions(`${dbPath}-shm`, 0o600);
  return db;
}

export function closeDatabase(db: DatabaseSync): void {
  try {
    db.close();
  } catch {
    // already closed
  }
}
