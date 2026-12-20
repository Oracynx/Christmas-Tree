import crypto from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import {
  ADMIN_SESSION_TTL_HOURS,
  AppError,
  USER_SESSION_TTL_HOURS,
  parseUsername,
  validatePassword,
  validationError,
} from '@gift-tree/core';
import type { AppConfig } from './config.js';
import {
  findTreeByOwnerId,
  findUserById,
  findUserByUsernameKey,
} from './queries.js';
import {
  generateRecoveryCode,
  generateSessionToken,
  newId,
  sha256Hex,
  toTreeSummary,
  type UserRow,
} from './model.js';

export const SESSION_COOKIE_NAME = 'gt_session';
export const VISITOR_COOKIE_NAME = 'gt_visitor';
const VISITOR_COOKIE_MAX_AGE_SECONDS = 60 * 60 * 24 * 365;

const SCRYPT_N = 16_384;
const SCRYPT_R = 8;
const SCRYPT_P = 1;
const SCRYPT_KEY_LENGTH = 64;
const SCRYPT_MAX_MEM = 64 * 1024 * 1024;

function scryptAsync(password: string, salt: Buffer, keylen: number, options: crypto.ScryptOptions): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    crypto.scrypt(password, salt, keylen, options, (error, derivedKey) => {
      if (error) reject(error);
      else resolve(derivedKey);
    });
  });
}

async function deriveKey(password: string, salt: Buffer, cost: number, blockSize: number, parallelization: number, keylen: number): Promise<Buffer> {
  return scryptAsync(password, salt, keylen, {
    N: cost,
    r: blockSize,
    p: parallelization,
    maxmem: SCRYPT_MAX_MEM,
  });
}

export async function hashPassword(password: string): Promise<string> {
  const salt = crypto.randomBytes(16);
  const derived = await deriveKey(password, salt, SCRYPT_N, SCRYPT_R, SCRYPT_P, SCRYPT_KEY_LENGTH);
  return `scrypt$${SCRYPT_N}$${SCRYPT_R}$${SCRYPT_P}$${salt.toString('base64url')}$${derived.toString('base64url')}`;
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  try {
    const parts = stored.split('$');
    if (parts.length !== 6 || parts[0] !== 'scrypt') return false;
    const cost = Number.parseInt(parts[1] ?? '', 10);
    const blockSize = Number.parseInt(parts[2] ?? '', 10);
    const parallelization = Number.parseInt(parts[3] ?? '', 10);
    const salt = Buffer.from(parts[4] ?? '', 'base64url');
    const expected = Buffer.from(parts[5] ?? '', 'base64url');
    if (!Number.isFinite(cost) || !Number.isFinite(blockSize) || !Number.isFinite(parallelization)) return false;
    if (cost < 1024 || cost > 1_048_576 || blockSize < 1 || blockSize > 32 || parallelization < 1 || parallelization > 8) return false;
    if (expected.length === 0 || expected.length > 128) return false;
    const derived = await deriveKey(password, salt, cost, blockSize, parallelization, expected.length);
    return derived.length === expected.length && crypto.timingSafeEqual(derived, expected);
  } catch {
    return false;
  }
}

/** Used to keep timing roughly constant when a login username does not exist. */
const DUMMY_HASH = (() => {
  const salt = crypto.randomBytes(16);
  const derived = crypto.scryptSync('timing-equalisation-only', salt, SCRYPT_KEY_LENGTH, {
    N: SCRYPT_N,
    r: SCRYPT_R,
    p: SCRYPT_P,
    maxmem: SCRYPT_MAX_MEM,
  });
  return `scrypt$${SCRYPT_N}$${SCRYPT_R}$${SCRYPT_P}$${salt.toString('base64url')}$${derived.toString('base64url')}`;
})();

export async function verifyDummyPassword(password: string): Promise<void> {
  await verifyPassword(password, DUMMY_HASH);
}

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

export function createSession(db: DatabaseSync, user: UserRow, userAgent: string | null, now: Date): SessionResult {
  const token = generateSessionToken();
  const tokenHash = sha256Hex(token);
  const expiresAt = new Date(now.getTime() + sessionTtlMs(user.role));
  const ua = userAgent ? userAgent.replace(/[\u0000-\u001f\u007f]/g, '').slice(0, 240) : null;

  db.prepare('DELETE FROM sessions WHERE expires_at <= ?').run(now.toISOString());
  db.prepare(
    'INSERT INTO sessions (token_hash, user_id, created_at, expires_at, user_agent) VALUES (?, ?, ?, ?, ?)',
  ).run(tokenHash, user.id, now.toISOString(), expiresAt.toISOString(), ua);
  db.prepare(
    `DELETE FROM sessions
     WHERE user_id = ? AND token_hash NOT IN (
       SELECT token_hash FROM sessions WHERE user_id = ? ORDER BY created_at DESC LIMIT 20
     )`,
  ).run(user.id, user.id);

  return { token, expiresAt };
}

export interface ResolvedSession {
  user: UserRow;
  tokenHash: string;
}

export function resolveSession(db: DatabaseSync, token: string | undefined, now: Date): ResolvedSession | null {
  if (!token || token.length < 20 || token.length > 200) return null;
  const tokenHash = sha256Hex(token);
  const session = db
    .prepare('SELECT token_hash, user_id, expires_at FROM sessions WHERE token_hash = ?')
    .get(tokenHash) as unknown as { token_hash: string; user_id: string; expires_at: string } | undefined;
  if (!session) return null;
  if (Date.parse(session.expires_at) <= now.getTime()) {
    db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(tokenHash);
    return null;
  }
  const user = findUserById(db, session.user_id);
  if (!user || user.status !== 'active') {
    db.prepare('DELETE FROM sessions WHERE user_id = ?').run(session.user_id);
    return null;
  }
  return { user, tokenHash };
}

export function deleteSessionByToken(db: DatabaseSync, token: string | undefined): void {
  if (!token) return;
  db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(sha256Hex(token));
}

export function deleteUserSessions(db: DatabaseSync, userId: string, exceptTokenHash?: string): void {
  if (exceptTokenHash) {
    db.prepare('DELETE FROM sessions WHERE user_id = ? AND token_hash != ?').run(userId, exceptTokenHash);
  } else {
    db.prepare('DELETE FROM sessions WHERE user_id = ?').run(userId);
  }
}

/* ------------------------------------------------------------------ */
/* Cookies                                                             */
/* ------------------------------------------------------------------ */

export function parseCookies(header: string | undefined): Record<string, string> {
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

export function buildSessionCookie(token: string, expiresAt: Date, secure: boolean): string {
  const maxAge = Math.max(0, Math.floor((expiresAt.getTime() - Date.now()) / 1000));
  return `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}; ${cookieAttributes(secure, maxAge, expiresAt.toUTCString())}`;
}

export function buildClearSessionCookie(secure: boolean): string {
  return `${SESSION_COOKIE_NAME}=; ${cookieAttributes(secure, 0, new Date(0).toUTCString())}`;
}

export function buildVisitorCookie(visitorId: string, secure: boolean): string {
  const expires = new Date(Date.now() + VISITOR_COOKIE_MAX_AGE_SECONDS * 1000);
  return `${VISITOR_COOKIE_NAME}=${encodeURIComponent(visitorId)}; ${cookieAttributes(secure, VISITOR_COOKIE_MAX_AGE_SECONDS, expires.toUTCString())}`;
}

/* ------------------------------------------------------------------ */
/* Account operations                                                  */
/* ------------------------------------------------------------------ */

export interface AuthResult {
  user: UserRow;
  tree: ReturnType<typeof toTreeSummary> | null;
  session: SessionResult;
}

/** Allocates a unique canonical identity-confirmation code for a new account. */
export function allocateRecoveryCode(db: DatabaseSync): string {
  const exists = db.prepare('SELECT 1 AS found FROM users WHERE recovery_code = ?');
  for (let attempt = 0; attempt < 20; attempt += 1) {
    const code = generateRecoveryCode();
    if (!exists.get(code)) return code;
  }
  throw new Error('Unable to allocate a unique identity code');
}

function parsePasswordField(raw: unknown, field: string, usernameKey?: string): string {
  try {
    return validatePassword(raw, usernameKey ? { usernameKey } : {});
  } catch (error) {
    if (error instanceof AppError) {
      throw validationError(error.message, field);
    }
    throw error;
  }
}

export async function registerAccount(
  db: DatabaseSync,
  input: { username: unknown; password: unknown },
  now: Date,
  userAgent: string | null,
): Promise<AuthResult> {
  const parsed = parseUsername(input.username, { reserveCheck: true });
  const password = parsePasswordField(input.password, 'password', parsed.usernameKey);

  if (findUserByUsernameKey(db, parsed.usernameKey)) {
    throw new AppError('USERNAME_TAKEN', 409, '这个用户名已经被使用了，换一个试试');
  }
  const passwordHash = await hashPassword(password);
  const recoveryCode = allocateRecoveryCode(db);
  const id = newId('u', 9);
  const createdAt = now.toISOString();
  try {
    db.prepare(
      'INSERT INTO users (id, username, username_key, password_hash, role, status, created_at, last_login_at, recovery_code) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
    ).run(
      id,
      parsed.username,
      parsed.usernameKey,
      passwordHash,
      'user',
      'active',
      createdAt,
      createdAt,
      recoveryCode,
    );
  } catch (error) {
    if (String(error).includes('UNIQUE') || String(error).includes('constraint')) {
      throw new AppError('USERNAME_TAKEN', 409, '这个用户名已经被使用了，换一个试试');
    }
    throw error;
  }
  const user = findUserById(db, id)!;
  const session = createSession(db, user, userAgent, now);
  return { user, tree: null, session };
}

export async function loginAccount(
  db: DatabaseSync,
  input: { username: unknown; password: unknown },
  now: Date,
  userAgent: string | null,
): Promise<AuthResult> {
  const invalid = new AppError('INVALID_CREDENTIALS', 401, '用户名或密码不正确');
  if (typeof input.username !== 'string' || typeof input.password !== 'string') {
    throw invalid;
  }
  let parsed: ReturnType<typeof parseUsername>;
  try {
    parsed = parseUsername(input.username);
  } catch {
    throw invalid;
  }
  const password = input.password;
  if (!password || password.length > 200) throw invalid;

  const user = findUserByUsernameKey(db, parsed.usernameKey);
  if (!user) {
    await verifyDummyPassword(password);
    throw invalid;
  }
  const passwordOk = await verifyPassword(password, user.password_hash);
  if (!passwordOk) {
    throw invalid;
  }
  if (user.status !== 'active') {
    throw new AppError('ACCOUNT_DISABLED', 403, '该账号已被停用，请联系管理员');
  }
  const updatedAt = now.toISOString();
  db.prepare('UPDATE users SET last_login_at = ? WHERE id = ?').run(updatedAt, user.id);
  const session = createSession(db, user, userAgent, now);
  const tree = findTreeByOwnerId(db, user.id);
  return { user, tree: tree ? toTreeSummary(tree) : null, session };
}

export async function changeAccountPassword(
  db: DatabaseSync,
  user: UserRow,
  currentTokenHash: string,
  input: { currentPassword: unknown; newPassword: unknown },
  now: Date,
): Promise<void> {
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
  db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(hash, user.id);
  deleteUserSessions(db, user.id, currentTokenHash);
  void now;
}

/* ------------------------------------------------------------------ */
/* Admin bootstrap                                                     */
/* ------------------------------------------------------------------ */

function generateRandomPassword(length = 16): string {
  const letters = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz';
  const digits = '23456789';
  const all = letters + digits;
  const bytes = crypto.randomBytes(length);
  let out = '';
  for (let i = 0; i < length; i += 1) {
    out += all[(bytes[i] ?? 0) % all.length];
  }
  // Guarantee both a letter and a digit.
  if (!/[A-Za-z]/.test(out) || !/\d/.test(out)) {
    return `Ct${out.slice(2)}7`;
  }
  return out;
}

export interface AdminBootstrapResult {
  username: string;
  generatedPassword: string | null;
  created: boolean;
}

/**
 * Makes sure an admin account exists.
 * - In production, either an admin must already exist or ADMIN_PASSWORD must be provided.
 * - In development/test without ADMIN_PASSWORD, a random password is generated and
 *   printed on every boot so local logins always work (never used for deployment).
 */
export async function ensureAdmin(db: DatabaseSync, config: AppConfig, now: Date): Promise<AdminBootstrapResult> {
  const existingAdmin = db
    .prepare("SELECT * FROM users WHERE role = 'admin' ORDER BY created_at ASC LIMIT 1")
    .get() as unknown as UserRow | undefined;

  if (existingAdmin) {
    if (config.adminPassword || config.isProduction) {
      return { username: existingAdmin.username, generatedPassword: null, created: false };
    }
    // Development convenience: keep the printed dev admin password valid across restarts.
    const generated = generateRandomPassword();
    const hash = await hashPassword(generated);
    db.prepare("UPDATE users SET password_hash = ?, status = 'active', role = 'admin' WHERE id = ?").run(hash, existingAdmin.id);
    db.prepare('DELETE FROM sessions WHERE user_id = ?').run(existingAdmin.id);
    return { username: existingAdmin.username, generatedPassword: generated, created: false };
  }

  let parsedUsername: ReturnType<typeof parseUsername>;
  try {
    parsedUsername = parseUsername(config.adminUsername);
  } catch (error) {
    throw new Error(`ADMIN_USERNAME 配置无效：${error instanceof Error ? error.message : String(error)}`);
  }

  let password: string;
  let generated: string | null = null;
  if (config.adminPassword) {
    try {
      password = validatePassword(config.adminPassword, { usernameKey: parsedUsername.usernameKey });
    } catch (error) {
      throw new Error(
        `ADMIN_PASSWORD 不符合要求：${error instanceof Error ? error.message : String(error)}。请使用至少 8 位、同时包含字母和数字的密码。`,
      );
    }
  } else if (!config.isProduction) {
    password = generateRandomPassword();
    generated = password;
  } else {
    throw new Error(
      '尚未初始化管理员账号：请在 .env 中设置 ADMIN_USERNAME 与 ADMIN_PASSWORD（可运行 npm run setup 自动生成），或运行 npm run admin:reset。',
    );
  }

  const taken = findUserByUsernameKey(db, parsedUsername.usernameKey);
  if (taken) {
    throw new Error(
      `ADMIN_USERNAME「${parsedUsername.username}」已被普通用户占用，请更换 ADMIN_USERNAME，或运行 npm run admin:reset -- --username <管理员名> --password <密码>。`,
    );
  }

  const hash = await hashPassword(password);
  const recoveryCode = allocateRecoveryCode(db);
  const id = newId('u', 9);
  const createdAt = now.toISOString();
  db.prepare(
    "INSERT INTO users (id, username, username_key, password_hash, role, status, created_at, last_login_at, recovery_code) VALUES (?, ?, ?, ?, 'admin', 'active', ?, NULL, ?)",
  ).run(id, parsedUsername.username, parsedUsername.usernameKey, hash, createdAt, recoveryCode);
  return { username: parsedUsername.username, generatedPassword: generated, created: true };
}

export { generateRandomPassword };
