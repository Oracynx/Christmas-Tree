import {
  ADMIN_SESSION_TTL_HOURS,
  AppError,
  USER_SESSION_TTL_HOURS,
  parseUsername,
  validatePassword,
  validationError,
} from '@gift-tree/core';
import type { Env } from './env';
import { errorMessage, isUniqueError, dbFirst } from './db';
import { generateRecoveryCode, generateSessionToken, newId, toTreeSummary, type TreeRow, type UserRow } from './model';
import { hashPassword, sha256Hex, verifyDummyPassword, verifyPassword } from './crypto';
import {
  findTreeByOwnerId,
  findUserById,
  findUserByUsernameKey,
} from './queries';

export { hashPassword, verifyPassword };

/* ------------------------------------------------------------------ */
/* Sessions                                                            */
/* ------------------------------------------------------------------ */

export function sessionTtlMs(role: 'user' | 'admin'): number {
  const hours = role === 'admin' ? ADMIN_SESSION_TTL_HOURS : USER_SESSION_TTL_HOURS;
  return hours * 60 * 60 * 1000;
}

export interface SessionResult {
  token: string;
  expiresAt: Date;
}

/**
 * Creates a session. The raw token is returned to the caller for the cookie;
 * only its SHA-256 hash is stored. Expired rows are pruned and each account is
 * limited to the 20 most recent sessions (same policy as the Node server).
 */
export async function createSession(
  env: Env,
  user: UserRow,
  userAgent: string | null,
  now: Date,
): Promise<SessionResult> {
  const db = env.DB;
  const token = generateSessionToken();
  const tokenHash = await sha256Hex(token);
  const expiresAt = new Date(now.getTime() + sessionTtlMs(user.role));
  const ua = userAgent ? userAgent.replace(/[\u0000-\u001f\u007f]/g, '').slice(0, 240) : null;

  await db.batch([
    db.prepare('DELETE FROM sessions WHERE expires_at <= ?').bind(now.toISOString()),
    db
      .prepare(
        'INSERT INTO sessions (token_hash, user_id, created_at, expires_at, user_agent) VALUES (?, ?, ?, ?, ?)',
      )
      .bind(tokenHash, user.id, now.toISOString(), expiresAt.toISOString(), ua),
    db
      .prepare(
        `DELETE FROM sessions
         WHERE user_id = ? AND token_hash NOT IN (
           SELECT token_hash FROM sessions WHERE user_id = ? ORDER BY created_at DESC LIMIT 20
         )`,
      )
      .bind(user.id, user.id),
  ]);

  return { token, expiresAt };
}

export interface ResolvedSession {
  user: UserRow;
  tokenHash: string;
}

export async function resolveSession(
  db: Env['DB'],
  token: string | undefined,
  now: Date,
): Promise<ResolvedSession | null> {
  if (!token || token.length < 20 || token.length > 200) return null;
  const tokenHash = await sha256Hex(token);
  const session = await dbFirst<{ token_hash: string; user_id: string; expires_at: string }>(
    db,
    'SELECT token_hash, user_id, expires_at FROM sessions WHERE token_hash = ?',
    tokenHash,
  );
  if (!session) return null;
  if (Date.parse(session.expires_at) <= now.getTime()) {
    await db.prepare('DELETE FROM sessions WHERE token_hash = ?').bind(tokenHash).run();
    return null;
  }
  const user = await findUserById(db, session.user_id);
  if (!user || user.status !== 'active') {
    await db.prepare('DELETE FROM sessions WHERE user_id = ?').bind(session.user_id).run();
    return null;
  }
  return { user, tokenHash };
}

export async function deleteSessionByToken(db: Env['DB'], token: string | undefined): Promise<void> {
  if (!token) return;
  const tokenHash = await sha256Hex(token);
  await db.prepare('DELETE FROM sessions WHERE token_hash = ?').bind(tokenHash).run();
}

export async function deleteUserSessions(
  db: Env['DB'],
  userId: string,
  exceptTokenHash?: string,
): Promise<void> {
  if (exceptTokenHash) {
    await db
      .prepare('DELETE FROM sessions WHERE user_id = ? AND token_hash != ?')
      .bind(userId, exceptTokenHash)
      .run();
  } else {
    await db.prepare('DELETE FROM sessions WHERE user_id = ?').bind(userId).run();
  }
}

/* ------------------------------------------------------------------ */
/* Account operations                                                  */
/* ------------------------------------------------------------------ */

export interface AuthResult {
  user: UserRow;
  tree: ReturnType<typeof toTreeSummary> | null;
  session: SessionResult;
}

function parsePasswordField(raw: unknown, field: string, usernameKey?: string): string {
  try {
    return validatePassword(raw, usernameKey ? { usernameKey } : {});
  } catch (error) {
    if (error instanceof AppError) throw validationError(error.message, field);
    throw error;
  }
}

const USERNAME_TAKEN = new AppError('USERNAME_TAKEN', 409, '这个用户名已经被使用了，换一个试试');

/**
 * Inserts a user with a unique identity-confirmation code. D1 does not offer
 * interactive transactions, so uniqueness is enforced by the UNIQUE constraints
 * on `username_key` and `recovery_code`; collisions are retried with a fresh
 * code (or mapped to USERNAME_TAKEN when the username is the conflicting column).
 */
async function insertUserWithUniqueCode(
  env: Env,
  input: {
    id: string;
    username: string;
    usernameKey: string;
    passwordHash: string;
    role: 'user' | 'admin';
    createdAt: string;
    lastLoginAt: string | null;
  },
): Promise<{ recoveryCode: string }> {
  const db = env.DB;
  for (let attempt = 0; attempt < 16; attempt += 1) {
    const recoveryCode = generateRecoveryCode();
    try {
      await db
        .prepare(
          `INSERT INTO users (id, username, username_key, password_hash, role, status, created_at, last_login_at, recovery_code)
           VALUES (?, ?, ?, ?, ?, 'active', ?, ?, ?)`,
        )
        .bind(
          input.id,
          input.username,
          input.usernameKey,
          input.passwordHash,
          input.role,
          input.createdAt,
          input.lastLoginAt,
          recoveryCode,
        )
        .run();
      return { recoveryCode };
    } catch (error) {
      if (!isUniqueError(error)) throw error;
      const message = errorMessage(error);
      if (message.includes('recovery_code')) continue;
      // Username (or primary key) collision: another request won the race.
      if (await findUserByUsernameKey(db, input.usernameKey)) throw USERNAME_TAKEN;
      if (message.includes('users.id') || message.includes('users.username')) throw USERNAME_TAKEN;
      throw error;
    }
  }
  throw new Error('Unable to allocate a unique identity code');
}

export async function registerAccount(
  env: Env,
  input: { username: unknown; password: unknown },
  now: Date,
  userAgent: string | null,
): Promise<AuthResult> {
  const db = env.DB;
  const parsed = parseUsername(input.username, { reserveCheck: true });
  const password = parsePasswordField(input.password, 'password', parsed.usernameKey);

  if (await findUserByUsernameKey(db, parsed.usernameKey)) throw USERNAME_TAKEN;

  const passwordHash = await hashPassword(password);
  const id = newId('u', 9);
  const createdAt = now.toISOString();
  await insertUserWithUniqueCode(env, {
    id,
    username: parsed.username,
    usernameKey: parsed.usernameKey,
    passwordHash,
    role: 'user',
    createdAt,
    lastLoginAt: createdAt,
  });

  const user = await findUserById(db, id);
  if (!user) throw new Error('Registered user could not be loaded');
  const session = await createSession(env, user, userAgent, now);
  return { user, tree: null, session };
}

export async function loginAccount(
  env: Env,
  input: { username: unknown; password: unknown },
  now: Date,
  userAgent: string | null,
): Promise<AuthResult> {
  const db = env.DB;
  const invalid = new AppError('INVALID_CREDENTIALS', 401, '用户名或密码不正确');
  if (typeof input.username !== 'string' || typeof input.password !== 'string') throw invalid;
  let parsed: ReturnType<typeof parseUsername>;
  try {
    parsed = parseUsername(input.username);
  } catch {
    throw invalid;
  }
  const password = input.password;
  if (!password || password.length > 200) throw invalid;

  const user = await findUserByUsernameKey(db, parsed.usernameKey);
  if (!user) {
    // Equalise timing so an unknown username is not distinguishable by latency.
    await verifyDummyPassword(password);
    throw invalid;
  }
  const passwordOk = await verifyPassword(password, user.password_hash);
  if (!passwordOk) throw invalid;
  if (user.status !== 'active') {
    throw new AppError('ACCOUNT_DISABLED', 403, '该账号已被停用，请联系管理员');
  }
  await db.prepare('UPDATE users SET last_login_at = ? WHERE id = ?').bind(now.toISOString(), user.id).run();
  const session = await createSession(env, user, userAgent, now);
  const tree = await findTreeByOwnerId(db, user.id);
  return { user, tree: tree ? toTreeSummary(tree) : null, session };
}

export async function changeAccountPassword(
  env: Env,
  user: UserRow,
  currentTokenHash: string,
  input: { currentPassword: unknown; newPassword: unknown },
  now: Date,
): Promise<void> {
  const db = env.DB;
  if (typeof input.currentPassword !== 'string' || !input.currentPassword) {
    throw validationError('请输入当前密码', 'currentPassword');
  }
  const currentOk = await verifyPassword(input.currentPassword, user.password_hash);
  if (!currentOk) {
    throw new AppError('INVALID_CURRENT_PASSWORD', 400, '当前密码不正确', 'currentPassword');
  }
  const newPassword = parsePasswordField(input.newPassword, 'newPassword', user.username_key);
  if (newPassword === input.currentPassword) {
    throw validationError('新密码不能与当前密码相同', 'newPassword');
  }
  const hash = await hashPassword(newPassword);
  await db.batch([
    db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').bind(hash, user.id),
    db.prepare('DELETE FROM sessions WHERE user_id = ? AND token_hash != ?').bind(user.id, currentTokenHash),
  ]);
  void now;
}

/* ------------------------------------------------------------------ */
/* Admin bootstrap (lazy; existing admin is never overwritten)         */
/* ------------------------------------------------------------------ */

export type AdminBootstrapState =
  | 'exists'
  | 'created'
  | 'not_configured'
  | 'invalid_config'
  | 'username_taken'
  | 'error';

export interface AdminIdentity {
  username: string;
  usernameKey: string;
}

/** The configured admin username (default `admin`) without validating it. */
export function resolveAdminUsername(env: Env): AdminIdentity {
  const raw = (typeof env.ADMIN_USERNAME === 'string' && env.ADMIN_USERNAME.trim()) || 'admin';
  try {
    const parsed = parseUsername(raw);
    return { username: parsed.username, usernameKey: parsed.usernameKey };
  } catch {
    return { username: raw, usernameKey: raw.normalize('NFKC').trim().toLowerCase() };
  }
}

/**
 * Makes sure an admin exists.
 *
 * - If any admin already exists it is left untouched (changing ADMIN_PASSWORD
 *   never resets an existing admin).
 * - Otherwise ADMIN_PASSWORD must be configured; the admin named by
 *   ADMIN_USERNAME (default `admin`) is created with a recovery code.
 * - Never throws: misconfiguration is logged and reported through the returned
 *   state so normal user flows keep working. `POST /api/auth/login` turns a
 *   missing/invalid admin config into a clear `ADMIN_NOT_CONFIGURED` error when
 *   someone tries to log in as the configured admin.
 */
export async function ensureAdmin(env: Env, now: Date): Promise<AdminBootstrapState> {
  try {
    if (!env.DB) return 'error';
    const db = env.DB;
    const existing = await dbFirst<UserRow>(
      db,
      "SELECT * FROM users WHERE role = 'admin' ORDER BY created_at ASC LIMIT 1",
    );
    if (existing) return 'exists';

    const rawPassword = typeof env.ADMIN_PASSWORD === 'string' ? env.ADMIN_PASSWORD : '';
    if (!rawPassword) return 'not_configured';

    const configuredUsername =
      (typeof env.ADMIN_USERNAME === 'string' && env.ADMIN_USERNAME.trim()) || 'admin';
    let parsedUsername: ReturnType<typeof parseUsername>;
    try {
      parsedUsername = parseUsername(configuredUsername);
    } catch (error) {
      console.error(`[admin] ADMIN_USERNAME 配置无效：${errorMessage(error)}`);
      return 'invalid_config';
    }
    let password: string;
    try {
      password = validatePassword(rawPassword, { usernameKey: parsedUsername.usernameKey });
    } catch (error) {
      const reason = error instanceof AppError ? error.message : errorMessage(error);
      console.error(`[admin] ADMIN_PASSWORD 不符合要求：${reason}`);
      return 'invalid_config';
    }

    const taken = await findUserByUsernameKey(db, parsedUsername.usernameKey);
    if (taken) {
      console.error(
        `[admin] ADMIN_USERNAME「${parsedUsername.username}」已被普通用户占用，无法创建管理员；请更换 ADMIN_USERNAME（已有管理员不会被覆盖）`,
      );
      return 'username_taken';
    }

    const passwordHash = await hashPassword(password);
    await insertUserWithUniqueCode(env, {
      id: newId('u', 9),
      username: parsedUsername.username,
      usernameKey: parsedUsername.usernameKey,
      passwordHash,
      role: 'admin',
      createdAt: now.toISOString(),
      lastLoginAt: null,
    });
    console.log(`[admin] 已按 ADMIN_USERNAME/ADMIN_PASSWORD 创建管理员账号「${parsedUsername.username}」`);
    return 'created';
  } catch (error) {
    // A concurrent request may have created the admin between our check and insert.
    try {
      if (env.DB) {
        const admin = await dbFirst<UserRow>(
          env.DB,
          "SELECT * FROM users WHERE role = 'admin' ORDER BY created_at ASC LIMIT 1",
        );
        if (admin) return 'exists';
      }
    } catch {
      // fall through to error state
    }
    console.error(`[admin] 管理员初始化失败：${errorMessage(error)}`);
    return 'error';
  }
}

/** User-agent value used for session records (raw header, sanitised in createSession). */
export function userAgentOf(request: Request): string | null {
  return request.headers.get('user-agent');
}

export type { TreeRow };
