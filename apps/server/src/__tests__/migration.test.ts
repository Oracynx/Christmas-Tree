import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, describe, expect, it } from 'vitest';
import { closeDatabase, openDatabase } from '../db.js';

const tempDirs: string[] = [];

function tempDbPath(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gift-tree-migration-'));
  tempDirs.push(dir);
  return path.join(dir, 'tree.sqlite');
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe('identity-code migration for existing databases', () => {
  it('adds recovery_code, backfills every existing user uniquely, and is idempotent', () => {
    const dbPath = tempDbPath();

    // Simulate a database created by the previous version (users table without recovery_code).
    const old = new DatabaseSync(dbPath);
    old.exec(`
      CREATE TABLE users (
        id TEXT PRIMARY KEY,
        username TEXT NOT NULL,
        username_key TEXT NOT NULL UNIQUE,
        password_hash TEXT NOT NULL,
        role TEXT NOT NULL DEFAULT 'user',
        status TEXT NOT NULL DEFAULT 'active',
        created_at TEXT NOT NULL,
        last_login_at TEXT
      );
      INSERT INTO users (id, username, username_key, password_hash, role, status, created_at, last_login_at)
      VALUES ('u_old_admin', 'admin', 'admin', 'hash1', 'admin', 'active', '2026-01-01T00:00:00.000Z', NULL),
             ('u_old_user', 'legacy', 'legacy', 'hash2', 'user', 'active', '2026-01-02T00:00:00.000Z', NULL);
    `);
    old.close();

    const db = openDatabase(dbPath);
    const rows = db.prepare('SELECT id, recovery_code FROM users ORDER BY id').all() as unknown as Array<{
      id: string;
      recovery_code: string | null;
    }>;
    expect(rows).toHaveLength(2);
    for (const row of rows) {
      expect(row.recovery_code).toMatch(/^[2-9A-HJ-NP-Z]{16}$/);
    }
    expect(rows[0]!.recovery_code).not.toBe(rows[1]!.recovery_code);

    // The unique index rejects a duplicate code, and re-opening does not alter existing codes.
    const firstCode = rows[0]!.recovery_code!;
    expect(() => db.prepare('UPDATE users SET recovery_code = ? WHERE id = ?').run(firstCode, 'u_old_user')).toThrow();
    const index = db
      .prepare("SELECT name FROM sqlite_master WHERE type = 'index' AND name = 'idx_users_recovery_code'")
      .get() as unknown as { name: string } | undefined;
    expect(index?.name).toBe('idx_users_recovery_code');
    closeDatabase(db);

    const reopened = openDatabase(dbPath);
    const again = reopened
      .prepare('SELECT id, recovery_code FROM users ORDER BY id')
      .all() as unknown as Array<{ id: string; recovery_code: string }>;
    expect(again.map((row) => row.recovery_code)).toEqual(rows.map((row) => row.recovery_code));
    closeDatabase(reopened);
  });
});
