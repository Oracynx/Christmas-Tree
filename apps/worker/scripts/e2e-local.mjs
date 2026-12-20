#!/usr/bin/env node
/**
 * Local end-to-end verification for the Cloudflare Workers + D1 version.
 *
 * It talks to a running `wrangler dev` over real HTTP (default http://127.0.0.1:8791)
 * and also inspects / adjusts the local D1 SQLite file directly (via Node's
 * built-in `node:sqlite`) to test time-based limits quickly and to verify
 * database invariants (hashed sessions, cascade deletes, sender detachment).
 *
 * Prerequisites:
 *   1. Node >= 22.13 (repo engines; `node:sqlite` is used for DB assertions).
 *   2. `apps/web/dist` built (npm run build:worker — or reuse an existing build).
 *   3. A running local Worker with a known ADMIN_PASSWORD, for example:
 *        npx wrangler dev --port 8791 --persist-to .wrangler/state \
 *          --var ADMIN_PASSWORD:Admin-2026-test --var ADMIN_USERNAME:admin
 *      (or set ADMIN_PASSWORD in `.dev.vars`).
 *
 * Usage:
 *   node apps/worker/scripts/e2e-local.mjs \
 *     [--base-url http://127.0.0.1:8791] \
 *     [--persist-to .wrangler/state] \
 *     [--admin-username admin] [--admin-password Admin-2026-test]
 *
 * The script uses a random run suffix for usernames/trees, unique
 * CF-Connecting-IP values for each scenario (so IP rate limits are exercised
 * deliberately), and only touches rows it created. It is safe to re-run
 * against the same local database as long as the admin password matches.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');

function arg(name, fallback) {
  const index = process.argv.indexOf(`--${name}`);
  return index >= 0 && process.argv[index + 1] !== undefined ? process.argv[index + 1] : fallback;
}

function readDevVars() {
  const file = path.join(ROOT, '.dev.vars');
  if (!fs.existsSync(file)) return {};
  const out = {};
  for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eq = trimmed.indexOf('=');
    if (eq < 0) continue;
    const key = trimmed.slice(0, eq).trim();
    let value = trimmed.slice(eq + 1).trim();
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    }
    out[key] = value;
  }
  return out;
}

const devVars = readDevVars();
const BASE = arg('base-url', process.env.GT_BASE_URL ?? 'http://127.0.0.1:8791');
const PERSIST = arg('persist-to', process.env.GT_PERSIST_DIR ?? path.join(ROOT, '.wrangler', 'state'));
const ADMIN_USERNAME = arg('admin-username', process.env.ADMIN_USERNAME ?? devVars.ADMIN_USERNAME ?? 'admin');
const ADMIN_PASSWORD = arg('admin-password', process.env.ADMIN_PASSWORD ?? devVars.ADMIN_PASSWORD ?? 'Admin-2026-test');
const RUN = Math.random().toString(36).slice(2, 8);
const BASE_PASSWORD = 'Passw0rd!';
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const uuid = () => crypto.randomUUID();

/* ------------------------------------------------------------------ */
/* Assertions                                                          */
/* ------------------------------------------------------------------ */

let passed = 0;
const failures = [];
function check(name, condition, detail = '') {
  if (condition) {
    passed += 1;
    return;
  }
  failures.push({ name, detail });
  console.error(`  FAIL  ${name}${detail ? ` — ${detail}` : ''}`);
}
function show(value) {
  const text = typeof value === 'string' ? value : JSON.stringify(value);
  return text && text.length > 400 ? `${text.slice(0, 400)}…` : text;
}
function eq(name, actual, expected) {
  check(name, JSON.stringify(actual) === JSON.stringify(expected), `actual=${show(actual)} expected=${show(expected)}`);
}
function contains(name, actual, needle) {
  check(name, typeof actual === 'string' && actual.includes(needle), `expected to contain ${show(needle)}; got ${show(actual)}`);
}
function notContains(name, actual, needle) {
  check(name, !JSON.stringify(actual).includes(needle), `expected NOT to contain ${show(needle)}`);
}
function expectError(name, res, status, code, field) {
  const error = res.json?.error;
  const ok =
    res.status === status &&
    error?.code === code &&
    (field === undefined || error?.field === field);
  check(
    name,
    ok,
    `status=${res.status} expected=${status} body=${show(res.text)}${field !== undefined ? ` expectedField=${field}` : ''}`,
  );
}
function section(title) {
  console.log(`\n── ${title}`);
}

/* ------------------------------------------------------------------ */
/* Local D1 (for time shifts and invariants only)                      */
/* ------------------------------------------------------------------ */

// Warm up the Worker first: a fresh `wrangler dev` creates its local D1 SQLite
// file lazily on the first database-backed request, and we need the file to
// exist before we can open it for time shifts / DB assertions.
try {
  const warmup = await fetch(`${BASE}/`, { headers: { Accept: 'text/html' } });
  await warmup.text();
} catch {
  console.error(`\nCannot reach ${BASE}. Start \`wrangler dev\` for the Worker first (see the header of this script).`);
  process.exit(2);
}

const d1Dir = path.join(PERSIST, 'v3', 'd1', 'miniflare-D1DatabaseObject');
if (!fs.existsSync(d1Dir)) {
  console.error(`\nCannot find local D1 state at ${d1Dir}.`);
  console.error('Start `wrangler dev` with the same --persist-to directory first (see header of this script).');
  process.exit(2);
}
const d1Files = fs.readdirSync(d1Dir).filter((name) => name.endsWith('.sqlite') && name !== 'metadata.sqlite');
if (d1Files.length === 0) {
  console.error(`\nNo D1 SQLite file found in ${d1Dir}. Make at least one API request first.`);
  process.exit(2);
}
const db = new DatabaseSync(path.join(d1Dir, d1Files[0]));
db.exec('PRAGMA busy_timeout = 5000');
const dbGet = (sql, ...params) => db.prepare(sql).get(...params);
const dbAll = (sql, ...params) => db.prepare(sql).all(...params);
const dbRun = (sql, ...params) => db.prepare(sql).run(...params);
const iso = (ms) => new Date(ms).toISOString();
const treeIdOf = (shareCode) => dbGet('SELECT id FROM trees WHERE share_code = ?', shareCode)?.id;
function shiftTreeMessages(treeId, seconds) {
  if (!treeId) return;
  dbRun('UPDATE messages SET created_at = ? WHERE tree_id = ?', iso(Date.now() - seconds * 1000), treeId);
}
function seedLimitMessages(tree) {
  const maxRow = dbGet('SELECT COALESCE(MAX(slot), -1) AS max_slot FROM messages WHERE tree_id = ?', tree.id);
  const now = iso(Date.now());
  for (let i = 0; i < 48; i += 1) {
    dbRun(
      `INSERT INTO messages (id, tree_id, slot, sender_key, sender_user_id, content, content_key, anonymous, display_name, created_at, status, client_request_id)
       VALUES (?, ?, ?, ?, NULL, ?, ?, 1, '匿名访客', ?, 'active', ?)`,
      `m_seed_${RUN}_${i}`,
      tree.id,
      Number(maxRow.max_slot) + 1 + i,
      `g:seed_${RUN}_${i}`,
      `预置祝福 ${i}`,
      `seedkey${i}`,
      now,
      `seed_req_${RUN}_${i}`,
    );
  }
  return `m_seed_${RUN}_0`;
}
function seedQuotaMessages(tree, senderKey, senderUserId, count, prefix) {
  const maxRow = dbGet('SELECT COALESCE(MAX(slot), -1) AS max_slot FROM messages WHERE tree_id = ?', tree.id);
  const now = iso(Date.now());
  for (let i = 0; i < count; i += 1) {
    dbRun(
      `INSERT INTO messages (id, tree_id, slot, sender_key, sender_user_id, content, content_key, anonymous, display_name, created_at, status, client_request_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, 1, '匿名访客', ?, 'active', ?)`,
      `${prefix}_${i}`,
      tree.id,
      Number(maxRow.max_slot) + 1 + i,
      senderKey,
      senderUserId,
      `预置配额祝福 ${i}`,
      `${prefix}_key_${i}`,
      now,
      `${prefix}_req_${i}`,
    );
  }
}

/* ------------------------------------------------------------------ */
/* HTTP client with a cookie jar                                       */
/* ------------------------------------------------------------------ */

class Client {
  constructor(ip, label = 'client') {
    this.ip = ip;
    this.label = label;
    this.cookies = new Map();
    this.lastSetCookies = [];
  }
  cookieHeader() {
    return [...this.cookies.entries()].map(([name, value]) => `${name}=${value}`).join('; ');
  }
  async request(method, urlPath, body, options = {}) {
    const headers = { ...(options.headers ?? {}) };
    const ip = options.ip ?? this.ip;
    // Namespace scenario IPs per run so isolate-memory rate-limit buckets from an
    // earlier run (or a different scenario) do not interfere with this run.
    if (ip) headers['CF-Connecting-IP'] = `${ip}#${RUN}`;
    const cookie = this.cookieHeader();
    if (cookie) headers.Cookie = cookie;
    let payload;
    if (body !== undefined) {
      if (typeof body === 'string') {
        payload = body;
        headers['Content-Type'] = headers['Content-Type'] ?? 'application/json';
      } else {
        payload = JSON.stringify(body);
        headers['Content-Type'] = headers['Content-Type'] ?? 'application/json';
      }
    }
    const response = await fetch(BASE + urlPath, { method, headers, body: payload, redirect: options.redirect ?? 'manual' });
    this.lastSetCookies = typeof response.headers.getSetCookie === 'function' ? response.headers.getSetCookie() : [];
    for (const rawCookie of this.lastSetCookies) {
      const pair = rawCookie.split(';')[0] ?? '';
      const index = pair.indexOf('=');
      if (index < 0) continue;
      const name = pair.slice(0, index).trim();
      const value = pair.slice(index + 1).trim();
      if (value === '' || /Max-Age=0\b/i.test(rawCookie)) this.cookies.delete(name);
      else this.cookies.set(name, value);
    }
    const text = await response.text();
    let json = null;
    try {
      json = JSON.parse(text);
    } catch {
      json = null;
    }
    return { status: response.status, headers: response.headers, text, json };
  }
  get(urlPath, options) {
    return this.request('GET', urlPath, undefined, options);
  }
  post(urlPath, body, options) {
    return this.request('POST', urlPath, body, options);
  }
  patch(urlPath, body, options) {
    return this.request('PATCH', urlPath, body, options);
  }
  del(urlPath, body, options) {
    return this.request('DELETE', urlPath, body, options);
  }
}

let ipCounter = 0;
const nextIp = () => `10.50.0.${++ipCounter}`;

async function registerUser(username, password = BASE_PASSWORD, ip = nextIp()) {
  const client = new Client(ip, username);
  const res = await client.post('/api/auth/register', { username, password });
  if (res.status !== 201) throw new Error(`register ${username} failed: ${res.status} ${res.text}`);
  return {
    client,
    username,
    password,
    userId: res.json.user.id,
    recoveryCode: res.json.user.recoveryCode,
  };
}

async function loginClient(username, password, ip = nextIp()) {
  const client = new Client(ip, username);
  const res = await client.post('/api/auth/login', { username, password });
  if (res.status !== 200) throw new Error(`login ${username} failed: ${res.status} ${res.text}`);
  return client;
}

function messageBody(overrides = {}) {
  return {
    content: '一颗真诚的祝福',
    anonymous: false,
    nickname: '访客',
    clientRequestId: uuid(),
    ...overrides,
  };
}
async function sendMessage(client, shareCode, overrides = {}, options = {}) {
  return client.post(`/api/trees/${shareCode}/messages`, messageBody(overrides), options);
}
const treePath = (shareCode) => `/api/trees/${encodeURIComponent(shareCode)}`;

/* ================================================================== */
/* 0. Health, static assets, SPA metadata and security headers         */
/* ================================================================== */

async function testHealthAndStatic() {
  section('health, static assets, SPA shell and metadata');

  const health = await fetch(`${BASE}/api/health`);
  const healthJson = await health.json();
  check('health 200 + ok + runtime', health.status === 200 && healthJson.ok === true && healthJson.runtime === 'cloudflare-workers', show(healthJson));
  check('health has ISO now', typeof healthJson.now === 'string' && !Number.isNaN(Date.parse(healthJson.now)), show(healthJson.now));
  check('health no-store', (health.headers.get('cache-control') ?? '').includes('no-store'));

  const home = await fetch(`${BASE}/`);
  const homeHtml = await home.text();
  check('home 200 html', home.status === 200 && (home.headers.get('content-type') ?? '').includes('text/html'));
  contains('home default title', homeHtml, '<title>Christmas Tree · 把祝福留在时间里</title>');
  check('home CSP', (home.headers.get('content-security-policy') ?? '').includes("default-src 'self'"));
  check('home X-Frame-Options DENY', home.headers.get('x-frame-options') === 'DENY');
  check('home nosniff', home.headers.get('x-content-type-options') === 'nosniff');
  check('home no-cache', home.headers.get('cache-control') === 'no-cache');

  for (const [route, title] of [
    ['/login', '登录 · Christmas Tree'],
    ['/create', '种一棵圣诞树 · Christmas Tree'],
    ['/admin', '管理后台 · Christmas Tree'],
  ]) {
    const res = await fetch(`${BASE}${route}`);
    contains(`${route} SPA refresh title`, await res.text(), `<title>${title}</title>`);
    check(`${route} SPA 200`, res.status === 200);
  }
  const unknownPage = await fetch(`${BASE}/no/such/page`);
  check('unknown SPA route 200', unknownPage.status === 200);
  contains('unknown SPA route title', await unknownPage.text(), '<title>页面找不到 · Christmas Tree</title>');

  // Static assets: hashed JS/CSS is immutable, other /assets/* gets 7 days, missing files 404.
  const indexHtml = fs.readFileSync(path.join(ROOT, 'apps', 'web', 'dist', 'index.html'), 'utf8');
  const hashedAsset = /\/assets\/[A-Za-z0-9_.-]+-[A-Za-z0-9_-]{8,}\.(?:js|css)/.exec(indexHtml)?.[0];
  if (hashedAsset) {
    const asset = await fetch(`${BASE}${hashedAsset}`);
    check('hashed asset 200', asset.status === 200, hashedAsset);
    check('hashed asset immutable', asset.headers.get('cache-control') === 'public, max-age=31536000, immutable', asset.headers.get('cache-control'));
    check('hashed asset CSP', (asset.headers.get('content-security-policy') ?? '').includes("default-src 'self'"));
    check('hashed asset nosniff', asset.headers.get('x-content-type-options') === 'nosniff');
  } else {
    check('found hashed asset in index.html', false, 'no hashed asset reference');
  }
  const svg = await fetch(`${BASE}/assets/favicon.svg`);
  check('svg asset 200', svg.status === 200 && (svg.headers.get('content-type') ?? '').includes('image/svg+xml'));
  check('svg asset 7d cache', svg.headers.get('cache-control') === 'public, max-age=604800', svg.headers.get('cache-control'));

  const missingAsset = await fetch(`${BASE}/assets/does-not-exist-12345678.js`);
  check('missing asset 404', missingAsset.status === 404, String(missingAsset.status));
  contains('missing asset text', await missingAsset.text(), 'Not found');
  const missingExt = await fetch(`${BASE}/some/missing/file.pdf`);
  check('missing file with extension 404', missingExt.status === 404, String(missingExt.status));

  const api404 = await fetch(`${BASE}/api/nope`);
  const api404Text = await api404.text();
  let api404Json = null;
  try {
    api404Json = JSON.parse(api404Text);
  } catch {
    api404Json = null;
  }
  expectError('unknown API 404 JSON', { status: api404.status, text: api404Text, json: api404Json }, 404, 'NOT_FOUND');

  const nonCanonical = await fetch(`${BASE}//api/health`, { headers: { Accept: 'application/json' } });
  const nonCanonicalJson = await nonCanonical.json();
  check('non-canonical path JSON 404', nonCanonical.status === 404 && nonCanonicalJson?.error?.code === 'NOT_FOUND', show(nonCanonicalJson));

  const postHealth = await fetch(`${BASE}/api/health`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
  check('POST /api/health 404', postHealth.status === 404, String(postHealth.status));

  const headHome = await fetch(`${BASE}/`, { method: 'HEAD' });
  check('HEAD / 200 empty', headHome.status === 200 && (await headHome.text()) === '');

  const indexHtmlRes = await fetch(`${BASE}/index.html`);
  contains('index.html default title', await indexHtmlRes.text(), '<title>Christmas Tree · 把祝福留在时间里</title>');

  // Origin checks (CSRF defence-in-depth).
  const evil = await fetch(`${BASE}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: 'https://evil.example' },
    body: JSON.stringify({ username: 'nobody', password: 'whatever1' }),
  });
  const evilJson = await evil.json();
  check('cross-origin write 403 ORIGIN_MISMATCH', evil.status === 403 && evilJson?.error?.code === 'ORIGIN_MISMATCH', show(evilJson));

  const goodOrigin = await fetch(`${BASE}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: BASE },
    body: JSON.stringify({ username: 'nobody_' + RUN, password: 'WrongPass1' }),
  });
  check('same-origin write passes origin guard', goodOrigin.status === 401, String(goodOrigin.status));
  check('no CORS headers', goodOrigin.headers.get('access-control-allow-origin') === null);
}

/* ================================================================== */
/* 1. Auth: register, login, recovery code, sessions, password change  */
/* ================================================================== */

async function testAuth() {
  section('auth: register / login / me / logout / change-password');

  const probe = new Client('10.41.0.9', 'probe');
  expectError('register short username', await probe.post('/api/auth/register', { username: 'a', password: 'Passw0rd!' }), 400, 'VALIDATION_ERROR', 'username');
  expectError('register weak password', await probe.post('/api/auth/register', { username: `weak_${RUN}`, password: 'abcdefgh' }), 400, 'VALIDATION_ERROR', 'password');
  expectError('register reserved admin', await probe.post('/api/auth/register', { username: 'admin', password: 'Passw0rd!' }), 400, 'VALIDATION_ERROR', 'username');
  expectError('register password equals username', await probe.post('/api/auth/register', { username: `same_${RUN}`, password: `same_${RUN}` }), 400, 'VALIDATION_ERROR', 'password');
  expectError('register non-JSON content-type', await probe.post('/api/auth/register', 'username=x', { headers: { 'Content-Type': 'text/plain' } }), 400, 'VALIDATION_ERROR', 'username');
  expectError('register JSON array body', await probe.post('/api/auth/register', '[]'), 400, 'VALIDATION_ERROR', 'username');
  expectError('register scalar JSON body', await probe.post('/api/auth/register', 'null'), 400, 'VALIDATION_ERROR');
  expectError('register malformed JSON', await probe.post('/api/auth/register', '{'), 400, 'VALIDATION_ERROR');
  expectError(
    'register bad charset',
    await probe.post('/api/auth/register', '{"username":"x","password":"y"}', { headers: { 'Content-Type': 'application/json; charset=iso-8859-1' } }),
    400,
    'VALIDATION_ERROR',
  );
  const huge = await probe.post('/api/auth/register', JSON.stringify({ username: 'x', password: 'y', pad: 'x'.repeat(20_000) }));
  expectError('oversized body 413', huge, 413, 'PAYLOAD_TOO_LARGE');

  // Alice: register, recovery code, session cookie attributes.
  const alice = await registerUser(`alice_${RUN}`, BASE_PASSWORD, '10.41.0.1');
  check('register returns recoveryCode pattern', /^[2-9A-HJ-NP-Z]{4}(?:-[2-9A-HJ-NP-Z]{4}){3}$/.test(alice.recoveryCode), alice.recoveryCode);
  check('register response has no password hash', !JSON.stringify(alice.client.lastSetCookies).includes('password'));
  const setCookie = alice.client.lastSetCookies.find((cookie) => cookie.startsWith('gt_session=')) ?? '';
  check('session cookie HttpOnly/SameSite=Lax/Path=/', /HttpOnly/.test(setCookie) && /SameSite=Lax/.test(setCookie) && /Path=\//.test(setCookie), setCookie);
  check('session cookie not Secure on http localhost', !/;\s*Secure/i.test(setCookie), setCookie);
  check('visitor cookie HttpOnly', alice.client.lastSetCookies.some((cookie) => cookie.startsWith('gt_visitor=') && /HttpOnly/.test(cookie)));
  const rawToken = alice.client.cookies.get('gt_session');
  check('gt_session cookie set', typeof rawToken === 'string' && rawToken.length >= 40);
  const tokenHash = crypto.createHash('sha256').update(rawToken).digest('hex');
  const sessionRow = dbGet('SELECT token_hash, user_id, created_at, expires_at FROM sessions WHERE token_hash = ?', tokenHash);
  check('session stored as SHA-256 hash', Boolean(sessionRow) && sessionRow.user_id === alice.userId);
  check('raw session token not stored', !dbGet('SELECT 1 AS x FROM sessions WHERE token_hash = ?', rawToken));
  eq('user session TTL is 14 days', (Date.parse(sessionRow.expires_at) - Date.parse(sessionRow.created_at)) / 3_600_000, 24 * 14);
  const aliceDb = dbGet('SELECT recovery_code, password_hash FROM users WHERE id = ?', alice.userId);
  eq('recovery code stored canonical', aliceDb.recovery_code, alice.recoveryCode.replace(/-/g, ''));
  check('password stored as PBKDF2-SHA256 150k', /^pbkdf2\$150000\$[A-Za-z0-9_-]{20,}\$[A-Za-z0-9_-]{40,}$/.test(aliceDb.password_hash), aliceDb.password_hash);
  check('plaintext password not stored', !aliceDb.password_hash.includes(BASE_PASSWORD));

  const me = await alice.client.get('/api/auth/me');
  eq('me recoveryCode matches', me.json?.user?.recoveryCode, alice.recoveryCode);
  eq('me tree null', me.json?.tree, null);
  eq('me role user', me.json?.user?.role, 'user');
  check('me cache-control no-store', (me.headers.get('cache-control') ?? '').includes('no-store'));

  // Duplicate username (case-insensitive) is rejected.
  const dup = new Client('10.41.0.10', 'dup');
  expectError('duplicate username case-insensitive', await dup.post('/api/auth/register', { username: `ALICE_${RUN}`, password: 'AnotherPass1' }), 409, 'USERNAME_TAKEN');

  // Login: same recovery code, wrong password, unknown user.
  const aliceSecond = await loginClient(`alice_${RUN}`, BASE_PASSWORD, '10.41.0.11');
  const loginRes = await new Client('10.41.0.12').post('/api/auth/login', { username: `alice_${RUN}`, password: BASE_PASSWORD });
  eq('login returns same recoveryCode', loginRes.json?.user?.recoveryCode, alice.recoveryCode);
  eq('login tree null', loginRes.json?.tree, null);
  expectError('wrong password 401', await new Client('10.41.0.13', 'wrong').post('/api/auth/login', { username: `alice_${RUN}`, password: 'WrongPass1' }), 401, 'INVALID_CREDENTIALS');
  expectError('unknown user 401 same code', await new Client('10.41.0.14').post('/api/auth/login', { username: `nobody_${RUN}`, password: 'WrongPass1' }), 401, 'INVALID_CREDENTIALS');

  // Logout removes the session and clears the cookie; idempotent.
  const logout = await aliceSecond.post('/api/auth/logout');
  eq('logout 200 ok', logout.json, { ok: true });
  check('logout clears cookie', aliceSecond.lastSetCookies.some((cookie) => cookie.startsWith('gt_session=;') && /Max-Age=0/.test(cookie)));
  eq('logged out me user null', (await aliceSecond.get('/api/auth/me')).json?.user, null);
  eq('logout when logged out still 200', (await new Client('10.41.0.15').post('/api/auth/logout')).status, 200);

  // change-password: validation, current session kept, other sessions revoked.
  const aliceThird = await loginClient(`alice_${RUN}`, BASE_PASSWORD, '10.41.0.16');
  expectError('change-password wrong current', await alice.client.post('/api/auth/change-password', { currentPassword: 'Nope12345', newPassword: 'NewPassw0rd' }), 400, 'INVALID_CURRENT_PASSWORD', 'currentPassword');
  expectError('change-password weak new', await alice.client.post('/api/auth/change-password', { currentPassword: BASE_PASSWORD, newPassword: 'short' }), 400, 'VALIDATION_ERROR', 'newPassword');
  expectError('change-password same as current', await alice.client.post('/api/auth/change-password', { currentPassword: BASE_PASSWORD, newPassword: BASE_PASSWORD }), 400, 'VALIDATION_ERROR', 'newPassword');
  expectError('change-password requires login', await new Client('10.41.0.17').post('/api/auth/change-password', { currentPassword: BASE_PASSWORD, newPassword: 'NewPassw0rd' }), 401, 'AUTH_REQUIRED');
  const changed = await alice.client.post('/api/auth/change-password', { currentPassword: BASE_PASSWORD, newPassword: 'NewPassw0rd' });
  eq('change-password 200 ok', changed.json, { ok: true });
  eq('current session kept after change', (await alice.client.get('/api/auth/me')).json?.user?.username, `alice_${RUN}`);
  eq('other session revoked after change', (await aliceThird.get('/api/auth/me')).json?.user, null);
  expectError('old password no longer works', await new Client('10.41.0.18').post('/api/auth/login', { username: `alice_${RUN}`, password: BASE_PASSWORD }), 401, 'INVALID_CREDENTIALS');
  const newLogin = await loginClient(`alice_${RUN}`, 'NewPassw0rd', '10.41.0.19');
  check('new password login works', Boolean(newLogin.cookies.get('gt_session')));

  // Failed-login throttling per username (10 failures → 429) while the right password still works.
  const lockUser = `lock_${RUN}`;
  await registerUser(lockUser, BASE_PASSWORD, '10.41.0.20');
  const attacker = new Client('10.41.0.21', 'attacker');
  const statuses = [];
  for (let i = 0; i < 12; i += 1) {
    const res = await attacker.post('/api/auth/login', { username: lockUser, password: `WrongPass${i}` });
    statuses.push(res.status);
  }
  check('10 failed logins → 401', statuses.slice(0, 10).every((status) => status === 401), statuses.join(','));
  check('11th/12th failed login → 429', statuses.slice(10).every((status) => status === 429), statuses.join(','));
  const throttledRes = await attacker.post('/api/auth/login', { username: lockUser, password: 'WrongPass99' });
  eq('user failure throttle code', throttledRes.json?.error?.code, 'RATE_LIMITED');
  check('user failure throttle Retry-After', Number(throttledRes.headers.get('retry-after')) >= 1, throttledRes.headers.get('retry-after'));
  const correctAfterLock = await new Client('10.41.0.22').post('/api/auth/login', { username: lockUser, password: BASE_PASSWORD });
  check('correct password still succeeds after failure throttle', correctAfterLock.status === 200, `${correctAfterLock.status} ${correctAfterLock.text}`);
  const afterReset = await attacker.post('/api/auth/login', { username: lockUser, password: 'StillWrong1' });
  eq('failure counter reset by successful login', afterReset.status, 401);

  // Admin login (the admin account was created lazily by the first register/login above).
  const admin = new Client('10.40.0.1', 'admin');
  const adminLogin = await admin.post('/api/auth/login', { username: ADMIN_USERNAME, password: ADMIN_PASSWORD });
  if (adminLogin.status !== 200) {
    check('admin login works (is ADMIN_PASSWORD configured for the dev server?)', false, `${adminLogin.status} ${adminLogin.text}`);
    throw new Error('admin login failed — cannot continue admin tests');
  }
  eq('admin role', adminLogin.json?.user?.role, 'admin');
  check('admin has recoveryCode', /^[2-9A-HJ-NP-Z]{4}(?:-[2-9A-HJ-NP-Z]{4}){3}$/.test(adminLogin.json?.user?.recoveryCode ?? ''));
  const adminToken = admin.cookies.get('gt_session') ?? '';
  const adminSession = dbGet(
    'SELECT created_at, expires_at FROM sessions WHERE token_hash = ?',
    crypto.createHash('sha256').update(adminToken).digest('hex'),
  );
  eq('admin session TTL is 12 hours', adminSession ? (Date.parse(adminSession.expires_at) - Date.parse(adminSession.created_at)) / 3_600_000 : null, 12);
  const adminMe = await admin.get('/api/auth/me');
  eq('admin me role', adminMe.json?.user?.role, 'admin');
  return { alice, admin, adminId: adminLogin.json.user.id, adminRecoveryCode: adminLogin.json.user.recoveryCode };
}

/* ================================================================== */
/* 2. Tree lifecycle, reveal privacy, reports and admin moderation     */
/* ================================================================== */

async function testTreesAndReveal(ctx) {
  const { admin } = ctx;
  section('tree lifecycle, reveal privacy, reports and admin moderation');

  // ---- Register the cast (before creating any short-unlock trees) ----
  const owner = await registerUser(`owner_${RUN}`);
  const sender = await registerUser(`sender_${RUN}`);
  const valOwner = await registerUser(`val_${RUN}`);
  const limitOwner = await registerUser(`limit_${RUN}`);
  const manyOwner = await registerUser(`many_${RUN}`);
  const blockOwner = await registerUser(`block_${RUN}`);
  const otherOwner = await registerUser(`other_${RUN}`);
  const delUser = await registerUser(`del_${RUN}`);
  const churnUser = await registerUser(`churn_${RUN}`);
  const codeUser = await registerUser(`code_${RUN}`);
  const resetUser = await registerUser(`reset_${RUN}`);
  const roleUser = await registerUser(`role_${RUN}`);
  const escOwner = await registerUser(`esc_${RUN}`);
  const quotaUser = await registerUser(`quota_${RUN}`);

  const guest1 = new Client('10.60.0.1', 'guest1');
  const guest2 = new Client('10.60.0.2', 'guest2');
  const guest3 = new Client('10.60.0.3', 'guest3');

  // ---- Create a far-future validation tree, a limit tree, a block tree, an escaping-title tree ----
  const farUnlockAt = iso(Date.now() + 60 * 60 * 1000);
  const valTreeRes = await valOwner.client.post('/api/trees', { title: '校验测试树', unlockAt: farUnlockAt });
  eq('create validation tree 201', valTreeRes.status, 201);
  const valTree = valTreeRes.json.tree;

  const limitTreeRes = await limitOwner.client.post('/api/trees', { title: '限额测试树', unlockAt: farUnlockAt });
  eq('create limit tree 201', limitTreeRes.status, 201);
  const limitTree = limitTreeRes.json.tree;

  const blockTreeRes = await blockOwner.client.post('/api/trees', { title: '可屏蔽的树', unlockAt: farUnlockAt });
  eq('create block tree 201', blockTreeRes.status, 201);
  const blockTree = blockTreeRes.json.tree;

  const escTreeRes = await escOwner.client.post('/api/trees', { title: 'A&B "圣诞"', unlockAt: farUnlockAt });
  eq('create escaping-title tree 201', escTreeRes.status, 201);
  const escTree = escTreeRes.json.tree;

  // ---- Create the three short-unlock trees ----
  const shortUnlockMs = Date.now() + 9000;
  const shortUnlockAt = iso(shortUnlockMs);
  const mainCreate = await owner.client.post('/api/trees', { title: '  给妈妈的   圣诞树 ', unlockAt: shortUnlockAt });
  eq('create main tree 201', mainCreate.status, 201);
  eq('title whitespace normalised', mainCreate.json?.tree?.title, '给妈妈的 圣诞树');
  const mainTree = mainCreate.json.tree;
  check('shareCode shape', /^[2-9a-hjkmnp-z]{9}$/.test(mainTree.shareCode), mainTree.shareCode);
  eq('create tree status active', mainTree.status, 'active');

  const manyTreeRes = await manyOwner.client.post('/api/trees', { title: '无限祝福树', unlockAt: shortUnlockAt });
  eq('create many tree 201', manyTreeRes.status, 201);
  const manyTree = manyTreeRes.json.tree;

  const otherTreeRes = await otherOwner.client.post('/api/trees', { title: '别人的树', unlockAt: shortUnlockAt });
  eq('create other tree 201', otherTreeRes.status, 201);
  const otherTree = otherTreeRes.json.tree;

  // ---- Tree creation rules ----
  expectError('create tree requires login', await new Client('10.61.0.1').post('/api/trees', { title: '无主树', unlockAt: farUnlockAt }), 401, 'AUTH_REQUIRED');
  expectError('TREE_EXISTS takes precedence over bad title', await owner.client.post('/api/trees', { title: '🎄🎄', unlockAt: 'bad' }), 409, 'TREE_EXISTS');
  const badUnlockOwner = await registerUser(`badunlock_${RUN}`);
  expectError('bad unlockAt (past)', await badUnlockOwner.client.post('/api/trees', { title: '时间测试', unlockAt: iso(Date.now() - 60_000) }), 400, 'VALIDATION_ERROR', 'unlockAt');
  expectError('bad unlockAt (too far)', await badUnlockOwner.client.post('/api/trees', { title: '时间测试', unlockAt: iso(Date.now() + 401 * 24 * 60 * 60 * 1000) }), 400, 'VALIDATION_ERROR', 'unlockAt');
  expectError('low-quality tree title', await badUnlockOwner.client.post('/api/trees', { title: '🎄🎄', unlockAt: farUnlockAt }), 400, 'VALIDATION_ERROR', 'title');
  expectError('bad title safety (link)', await badUnlockOwner.client.post('/api/trees', { title: '看 www.spam.com', unlockAt: farUnlockAt }), 400, 'VALIDATION_ERROR', 'title');
  const badUnlockTree = await badUnlockOwner.client.post('/api/trees', { title: '  A   B  ', unlockAt: farUnlockAt });
  check('valid tree after failed attempts', badUnlockTree.status === 201, badUnlockTree.text);
  eq('title collapsed whitespace', badUnlockTree.json?.tree?.title, 'A B');

  // ---- Main tree before unlock: public/owner payloads and access control ----
  const guestViewLocked = await guest1.get(treePath(mainTree.shareCode));
  eq('public tree 200', guestViewLocked.status, 200);
  eq('ownerUsername public', guestViewLocked.json?.tree?.ownerUsername, owner.username);
  eq('public viewer flags', guestViewLocked.json?.viewer, { isOwner: false, isAdmin: false, loggedIn: false, canSend: true, canOpen: false });
  eq('public ownerView null', guestViewLocked.json?.tree?.ownerView, null);
  eq('public tree locked', guestViewLocked.json?.tree?.unlocked, false);
  eq('public ornaments empty', guestViewLocked.json?.tree?.ornaments, []);
  check('public tree has no maxMessages', !('maxMessages' in (guestViewLocked.json?.tree ?? {})));
  check('public tree has no recoveryCode', !JSON.stringify(guestViewLocked.json).includes(owner.recoveryCode));

  const ownerViewLocked = await owner.client.get(treePath(mainTree.shareCode));
  eq('owner viewer flags locked', ownerViewLocked.json?.viewer, { isOwner: true, isAdmin: false, loggedIn: true, canSend: false, canOpen: false });
  eq('ownerView locked', ownerViewLocked.json?.tree?.ownerView, { openedCount: 0, allOpened: false });
  eq('uppercase shareCode resolves', (await guest1.get(treePath(mainTree.shareCode.toUpperCase()))).status, 200);
  const adminTreeLocked = await admin.get(treePath(mainTree.shareCode));
  eq('admin viewing tree is not owner', adminTreeLocked.json?.viewer?.isOwner, false);

  // Non-owner / unauthenticated writes.
  expectError('non-owner PATCH tree', await sender.client.patch(treePath(mainTree.shareCode), { title: '被改了' }), 403, 'NOT_TREE_OWNER');
  expectError('non-owner DELETE tree', await sender.client.del(treePath(mainTree.shareCode), { confirmTitle: '给妈妈的 圣诞树' }), 403, 'NOT_TREE_OWNER');
  expectError('unauthenticated PATCH tree', await new Client('10.61.0.2').patch(treePath(mainTree.shareCode), { title: '被改了' }), 401, 'AUTH_REQUIRED');
  expectError('GET unknown tree 404', await guest1.get(treePath('zzzzzzzzz')), 404, 'TREE_NOT_FOUND');
  expectError('GET malformed shareCode 404', await guest1.get(treePath('x')), 404, 'TREE_NOT_FOUND');

  // Owner renames the tree before reveal (also used by the meta / admin search checks below).
  const renameMain = await owner.client.patch(treePath(mainTree.shareCode), { title: '秘密祝福' });
  eq('owner rename main tree 200', renameMain.json?.tree?.title, '秘密祝福');
  eq('renamed title visible publicly', (await guest1.get(treePath(mainTree.shareCode))).json?.tree?.title, '秘密祝福');

  // Send the three main-tree wishes while still locked.
  const m1Res = await sendMessage(sender.client, mainTree.shareCode, {
    content: '给树主人的第一颗祝福',
    nickname: '小林',
    anonymous: false,
    clientRequestId: uuid(),
  });
  eq('signed wish 201', m1Res.status, 201);
  const m1 = m1Res.json.ornament.id;
  eq('messageCount after first wish', m1Res.json.messageCount, 1);
  eq('first wish duplicate false', m1Res.json.duplicate, false);
  check('ornament shape/color/position fields', typeof m1Res.json.ornament.x === 'number' && typeof m1Res.json.ornament.y === 'number' && typeof m1Res.json.ornament.scale === 'number' && typeof m1Res.json.ornament.rotation === 'number' && typeof m1Res.json.ornament.shape === 'string' && typeof m1Res.json.ornament.color === 'string');
  const m2Res = await sendMessage(guest1, mainTree.shareCode, {
    content: '匿名的一颗祝福',
    anonymous: true,
    nickname: '不会显示',
    clientRequestId: uuid(),
  });
  eq('anonymous wish 201', m2Res.status, 201);
  const m2 = m2Res.json.ornament.id;
  eq('messageCount after second wish', m2Res.json.messageCount, 2);

  const m3Res = await sendMessage(guest2, mainTree.shareCode, {
    content: '第三颗还未拆开的祝福',
    anonymous: true,
    clientRequestId: uuid(),
  });
  eq('third wish 201', m3Res.status, 201);
  const m3 = m3Res.json.ornament.id;

  // Owner cannot send to their own tree (checked before the sealed check).
  expectError('owner cannot send to own tree', await sendMessage(owner.client, mainTree.shareCode, { content: '给自己的祝福', anonymous: true }), 403, 'OWNER_CANNOT_SEND');

  // Public and owner payloads: no content, no sender/displayName before reveal.
  const publicLocked = await guest3.get(treePath(mainTree.shareCode));
  eq('public messageCount 3', publicLocked.json?.tree?.messageCount, 3);
  eq('public ornament count 3', publicLocked.json?.tree?.ornaments?.length, 3);
  for (const needle of ['给树主人的第一颗祝福', '匿名的一颗祝福', '第三颗还未拆开的祝福', '小林', '不会显示', sender.username, 'sender_key', 'displayName']) {
    notContains(`public locked payload hides ${needle}`, publicLocked.json, needle);
  }
  check('public ornaments hide opened fields', publicLocked.json?.tree?.ornaments?.every((o) => !('opened' in o) && !('openedAt' in o) && !('reportPending' in o)));
  const ownerLocked = await owner.client.get(treePath(mainTree.shareCode));
  check('owner locked ornaments include owner-only fields', ownerLocked.json?.tree?.ornaments?.every((o) => o.opened === false && o.openedAt === null && o.reportPending === false));
  for (const needle of ['给树主人的第一颗祝福', '匿名的一颗祝福', '第三颗还未拆开的祝福', '小林']) {
    notContains(`owner locked payload hides ${needle}`, ownerLocked.json, needle);
  }

  // Access control before unlock.
  expectError('open before unlock → TREE_LOCKED', await owner.client.post(`${treePath(mainTree.shareCode)}/messages/${m1}/open`), 409, 'TREE_LOCKED');
  expectError('collection before unlock → TREE_LOCKED', await owner.client.get(`${treePath(mainTree.shareCode)}/collection`), 409, 'TREE_LOCKED');
  expectError('report before unlock → TREE_LOCKED', await owner.client.post(`${treePath(mainTree.shareCode)}/messages/${m1}/report`, { reason: 'spam' }), 409, 'TREE_LOCKED');
  expectError('guest open → 401', await guest1.post(`${treePath(mainTree.shareCode)}/messages/${m1}/open`), 401, 'AUTH_REQUIRED');
  expectError('non-owner open → NOT_TREE_OWNER', await sender.client.post(`${treePath(mainTree.shareCode)}/messages/${m1}/open`), 403, 'NOT_TREE_OWNER');
  expectError('admin open → NOT_TREE_OWNER', await admin.post(`${treePath(mainTree.shareCode)}/messages/${m1}/open`), 403, 'NOT_TREE_OWNER');
  expectError('non-owner collection → NOT_TREE_OWNER', await sender.client.get(`${treePath(mainTree.shareCode)}/collection`), 403, 'NOT_TREE_OWNER');
  expectError('admin collection → NOT_TREE_OWNER', await admin.get(`${treePath(mainTree.shareCode)}/collection`), 403, 'NOT_TREE_OWNER');
  expectError('guest collection → 401', await guest1.get(`${treePath(mainTree.shareCode)}/collection`), 401, 'AUTH_REQUIRED');
  expectError('owner delete unopened before unlock → MESSAGE_NOT_OPENED', await owner.client.del(`${treePath(mainTree.shareCode)}/messages/${m1}`), 409, 'MESSAGE_NOT_OPENED');
  expectError('collection on unknown tree', await owner.client.get('/api/trees/zzzzzzzzz/collection'), 404, 'TREE_NOT_FOUND');
  expectError('open on unknown tree', await owner.client.post('/api/trees/zzzzzzzzz/messages/m_x/open'), 404, 'TREE_NOT_FOUND');

  // ---- Many-wishes tree: seed 48, send the 49th (no TREE_FULL) ----
  const manyId = treeIdOf(manyTree.shareCode);
  const seedFirstId = seedLimitMessages({ id: manyId });
  const manyVisitor = new Client('10.60.0.4', 'manyVisitor');
  const extra = await sendMessage(manyVisitor, manyTree.shareCode, { content: '第四十九颗祝福', anonymous: true, clientRequestId: uuid() });
  eq('49th wish accepted (no cap)', extra.status, 201);
  eq('49th wish messageCount 49', extra.json?.messageCount, 49);
  check('49th wish on extra layer scale 0.40–0.60', extra.json?.ornament?.scale <= 0.6 && extra.json?.ornament?.scale >= 0.4, String(extra.json?.ornament?.scale));
  const manyView = await manyOwner.client.get(treePath(manyTree.shareCode));
  eq('owner sees 49 ornaments', manyView.json?.tree?.ornaments?.length, 49);
  const lastOrnament = manyView.json?.tree?.ornaments?.[48];
  eq('49th ornament id matches', lastOrnament?.id, extra.json?.ornament?.id);
  check('49th ornament scale small', lastOrnament?.scale <= 0.6 && lastOrnament?.scale >= 0.4, String(lastOrnament?.scale));
  eq('no maxMessages on tree view', 'maxMessages' in (manyView.json?.tree ?? {}), false);
  eq('no TREE_FULL/TREE_EXACT anywhere in 49th response', /TREE_FULL|TREE_EXACT/.test(extra.text), false);

  // ---- Other tree: del_user leaves a wish that must survive account deletion ----
  const otherWish = await sendMessage(delUser.client, otherTree.shareCode, {
    content: '留在别人树上的祝福',
    nickname: 'Alice 昵称',
    anonymous: false,
    clientRequestId: uuid(),
  });
  eq('del_user wish on other tree 201', otherWish.status, 201);
  const otherWishId = otherWish.json.ornament.id;
  // Guest wish on del_user's own (far-future) tree, to verify cascade deletion.
  const delUserTreeRes = await delUser.client.post('/api/trees', { title: '待删除用户的树', unlockAt: farUnlockAt });
  eq('del_user creates own tree', delUserTreeRes.status, 201);
  const delUserTree = delUserTreeRes.json.tree;
  const guestOnDelTree = await guest3.post(`/api/trees/${delUserTree.shareCode}/messages`, messageBody({ content: '访客留在待删除树上的祝福', anonymous: true }));
  eq('guest wish on del_user tree 201', guestOnDelTree.status, 201);
  const delTreeId = treeIdOf(delUserTree.shareCode);
  const delTreeMessageId = guestOnDelTree.json.ornament.id;

  // ---- Wait for the short-unlock trees to reveal ----
  if (Date.now() < shortUnlockMs + 300) await sleep(shortUnlockMs + 300 - Date.now());

  // ---- Main tree after unlock: open, collection, privacy invariants ----
  const publicUnlocked = await guest3.get(treePath(mainTree.shareCode));
  eq('public unlocked true', publicUnlocked.json?.tree?.unlocked, true);
  eq('public canSend false after unlock', publicUnlocked.json?.viewer?.canSend, false);
  for (const needle of ['给树主人的第一颗祝福', '匿名的一颗祝福', '第三颗还未拆开的祝福', '小林']) {
    notContains(`public unlocked payload hides ${needle}`, publicUnlocked.json, needle);
  }
  expectError('send after unlock → TREE_SEALED', await sendMessage(guest3, mainTree.shareCode, { content: '来晚了的祝福', anonymous: true }), 409, 'TREE_SEALED');

  const ownerUnlocked = await owner.client.get(treePath(mainTree.shareCode));
  eq('owner unlocked canOpen true', ownerUnlocked.json?.viewer, { isOwner: true, isAdmin: false, loggedIn: true, canSend: false, canOpen: true });
  check('owner unlocked ornaments unopened', ownerUnlocked.json?.tree?.ornaments?.every((o) => o.opened === false && o.reportPending === false));

  const open1 = await owner.client.post(`${treePath(mainTree.shareCode)}/messages/${m1}/open`);
  eq('open m1 200', open1.status, 200);
  eq('opened message content', open1.json?.message?.content, '给树主人的第一颗祝福');
  eq('opened nickname snapshot', open1.json?.message?.displayName, '小林');
  eq('opened anonymous false', open1.json?.message?.anonymous, false);
  eq('opened reportPending false', open1.json?.message?.reportPending, false);
  check('openedAt ISO', typeof open1.json?.openedAt === 'string' && !Number.isNaN(Date.parse(open1.json.openedAt)));
  eq('open counts after first', { openedCount: open1.json?.openedCount, messageCount: open1.json?.messageCount, allOpened: open1.json?.allOpened }, { openedCount: 1, messageCount: 3, allOpened: false });
  notContains('opened payload hides sender username', open1.json, sender.username);
  const open1Again = await owner.client.post(`${treePath(mainTree.shareCode)}/messages/${m1}/open`);
  eq('open idempotent same openedAt', open1Again.json?.openedAt, open1.json?.openedAt);

  // Unopened m3 cannot be deleted or reported (and report validates opened before reason).
  expectError('delete unopened → MESSAGE_NOT_OPENED', await owner.client.del(`${treePath(mainTree.shareCode)}/messages/${m3}`), 409, 'MESSAGE_NOT_OPENED');
  expectError('report unopened → MESSAGE_NOT_OPENED (even with bad reason)', await owner.client.post(`${treePath(mainTree.shareCode)}/messages/${m3}/report`, { reason: 'nonsense' }), 409, 'MESSAGE_NOT_OPENED');

  // Admin (non-owner) still cannot open or read the collection.
  expectError('admin open after unlock → NOT_TREE_OWNER', await admin.post(`${treePath(mainTree.shareCode)}/messages/${m2}/open`), 403, 'NOT_TREE_OWNER');
  expectError('admin collection after unlock → NOT_TREE_OWNER', await admin.get(`${treePath(mainTree.shareCode)}/collection`), 403, 'NOT_TREE_OWNER');

  const open2 = await owner.client.post(`${treePath(mainTree.shareCode)}/messages/${m2}/open`);
  eq('open anonymous m2 displayName', open2.json?.message?.displayName, '匿名访客');
  eq('open anonymous m2 anonymous flag', open2.json?.message?.anonymous, true);
  eq('open anonymous m2 content', open2.json?.message?.content, '匿名的一颗祝福');
  notContains('opened anonymous payload hides guest visitor id', open2.json, guest1.cookies.get('gt_visitor') ?? 'no-visitor');
  notContains('opened anonymous payload hides sender key', open2.json, 'g:');
  expectError('opening deleted/unknown message 404', await owner.client.post(`${treePath(mainTree.shareCode)}/messages/m_missing/open`), 404, 'MESSAGE_NOT_FOUND');

  const collectionBefore = await owner.client.get(`${treePath(mainTree.shareCode)}/collection`);
  eq('collection returns opened messages in order', collectionBefore.json?.messages?.map((m) => m.id), [m1, m2]);
  eq('collection counts', { openedCount: collectionBefore.json?.openedCount, messageCount: collectionBefore.json?.messageCount, allOpened: collectionBefore.json?.allOpened }, { openedCount: 2, messageCount: 3, allOpened: false });
  notContains('collection hides sender username', collectionBefore.json, sender.username);
  notContains('collection hides guest visitor id', collectionBefore.json, guest1.cookies.get('gt_visitor') ?? 'no-visitor');

  // ---- Reports: validation, dismiss, owner delete resolves pending report ----
  expectError('non-owner report → NOT_TREE_OWNER', await sender.client.post(`${treePath(mainTree.shareCode)}/messages/${m2}/report`, { reason: 'spam' }), 403, 'NOT_TREE_OWNER');
  expectError('report bad reason', await owner.client.post(`${treePath(mainTree.shareCode)}/messages/${m1}/report`, { reason: 'nonsense' }), 400, 'VALIDATION_ERROR', 'reason');
  expectError('report detail too long', await owner.client.post(`${treePath(mainTree.shareCode)}/messages/${m1}/report`, { reason: 'spam', detail: 'x'.repeat(101) }), 400, 'VALIDATION_ERROR', 'detail');
  const report1 = await owner.client.post(`${treePath(mainTree.shareCode)}/messages/${m1}/report`, { reason: 'spam', detail: '测试举报' });
  eq('report m1 201', report1.status, 201);
  eq('report m1 body', { alreadyReported: report1.json?.alreadyReported, reportPending: report1.json?.reportPending }, { alreadyReported: false, reportPending: true });
  const report1Dup = await owner.client.post(`${treePath(mainTree.shareCode)}/messages/${m1}/report`, { reason: 'other' });
  eq('duplicate report 200 idempotent', report1Dup.status, 200);
  eq('duplicate report same id', report1Dup.json?.reportId, report1.json?.reportId);
  eq('duplicate report alreadyReported', report1Dup.json?.alreadyReported, true);
  const ownerAfterReport = await owner.client.get(treePath(mainTree.shareCode));
  eq('owner sees reportPending on m1', ownerAfterReport.json?.tree?.ornaments?.find((o) => o.id === m1)?.reportPending, true);
  eq('owner sees reportPending false on m2', ownerAfterReport.json?.tree?.ornaments?.find((o) => o.id === m2)?.reportPending, false);

  // Admin report list: content only for reported messages, no sender identity.
  const adminReports = await admin.get('/api/admin/reports');
  eq('admin pending reports 200', adminReports.status, 200);
  const row1 = adminReports.json?.reports?.find((row) => row.id === report1.json.reportId);
  check('admin report row present', Boolean(row1), show(adminReports.json));
  eq('admin report message content', row1?.message?.content, '给树主人的第一颗祝福');
  eq('admin report message displayName', row1?.message?.displayName, '小林');
  eq('admin report message anonymous', row1?.message?.anonymous, false);
  eq('admin report tree ownerUsername', row1?.tree?.ownerUsername, owner.username);
  eq('admin report tree shareCode', row1?.tree?.shareCode, mainTree.shareCode);
  eq('admin report status pending', row1?.status, 'pending');
  notContains('admin reports hide sender username', adminReports.json, sender.username);
  notContains('admin reports hide unreported m3 content', adminReports.json, '第三颗还未拆开的祝福');
  notContains('admin reports hide unreported m2 content', adminReports.json, '匿名的一颗祝福');
  check('admin report list has paging fields', typeof adminReports.json?.total === 'number' && typeof adminReports.json?.pendingCount === 'number' && adminReports.json?.limit === 20 && adminReports.json?.offset === 0);

  // Dismiss report → m1 reportPending cleared.
  const dismiss = await admin.patch(`/api/admin/reports/${report1.json.reportId}`, { action: 'dismiss' });
  eq('dismiss report 200', dismiss.status, 200);
  eq('dismissed status', dismiss.json?.report?.status, 'dismissed');
  check('dismissed resolvedAt set', typeof dismiss.json?.report?.resolvedAt === 'string');
  eq('owner reportPending cleared after dismiss', (await owner.client.get(treePath(mainTree.shareCode))).json?.tree?.ornaments?.find((o) => o.id === m1)?.reportPending, false);
  expectError('resolve already-resolved report → REPORT_NOT_PENDING', await admin.patch(`/api/admin/reports/${report1.json.reportId}`, { action: 'dismiss' }), 409, 'REPORT_NOT_PENDING');
  expectError('resolve missing report → REPORT_NOT_FOUND', await admin.patch('/api/admin/reports/r_missing', { action: 'dismiss' }), 404, 'REPORT_NOT_FOUND');
  expectError('resolve report bad action', await admin.patch('/api/admin/reports/r_missing', { action: 'nonsense' }), 400, 'VALIDATION_ERROR', 'action');

  // Re-report m1, then the owner deletes m1: the pending report becomes dismissed.
  const report1b = await owner.client.post(`${treePath(mainTree.shareCode)}/messages/${m1}/report`, { reason: 'harassment' });
  eq('re-report m1 201', report1b.status, 201);
  const delM1 = await owner.client.del(`${treePath(mainTree.shareCode)}/messages/${m1}`);
  eq('delete opened m1 200', delM1.status, 200);
  eq('delete m1 counts', { ok: delM1.json?.ok, messageCount: delM1.json?.messageCount, openedCount: delM1.json?.openedCount, allOpened: delM1.json?.allOpened }, { ok: true, messageCount: 2, openedCount: 1, allOpened: false });
  eq('owner delete resolves pending report to dismissed', dbGet('SELECT status FROM reports WHERE id = ?', report1b.json.reportId)?.status, 'dismissed');
  check('deleted m1 report resolved_at set', Boolean(dbGet('SELECT resolved_at FROM reports WHERE id = ?', report1b.json.reportId)?.resolved_at));
  expectError('open deleted message → MESSAGE_NOT_FOUND', await owner.client.post(`${treePath(mainTree.shareCode)}/messages/${m1}/open`), 404, 'MESSAGE_NOT_FOUND');
  const delM1Again = await owner.client.del(`${treePath(mainTree.shareCode)}/messages/${m1}`);
  eq('delete deleted message idempotent 200', delM1Again.status, 200);
  eq('delete deleted message counts', { messageCount: delM1Again.json?.messageCount, openedCount: delM1Again.json?.openedCount, allOpened: delM1Again.json?.allOpened }, { messageCount: 2, openedCount: 1, allOpened: false });
  const collectionAfterM1 = await owner.client.get(`${treePath(mainTree.shareCode)}/collection`);
  eq('collection excludes deleted m1', collectionAfterM1.json?.messages?.map((m) => m.id), [m2]);

  // Report anonymous m2 → admin remove_message.
  const report2 = await owner.client.post(`${treePath(mainTree.shareCode)}/messages/${m2}/report`, { reason: 'harassment', detail: '测试匿名举报' });
  eq('report anonymous m2 201', report2.status, 201);
  const adminReports2 = await admin.get('/api/admin/reports');
  const row2 = adminReports2.json?.reports?.find((row) => row.id === report2.json.reportId);
  eq('admin report anonymous displayName', row2?.message?.displayName, '匿名访客');
  eq('admin report anonymous flag', row2?.message?.anonymous, true);
  notContains('admin report hides anonymous visitor id', adminReports2.json, guest1.cookies.get('gt_visitor') ?? 'no-visitor');
  const remove2 = await admin.patch(`/api/admin/reports/${report2.json.reportId}`, { action: 'remove_message' });
  eq('remove_message 200', remove2.status, 200);
  eq('remove_message report actioned', remove2.json?.report?.status, 'actioned');
  eq('remove_message message deleted', remove2.json?.report?.message?.status, 'deleted');
  eq('removed m2 not in collection', (await owner.client.get(`${treePath(mainTree.shareCode)}/collection`)).json?.messages?.map((m) => m.id), []);
  eq('removed m2 cannot be opened', (await owner.client.post(`${treePath(mainTree.shareCode)}/messages/${m2}/open`)).status, 404);
  const delM2 = await owner.client.del(`${treePath(mainTree.shareCode)}/messages/${m2}`);
  eq('owner delete admin-removed message idempotent', delM2.status, 200);
  eq('counts after m1/m2 removed', { messageCount: delM2.json?.messageCount, openedCount: delM2.json?.openedCount, allOpened: delM2.json?.allOpened }, { messageCount: 1, openedCount: 0, allOpened: false });

  // Open the remaining m3 → allOpened becomes true; collection holds only m3.
  const open3 = await owner.client.post(`${treePath(mainTree.shareCode)}/messages/${m3}/open`);
  eq('open m3 200', open3.status, 200);
  eq('open m3 allOpened true', { openedCount: open3.json?.openedCount, messageCount: open3.json?.messageCount, allOpened: open3.json?.allOpened }, { openedCount: 1, messageCount: 1, allOpened: true });
  const collectionFinal = await owner.client.get(`${treePath(mainTree.shareCode)}/collection`);
  eq('final collection only m3', collectionFinal.json?.messages?.map((m) => m.id), [m3]);
  eq('final collection allOpened', collectionFinal.json?.allOpened, true);
  eq('final ownerView', (await owner.client.get(treePath(mainTree.shareCode))).json?.tree?.ownerView, { openedCount: 1, allOpened: true });
  // Admin reports must still not contain m3's content (never reported).
  const adminReportsFinal = await admin.get('/api/admin/reports?status=all&limit=50');
  notContains('admin reports never expose unreported m3 content', adminReportsFinal.json, '第三颗还未拆开的祝福');
  const resolvedRow = adminReportsFinal.json?.reports?.find((row) => row.id === report1b.json.reportId);
  eq('resolved report status in admin list', resolvedRow?.status, 'dismissed');
  notContains('admin reports never contain password hashes', adminReportsFinal.json, 'password_hash');
  expectError('admin reports invalid status', await admin.get('/api/admin/reports?status=nonsense'), 400, 'VALIDATION_ERROR', 'status');
  const reportsResolved = await admin.get('/api/admin/reports?status=resolved');
  check('resolved filter excludes pending', reportsResolved.json?.reports?.every((row) => row.status === 'dismissed' || row.status === 'actioned'));
  const reportsAll = await admin.get('/api/admin/reports?status=all&limit=1&offset=0');
  eq('reports limit respected', reportsAll.json?.reports?.length, 1);
  check('reports all pending first', (() => {
    const statuses = adminReportsFinal.json?.reports?.map((row) => row.status) ?? [];
    const firstResolved = statuses.findIndex((status) => status !== 'pending');
    const lastPending = statuses.lastIndexOf('pending');
    return firstResolved === -1 || lastPending < firstResolved;
  })());

  // ---- Many tree after unlock: open first, delete it, ornaments stay put ----
  expectError('many tree send after unlock → TREE_SEALED', await sendMessage(new Client('10.60.0.5'), manyTree.shareCode, { content: '第五十颗祝福', anonymous: true }), 409, 'TREE_SEALED');
  const manyOpenFirst = await manyOwner.client.post(`${treePath(manyTree.shareCode)}/messages/${seedFirstId}/open`);
  eq('many open first seeded message 200', manyOpenFirst.status, 200);
  const manyDeleteFirst = await manyOwner.client.del(`${treePath(manyTree.shareCode)}/messages/${seedFirstId}`);
  eq('many delete first message 200', manyDeleteFirst.status, 200);
  const manyAfterDelete = await manyOwner.client.get(treePath(manyTree.shareCode));
  eq('many messageCount 48 after delete', manyAfterDelete.json?.tree?.messageCount, 48);
  eq('many ornaments 48 after delete', manyAfterDelete.json?.tree?.ornaments?.length, 48);
  const lastAfter = manyAfterDelete.json?.tree?.ornaments?.find((o) => o.id === lastOrnament?.id);
  eq('deleting earlier wish does not move the 49th ornament', { x: lastAfter?.x, y: lastAfter?.y, scale: lastAfter?.scale }, { x: lastOrnament?.x, y: lastOrnament?.y, scale: lastOrnament?.scale });
  eq('49th message keeps slot 48', dbGet('SELECT slot FROM messages WHERE id = ?', extra.json?.ornament?.id)?.slot, 48);

  // ---- Meta injection for real trees; HTML escaping; blocked/unknown trees ----
  const mainMeta = await fetch(`${BASE}/t/${mainTree.shareCode}`);
  const mainMetaHtml = await mainMeta.text();
  contains('tree meta title', mainMetaHtml, '<title>秘密祝福 · Christmas Tree</title>');
  contains('tree meta og:title', mainMetaHtml, 'property="og:title" content="秘密祝福 · Christmas Tree"');
  contains('tree meta og:url', mainMetaHtml, `content="${BASE}/t/${mainTree.shareCode}"`);
  contains('tree meta og:image', mainMetaHtml, `content="${BASE}/assets/og-card.png"`);
  check('tree meta counts one description', (mainMetaHtml.match(/<meta name="description"/g) ?? []).length === 1);
  check('tree meta no-cache', mainMeta.headers.get('cache-control') === 'no-cache');

  const escMeta = await fetch(`${BASE}/t/${escTree.shareCode}`);
  const escMetaHtml = await escMeta.text();
  contains('meta escapes & and quotes', escMetaHtml, '<title>A&amp;B &quot;圣诞&quot; · Christmas Tree</title>');
  notContains('meta contains no raw script tag injection', escMetaHtml, 'A&B "圣诞"');

  const unknownMeta = await fetch(`${BASE}/t/zzzzzzzzz`);
  contains('unknown tree meta default', await unknownMeta.text(), '<title>圣诞树 · Christmas Tree</title>');

  // ---- Admin tree management: list, search, block/restore, delete ----
  const adminTrees = await admin.get('/api/admin/trees?query=' + encodeURIComponent(mainTree.shareCode));
  eq('admin tree search by shareCode', adminTrees.json?.trees?.map((t) => t.shareCode), [mainTree.shareCode]);
  const mainAdminRow = adminTrees.json?.trees?.[0];
  eq('admin tree row owner', { id: mainAdminRow?.owner?.id, username: mainAdminRow?.owner?.username, status: mainAdminRow?.owner?.status }, { id: owner.userId, username: owner.username, status: 'active' });
  eq('admin tree row unlocked', mainAdminRow?.unlocked, true);
  eq('admin tree row counts', { messageCount: mainAdminRow?.messageCount, openedCount: mainAdminRow?.openedCount, pendingReports: mainAdminRow?.pendingReports }, { messageCount: 1, openedCount: 1, pendingReports: 0 });
  eq('admin tree row has no message content', 'messages' in (mainAdminRow ?? {}), false);
  const adminTreesByOwner = await admin.get('/api/admin/trees?query=' + encodeURIComponent(owner.username));
  check('admin tree search by owner username', adminTreesByOwner.json?.trees?.some((t) => t.shareCode === mainTree.shareCode));
  const adminTreesByTitle = await admin.get('/api/admin/trees?query=' + encodeURIComponent('秘密祝福'));
  check('admin tree search by title', adminTreesByTitle.json?.trees?.some((t) => t.shareCode === mainTree.shareCode));
  expectError('admin trees invalid status filter', await admin.get('/api/admin/trees?status=nonsense'), 400, 'VALIDATION_ERROR', 'status');
  expectError('admin tree patch invalid status', await admin.patch(`/api/admin/trees/${blockTree.shareCode}`, { status: 'nonsense' }), 400, 'VALIDATION_ERROR', 'status');
  expectError('admin tree patch missing', await admin.patch('/api/admin/trees/zzzzzzzzz', { status: 'blocked' }), 404, 'TREE_NOT_FOUND');
  expectError('admin tree delete missing', await admin.del('/api/admin/trees/zzzzzzzzz'), 404, 'TREE_NOT_FOUND');

  // Block the block tree.
  const blockRes = await admin.patch(`/api/admin/trees/${blockTree.shareCode}`, { status: 'blocked' });
  eq('admin block tree 200', blockRes.status, 200);
  eq('admin block tree status', blockRes.json?.tree?.status, 'blocked');
  eq('admin block tree owner info', blockRes.json?.tree?.owner?.username, blockOwner.username);
  expectError('blocked tree public → TREE_BLOCKED', await guest3.get(treePath(blockTree.shareCode)), 403, 'TREE_BLOCKED');
  expectError('blocked tree owner → TREE_BLOCKED', await blockOwner.client.get(treePath(blockTree.shareCode)), 403, 'TREE_BLOCKED');
  expectError('blocked tree owner PATCH → TREE_BLOCKED', await blockOwner.client.patch(treePath(blockTree.shareCode), { title: '新名字' }), 403, 'TREE_BLOCKED');
  expectError('blocked tree owner DELETE → TREE_BLOCKED', await blockOwner.client.del(treePath(blockTree.shareCode), { confirmTitle: '可屏蔽的树' }), 403, 'TREE_BLOCKED');
  expectError('blocked tree send → TREE_BLOCKED', await sendMessage(guest1, blockTree.shareCode, { content: '被屏蔽树的祝福', anonymous: true }), 403, 'TREE_BLOCKED');
  const blockMeta = await fetch(`${BASE}/t/${blockTree.shareCode}`);
  const blockMetaText = await blockMeta.text();
  contains('blocked tree meta uses generic title', blockMetaText, '<title>圣诞树 · Christmas Tree</title>');
  notContains('blocked tree meta does not leak title', blockMetaText, '可屏蔽的树');
  const blockedFilter = await admin.get('/api/admin/trees?status=blocked&limit=50');
  check('blocked filter includes block tree', blockedFilter.json?.trees?.some((t) => t.shareCode === blockTree.shareCode && t.status === 'blocked'));
  const restoreRes = await admin.patch(`/api/admin/trees/${blockTree.shareCode}`, { status: 'active' });
  eq('admin restore tree 200', restoreRes.json?.tree?.status, 'active');
  eq('restored tree accessible', (await guest3.get(treePath(blockTree.shareCode))).status, 200);

  // Admin deletes the block tree; children are removed (SQL invariant) and the owner's `me.tree` clears.
  const blockMessageRes = await sendMessage(guest1, blockTree.shareCode, { content: '树删除前的留言', anonymous: true });
  eq('send to restored tree 201', blockMessageRes.status, 201);
  const blockTreeId = treeIdOf(blockTree.shareCode);
  const blockMessageId = blockMessageRes.json.ornament.id;
  dbRun(
    `INSERT INTO reports (id, tree_id, message_id, reporter_user_id, reason, detail, status, created_at) VALUES (?, ?, ?, ?, 'spam', NULL, 'pending', ?)`,
    `r_orphan_${RUN}`,
    blockTreeId,
    blockMessageId,
    blockOwner.userId,
    iso(Date.now()),
  );
  const adminDeleteTreeRes = await admin.del(`/api/admin/trees/${blockTree.shareCode}`);
  eq('admin delete tree 200', adminDeleteTreeRes.json, { ok: true });
  eq('deleted tree 404', (await guest3.get(treePath(blockTree.shareCode))).status, 404);
  eq('deleted tree owner me.tree null', (await blockOwner.client.get('/api/auth/me')).json?.tree, null);
  eq('tree children removed (messages)', dbGet('SELECT COUNT(*) AS c FROM messages WHERE tree_id = ?', blockTreeId).c, 0);
  eq('tree children removed (reports)', dbGet('SELECT COUNT(*) AS c FROM reports WHERE tree_id = ?', blockTreeId).c, 0);
  eq('tree children removed (opened)', dbGet('SELECT COUNT(*) AS c FROM opened_messages WHERE tree_id = ?', blockTreeId).c, 0);
  eq('tree row removed', dbGet('SELECT COUNT(*) AS c FROM trees WHERE id = ?', blockTreeId).c, 0);
  const blockTreeSearch = await admin.get('/api/admin/trees?query=' + encodeURIComponent(blockTree.shareCode));
  eq('deleted tree absent from admin list', blockTreeSearch.json?.total, 0);

  // ---- Owner tree edit/delete lifecycle + churn cap ----
  expectError('owner PATCH bad title', await owner.client.patch(treePath(mainTree.shareCode), { title: '🎄🎄' }), 400, 'VALIDATION_ERROR', 'title');
  const renamed = await owner.client.patch(treePath(mainTree.shareCode), { title: '最终树名' });
  eq('owner rename tree 200', renamed.json?.tree?.title, '最终树名');
  eq('renamed tree public title', (await guest3.get(treePath(mainTree.shareCode))).json?.tree?.title, '最终树名');
  expectError('owner delete wrong confirmTitle', await owner.client.del(treePath(mainTree.shareCode), { confirmTitle: '最终' }), 400, 'VALIDATION_ERROR', 'confirmTitle');

  // Churn: 5 create/delete cycles, 6th create is rate limited; creation log keeps counting deleted trees.
  for (let i = 0; i < 5; i += 1) {
    const created = await churnUser.client.post('/api/trees', { title: `循环种树${i}`, unlockAt: farUnlockAt });
    eq(`churn create ${i + 1} 201`, created.status, 201);
    const shareCode = created.json.tree.shareCode;
    const deleted = await churnUser.client.del(treePath(shareCode), { confirmTitle: `循环种树${i}` });
    eq(`churn delete ${i + 1} 200`, deleted.status, 200);
    eq(`churn me.tree null ${i + 1}`, (await churnUser.client.get('/api/auth/me')).json?.tree, null);
  }
  const sixth = await churnUser.client.post('/api/trees', { title: '第六棵树', unlockAt: farUnlockAt });
  expectError('6th tree within 24h → RATE_LIMITED', sixth, 429, 'RATE_LIMITED');
  contains('tree churn message', sixth.json?.error?.message, '种过好几棵树');
  eq('tree_creation_log keeps 5 entries', dbGet('SELECT COUNT(*) AS c FROM tree_creation_log WHERE user_id = ?', churnUser.userId).c, 5);
  eq('churn user has no tree', (await churnUser.client.get('/api/auth/me')).json?.tree, null);

  // Owner deletes the main tree (after meta tests): children removed, can replant, counts drop.
  const mainTreeId = treeIdOf(mainTree.shareCode);
  const deleteMain = await owner.client.del(treePath(mainTree.shareCode), { confirmTitle: '最终树名' });
  eq('owner delete main tree 200', deleteMain.json, { ok: true });
  eq('owner deleted tree 404', (await guest3.get(treePath(mainTree.shareCode))).status, 404);
  eq('owner me.tree null after delete', (await owner.client.get('/api/auth/me')).json?.tree, null);
  eq('owner delete removes messages', dbGet('SELECT COUNT(*) AS c FROM messages WHERE tree_id = ?', mainTreeId).c, 0);
  eq('owner delete removes opened rows', dbGet('SELECT COUNT(*) AS c FROM opened_messages WHERE tree_id = ?', mainTreeId).c, 0);
  eq('owner delete removes reports', dbGet('SELECT COUNT(*) AS c FROM reports WHERE tree_id = ?', mainTreeId).c, 0);
  const replant = await owner.client.post('/api/trees', { title: '重新种的树', unlockAt: farUnlockAt });
  eq('owner can replant after delete', replant.status, 201);
  eq('replant clears me.tree', (await owner.client.get('/api/auth/me')).json?.tree?.shareCode, replant.json?.tree?.shareCode);

  return { owner, sender, otherOwner, delUser, delUserTree, delTreeId, delTreeMessageId, otherTree, otherWishId, codeUser, resetUser, roleUser, churnUser, quotaUser, limitTree, valTree, mainTreeId, escTree };
}

/* ================================================================== */
/* 3. Message validation, anti-abuse limits and idempotency            */
/* ================================================================== */

async function testMessageRules(ctx) {
  const { limitOwner, quotaUser, limitTree, valTree } = ctx;
  section('message validation, anti-abuse limits and idempotency');

  const limitTreeId = treeIdOf(limitTree.shareCode);
  const g = new Client('10.62.0.1', 'validator');

  // ---- Validation order & messages (on the far-future validation tree) ----
  const valPath = `/api/trees/${valTree.shareCode}/messages`;
  expectError('missing clientRequestId', await g.post(valPath, { content: '祝福内容', anonymous: true }), 400, 'VALIDATION_ERROR', 'clientRequestId');
  expectError('bad clientRequestId', await g.post(valPath, { content: '祝福内容', anonymous: true, clientRequestId: 'bad id' }), 400, 'VALIDATION_ERROR', 'clientRequestId');
  expectError('anonymous must be boolean', await g.post(valPath, { content: '祝福内容', anonymous: 'no', clientRequestId: uuid() }), 400, 'VALIDATION_ERROR', 'anonymous');
  expectError('blank content', await g.post(valPath, { content: '   ', anonymous: true, clientRequestId: uuid() }), 400, 'VALIDATION_ERROR', 'content');
  expectError('too long content', await g.post(valPath, { content: '祝'.repeat(201), anonymous: true, clientRequestId: uuid() }), 400, 'VALIDATION_ERROR', 'content');
  for (const lowQuality of ['🎄🎄', '。。！', '好', '哈哈哈', 'ababab']) {
    const res = await g.post(valPath, { content: lowQuality, anonymous: true, clientRequestId: uuid() });
    expectError(`low-quality content rejected: ${lowQuality}`, res, 400, 'VALIDATION_ERROR', 'content');
    contains(`low-quality message mentions 有效字符 (${lowQuality})`, res.json?.error?.message, '有效字符');
  }
  const linkRes = await g.post(valPath, { content: '点这里 https://spam.example.com', anonymous: true, clientRequestId: uuid() });
  expectError('link content rejected', linkRes, 400, 'VALIDATION_ERROR', 'content');
  contains('link message mentions 链接', linkRes.json?.error?.message, '链接');
  const phoneRes = await g.post(valPath, { content: '联系我 13800138000', anonymous: true, clientRequestId: uuid() });
  expectError('phone content rejected', phoneRes, 400, 'VALIDATION_ERROR', 'content');
  contains('phone message mentions 联系方式', phoneRes.json?.error?.message, '联系方式');
  expectError('blocked word rejected', await g.post(valPath, { content: '来赌博吧', anonymous: true, clientRequestId: uuid() }), 400, 'VALIDATION_ERROR', 'content');
  expectError('HTML markup rejected', await g.post(valPath, { content: '<script>alert(1)</script>', anonymous: true, clientRequestId: uuid() }), 400, 'VALIDATION_ERROR', 'content');
  expectError('missing nickname for signed guest', await g.post(valPath, { content: '圣诞快乐', anonymous: false, clientRequestId: uuid() }), 400, 'VALIDATION_ERROR', 'nickname');
  expectError('blank nickname for signed guest', await g.post(valPath, { content: '圣诞快乐', anonymous: false, nickname: '  ', clientRequestId: uuid() }), 400, 'VALIDATION_ERROR', 'nickname');
  const anonBadNick = await g.post(valPath, { content: '匿名也快乐', anonymous: true, nickname: 'bad www.example.com', clientRequestId: uuid() });
  eq('anonymous ignores unsafe nickname', anonBadNick.status, 201);
  const signedDefault = await g.post(valPath, { content: '署名但没填昵称', anonymous: false, clientRequestId: uuid() });
  eq('signed guest still needs nickname', signedDefault.status, 400);
  expectError('signed guest without nickname field', signedDefault, 400, 'VALIDATION_ERROR', 'nickname');
  // Logged-in user omitting nickname defaults to username.
  const namedOwner = ctx.owner; // main owner; has no tree now? it was replanted; use its username on val tree (not owner of val tree)
  const defaultNickname = await sendMessage(namedOwner.client, valTree.shareCode, { content: '登录用户默认昵称', anonymous: false, nickname: undefined, clientRequestId: uuid() });
  eq('logged-in user blank nickname defaults to username', defaultNickname.status, 201);
  // Its display name is only visible after reveal; verify via DB snapshot directly.
  eq('default display_name is username', dbGet('SELECT display_name FROM messages WHERE id = ?', defaultNickname.json?.ornament?.id)?.display_name, namedOwner.username);

  // Anonymous display name is always 匿名访客, even when a nickname is supplied.
  const anonStored = dbGet('SELECT display_name, anonymous FROM messages WHERE id = ?', anonBadNick.json?.ornament?.id);
  eq('anonymous display_name stored as 匿名访客', { displayName: anonStored?.display_name, anonymous: anonStored?.anonymous }, { displayName: '匿名访客', anonymous: 1 });

  // ---- Idempotency + cooldown + per-tree cap (5) + duplicate content ----
  const senderA = new Client('10.62.0.2', 'quotaSender');
  const requestId = uuid();
  const firstLimit = await sendMessage(senderA, limitTree.shareCode, { content: '第一颗限额祝福', anonymous: true, clientRequestId: requestId });
  eq('limit first wish 201', firstLimit.status, 201);
  eq('limit first wish duplicate false', firstLimit.json?.duplicate, false);
  const replayLimit = await sendMessage(senderA, limitTree.shareCode, { content: '第一颗限额祝福', anonymous: true, clientRequestId: requestId });
  eq('idempotent replay 200', replayLimit.status, 200);
  eq('idempotent replay duplicate true', replayLimit.json?.duplicate, true);
  eq('idempotent replay same ornament', replayLimit.json?.ornament?.id, firstLimit.json?.ornament?.id);
  eq('idempotent replay messageCount unchanged', replayLimit.json?.messageCount, 1);
  eq('idempotent replay does not add rows', dbGet('SELECT COUNT(*) AS c FROM messages WHERE tree_id = ? AND sender_key = ?', limitTreeId, `g:${senderA.cookies.get('gt_visitor')}`).c, 1);
  // Idempotent replay still validates content first.
  expectError('replay with invalid content → validation error', await senderA.post(`/api/trees/${limitTree.shareCode}/messages`, { content: '🎄🎄', anonymous: true, clientRequestId: requestId }), 400, 'VALIDATION_ERROR', 'content');

  const tooFast = await sendMessage(senderA, limitTree.shareCode, { content: '第二颗太快了', anonymous: true });
  expectError('6-second cooldown', tooFast, 429, 'MESSAGE_RATE_LIMITED');
  contains('cooldown message', tooFast.json?.error?.message, '稍等几秒');
  shiftTreeMessages(limitTreeId, 30);
  for (let i = 2; i <= 5; i += 1) {
    const next = await sendMessage(senderA, limitTree.shareCode, { content: `第${i}颗限额祝福`, anonymous: true });
    eq(`per-tree wish ${i} accepted`, next.status, 201);
    eq(`messageCount after wish ${i}`, next.json?.messageCount, i);
    if (i < 5) shiftTreeMessages(limitTreeId, 30);
  }
  shiftTreeMessages(limitTreeId, 30);
  const sixth = await sendMessage(senderA, limitTree.shareCode, { content: '第六颗限额祝福', anonymous: true });
  expectError('per-tree cap 5 per sender', sixth, 429, 'MESSAGE_RATE_LIMITED');
  contains('per-tree cap message mentions 5 颗', sixth.json?.error?.message, '5 颗');
  eq('per-tree slots grow monotonically', dbAll('SELECT slot FROM messages WHERE tree_id = ? ORDER BY slot ASC', limitTreeId).map((row) => row.slot).slice(0, 5), [0, 1, 2, 3, 4]);

  // Duplicate / near-duplicate content within 24h (punctuation/emoji ignored).
  const dupSender = new Client('10.62.0.3', 'dupSender');
  const dupFirst = await sendMessage(dupSender, limitTree.shareCode, { content: '重复的祝福', anonymous: true });
  eq('different sender unaffected by other sender quota', dupFirst.status, 201);
  shiftTreeMessages(limitTreeId, 30);
  const dupSecond = await sendMessage(dupSender, limitTree.shareCode, { content: '重复的祝福！', anonymous: true });
  expectError('near-duplicate content 429', dupSecond, 429, 'MESSAGE_RATE_LIMITED');
  contains('duplicate message', dupSecond.json?.error?.message, '刚刚已经挂过');
  shiftTreeMessages(limitTreeId, 30);
  const dupThird = await sendMessage(dupSender, limitTree.shareCode, { content: '换一句新的祝福', anonymous: true });
  eq('new content from same sender accepted', dupThird.status, 201);

  // 24h sender cap across all trees: 2 real + 18 seeded = 20, then rejected.
  const quotaFirst = await sendMessage(quotaUser.client, limitTree.shareCode, { content: '配额祝福一', anonymous: true });
  eq('quota first 201', quotaFirst.status, 201);
  shiftTreeMessages(limitTreeId, 30);
  const quotaSecond = await sendMessage(quotaUser.client, limitTree.shareCode, { content: '配额祝福二', anonymous: true });
  eq('quota second 201', quotaSecond.status, 201);
  seedQuotaMessages({ id: limitTreeId }, `u:${quotaUser.userId}`, quotaUser.userId, 18, `m_seed_quota_${RUN}`);
  eq('quota sender has 20 messages in 24h', dbGet('SELECT COUNT(*) AS c FROM messages WHERE sender_key = ? AND created_at >= ?', `u:${quotaUser.userId}`, iso(Date.now() - 24 * 60 * 60 * 1000)).c, 20);
  const overQuota = await sendMessage(quotaUser.client, limitTree.shareCode, { content: '第二十一条祝福', anonymous: true });
  expectError('24h sender cap 20', overQuota, 429, 'MESSAGE_RATE_LIMITED');
  contains('daily cap message', overQuota.json?.error?.message, '今天已经挂了不少');
  const otherOnLimit = await sendMessage(new Client('10.62.0.4'), limitTree.shareCode, { content: '另一位朋友的祝福', anonymous: true });
  eq('other sender unaffected by quota', otherOnLimit.status, 201);

  // A message with 10+ lines is rejected; >5 per tree is enforced by counts, not slots.
  expectError('too many lines rejected', await new Client('10.62.0.5').post(`/api/trees/${valTree.shareCode}/messages`, { content: Array.from({ length: 11 }, (_, i) => `第${i}行`).join('\n'), anonymous: true, clientRequestId: uuid() }), 400, 'VALIDATION_ERROR', 'content');

  // DB sanity: content_key stores meaningfulText(content), and no TREE_FULL was ever returned.
  const firstRow = dbGet('SELECT content_key FROM messages WHERE id = ?', firstLimit.json?.ornament?.id);
  eq('content_key normalised', firstRow?.content_key, '第一颗限额祝福');
  eq('no TREE_FULL in database/API wording', dbAll("SELECT id FROM messages WHERE sender_key LIKE '%TREE_FULL%'").length, 0);
}

/* ================================================================== */
/* 4. Admin: guards, users, recovery-code search, reset, roles, delete */
/* ================================================================== */

async function testAdmin(ctx) {
  const { admin, adminId, owner, sender, otherOwner, delUser, delUserTree, delTreeId, delTreeMessageId, otherTree, otherWishId, codeUser, resetUser, roleUser } = ctx;
  section('admin guards, users, recovery-code search, reset, roles and cascade delete');

  // ---- Guards ----
  expectError('admin overview unauth 401', await new Client('10.63.0.1').get('/api/admin/overview'), 401, 'AUTH_REQUIRED');
  expectError('admin overview normal user 403', await owner.client.get('/api/admin/overview'), 403, 'FORBIDDEN');
  for (const [method, urlPath, body] of [
    ['GET', '/api/admin/reports', undefined],
    ['GET', '/api/admin/users', undefined],
    ['GET', '/api/admin/trees', undefined],
    ['PATCH', '/api/admin/users/someone', { status: 'disabled' }],
    ['POST', '/api/admin/users/someone/reset-password', { newPassword: 'BrandNewPass9' }],
    ['DELETE', '/api/admin/users/someone', undefined],
    ['PATCH', '/api/admin/trees/somecode', { status: 'blocked' }],
    ['DELETE', '/api/admin/trees/somecode', undefined],
  ]) {
    const res = await owner.client.request(method, urlPath, body);
    expectError(`normal user blocked from ${method} ${urlPath}`, res, 403, 'FORBIDDEN');
  }
  expectError('unknown admin route as normal user → 403', await owner.client.get('/api/admin/nope'), 403, 'FORBIDDEN');
  expectError('unknown admin route as unknown guest → 401', await new Client('10.63.0.2').get('/api/admin/nope'), 401, 'AUTH_REQUIRED');
  expectError('unknown admin route as admin → 404', await admin.get('/api/admin/nope'), 404, 'NOT_FOUND');

  // ---- Overview ----
  const overview = await admin.get('/api/admin/overview');
  eq('overview 200', overview.status, 200);
  check('overview shapes', typeof overview.json?.users?.total === 'number' && typeof overview.json?.users?.active === 'number' && typeof overview.json?.users?.disabled === 'number' && typeof overview.json?.users?.admins === 'number' && typeof overview.json?.trees?.total === 'number' && typeof overview.json?.trees?.active === 'number' && typeof overview.json?.trees?.blocked === 'number' && typeof overview.json?.messages?.total === 'number' && typeof overview.json?.messages?.active === 'number' && typeof overview.json?.messages?.opened === 'number' && typeof overview.json?.reports?.pending === 'number');
  eq('overview user totals add up', overview.json?.users?.active + overview.json?.users?.disabled, overview.json?.users?.total);
  eq('overview tree totals add up', overview.json?.trees?.active + overview.json?.trees?.blocked, overview.json?.trees?.total);
  check('overview has admins ≥ 1', overview.json?.users?.admins >= 1);
  check('overview serverTime ISO', typeof overview.json?.serverTime === 'string' && !Number.isNaN(Date.parse(overview.json.serverTime)));
  eq('overview never contains content', /给树主人的第一颗祝福|匿名的一颗祝福|重复的祝福/.test(overview.text), false);

  // ---- Users list, filters, pagination, recovery-code search ----
  const usersAll = await admin.get('/api/admin/users?limit=50');
  eq('users list 200', usersAll.status, 200);
  check('users list includes recovery codes', usersAll.json?.users?.every((user) => /^[2-9A-HJ-NP-Z]{4}(?:-[2-9A-HJ-NP-Z]{4}){3}$/.test(user.recoveryCode)));
  notContains('users list hides password hashes', usersAll.json, 'password_hash');
  notContains('users list hides stored hash format', usersAll.json, 'pbkdf2$');
  check('users list has no message content', !/给树主人的第一颗祝福|匿名的一颗祝福/.test(usersAll.text));
  const codeList = await admin.get('/api/admin/users?query=' + encodeURIComponent(codeUser.username));
  eq('search user by username', codeList.json?.users?.map((user) => user.username), [codeUser.username]);
  eq('user list exposes identity code', codeList.json?.users?.[0]?.recoveryCode, codeUser.recoveryCode);
  eq('user with no tree has tree null', codeList.json?.users?.[0]?.tree, null);
  const byFullCode = await admin.get('/api/admin/users?query=' + encodeURIComponent(codeUser.recoveryCode));
  eq('search user by full recovery code', byFullCode.json?.users?.map((user) => user.username), [codeUser.username]);
  const partialCode = codeUser.recoveryCode.replace(/-/g, '').slice(0, 12);
  const byPartialCode = await admin.get('/api/admin/users?query=' + encodeURIComponent(partialCode));
  check('search user by partial code (no dashes)', byPartialCode.json?.users?.some((user) => user.username === codeUser.username));
  const byLowerCode = await admin.get('/api/admin/users?query=' + encodeURIComponent(codeUser.recoveryCode.toLowerCase().slice(0, 10)));
  check('recovery code search is case-insensitive', byLowerCode.json?.users?.some((user) => user.username === codeUser.username));
  const wildcard = await admin.get('/api/admin/users?query=%25');
  eq('LIKE wildcard % is escaped', wildcard.json?.total, 0);
  const adminFilter = await admin.get('/api/admin/users?role=admin');
  check('role=admin filter', adminFilter.json?.users?.length >= 1 && adminFilter.json?.users?.every((user) => user.role === 'admin'));
  expectError('invalid role filter → 400', await admin.get('/api/admin/users?role=superadmin'), 400, 'VALIDATION_ERROR', 'role');
  expectError('invalid status filter → 400', await admin.get('/api/admin/users?status=deleted'), 400, 'VALIDATION_ERROR', 'status');
  const page1 = await admin.get('/api/admin/users?limit=2&offset=0');
  const page2 = await admin.get('/api/admin/users?limit=2&offset=2');
  eq('users pagination limit', page1.json?.users?.length, 2);
  check('users pagination offset differs', page1.json?.users?.[0]?.id !== page2.json?.users?.[0]?.id);
  check('users paging metadata', page1.json?.limit === 2 && page1.json?.offset === 0 && page2.json?.offset === 2);
  const ownerRow = (await admin.get('/api/admin/users?query=' + encodeURIComponent(owner.username))).json?.users?.[0];
  eq('user row tree summary', { shareCode: ownerRow?.tree?.shareCode, status: ownerRow?.tree?.status, unlockAt: ownerRow?.tree?.unlockAt }, { shareCode: ownerRow?.tree?.shareCode, status: 'active', unlockAt: ownerRow?.tree?.unlockAt });
  check('user row tree has counts', typeof ownerRow?.tree?.messageCount === 'number' && typeof ownerRow?.tree?.openedCount === 'number');

  // ---- Password reset ----
  const resetLogin = await loginClient(resetUser.username, BASE_PASSWORD);
  expectError('reset password weak → field newPassword', await admin.post(`/api/admin/users/${resetUser.userId}/reset-password`, { newPassword: 'short' }), 400, 'VALIDATION_ERROR', 'newPassword');
  expectError('admin cannot reset own password via admin API', await admin.post(`/api/admin/users/${adminId}/reset-password`, { newPassword: 'OtherPass9' }), 400, 'CANNOT_RESET_SELF');
  const reset = await admin.post(`/api/admin/users/${resetUser.userId}/reset-password`, { newPassword: 'BrandNewPass9' });
  eq('reset password 200', reset.json, { ok: true });
  eq('reset revokes sessions', (await resetLogin.get('/api/auth/me')).json?.user, null);
  expectError('old password rejected after reset', await new Client('10.63.0.3').post('/api/auth/login', { username: resetUser.username, password: BASE_PASSWORD }), 401, 'INVALID_CREDENTIALS');
  const newPassLogin = await loginClient(resetUser.username, 'BrandNewPass9', '10.63.0.4');
  check('new password works after reset', Boolean(newPassLogin.cookies.get('gt_session')));
  expectError('reset missing user', await admin.post('/api/admin/users/u_missing/reset-password', { newPassword: 'BrandNewPass9' }), 404, 'USER_NOT_FOUND');

  // ---- Disable / enable ----
  const disabled = await admin.patch(`/api/admin/users/${resetUser.userId}`, { status: 'disabled' });
  eq('disable user 200', disabled.json?.user?.status, 'disabled');
  eq('disabled user session revoked', (await newPassLogin.get('/api/auth/me')).json?.user, null);
  const disabledLogin = await new Client('10.63.0.5').post('/api/auth/login', { username: resetUser.username, password: 'BrandNewPass9' });
  expectError('disabled user login → ACCOUNT_DISABLED', disabledLogin, 403, 'ACCOUNT_DISABLED');
  const disabledFilter = await admin.get('/api/admin/users?status=disabled&limit=50');
  check('status=disabled filter includes user', disabledFilter.json?.users?.some((user) => user.username === resetUser.username));
  const enabled = await admin.patch(`/api/admin/users/${resetUser.userId}`, { status: 'active' });
  eq('re-enable user 200', enabled.json?.user?.status, 'active');
  eq('re-enabled user can login', (await new Client('10.63.0.6').post('/api/auth/login', { username: resetUser.username, password: 'BrandNewPass9' })).status, 200);

  // ---- Role promote / demote (sessions revoked on role change) ----
  const roleClient = await loginClient(roleUser.username, BASE_PASSWORD);
  const promote = await admin.patch(`/api/admin/users/${roleUser.userId}`, { role: 'admin' });
  eq('promote to admin 200', promote.json?.user?.role, 'admin');
  eq('role change revokes old session', (await roleClient.get('/api/auth/me')).json?.user, null);
  const promotedClient = await loginClient(roleUser.username, BASE_PASSWORD);
  eq('promoted user can access admin', (await promotedClient.get('/api/admin/overview')).status, 200);
  const demote = await admin.patch(`/api/admin/users/${roleUser.userId}`, { role: 'user' });
  eq('demote to user 200', demote.json?.user?.role, 'user');
  eq('demotion revokes admin session', (await promotedClient.get('/api/admin/overview')).status, 401);
  const demotedClient = await loginClient(roleUser.username, BASE_PASSWORD);
  expectError('demoted user gets 403 on admin API', await demotedClient.get('/api/admin/overview'), 403, 'FORBIDDEN');

  // ---- Self protection and input validation ----
  expectError('admin cannot disable self', await admin.patch(`/api/admin/users/${adminId}`, { status: 'disabled' }), 400, 'CANNOT_MODIFY_SELF');
  expectError('admin cannot change own role', await admin.patch(`/api/admin/users/${adminId}`, { role: 'user' }), 400, 'CANNOT_MODIFY_SELF');
  expectError('admin cannot delete self', await admin.del(`/api/admin/users/${adminId}`), 400, 'CANNOT_MODIFY_SELF');
  expectError('admin self reset rejected', await admin.post(`/api/admin/users/${adminId}/reset-password`, { newPassword: 'OtherPass9' }), 400, 'CANNOT_RESET_SELF');
  const adminSelf = await admin.get('/api/auth/me');
  eq('admin identity unchanged after self-protection attempts', adminSelf.json?.user?.role, 'admin');
  expectError('patch missing user → USER_NOT_FOUND', await admin.patch('/api/admin/users/u_missing', { status: 'disabled' }), 404, 'USER_NOT_FOUND');
  expectError('delete missing user → USER_NOT_FOUND', await admin.del('/api/admin/users/u_missing'), 404, 'USER_NOT_FOUND');
  expectError('patch user with no fields → 400', await admin.patch(`/api/admin/users/${codeUser.userId}`, {}), 400, 'VALIDATION_ERROR');
  expectError('patch user bad status → 400', await admin.patch(`/api/admin/users/${codeUser.userId}`, { status: 'deleted' }), 400, 'VALIDATION_ERROR', 'status');
  expectError('patch user bad role → 400', await admin.patch(`/api/admin/users/${codeUser.userId}`, { role: 'superadmin' }), 400, 'VALIDATION_ERROR', 'role');

  // ---- User delete: own tree cascaded; wishes on other trees preserved with detached sender ----
  const delUserRow = (await admin.get('/api/admin/users?query=' + encodeURIComponent(delUser.username))).json?.users?.[0];
  eq('del_user row shows own tree', delUserRow?.tree?.shareCode, delUserTree.shareCode);
  const deleteUserRes = await admin.del(`/api/admin/users/${delUser.userId}`);
  eq('delete user 200', deleteUserRes.json, { ok: true });
  eq('deleted user absent from users list', (await admin.get('/api/admin/users?query=' + encodeURIComponent(delUser.username))).json?.total, 0);
  eq('deleted user own tree 404', (await new Client('10.63.0.7').get(treePath(delUserTree.shareCode))).status, 404);
  eq('deleted user own tree rows removed', dbGet('SELECT COUNT(*) AS c FROM messages WHERE tree_id = ?', delTreeId).c, 0);
  eq('deleted user own tree removed', dbGet('SELECT COUNT(*) AS c FROM trees WHERE id = ?', delTreeId).c, 0);
  eq('deleted user sessions removed', dbGet('SELECT COUNT(*) AS c FROM sessions WHERE user_id = ?', delUser.userId).c, 0);
  eq('deleted user creation log removed', dbGet('SELECT COUNT(*) AS c FROM tree_creation_log WHERE user_id = ?', delUser.userId).c, 0);
  eq('deleted user message row on other tree kept', dbGet('SELECT COUNT(*) AS c FROM messages WHERE id = ?', otherWishId).c, 1);
  const otherWishRow = dbGet('SELECT sender_key, sender_user_id, display_name, content FROM messages WHERE id = ?', otherWishId);
  eq('deleted user sender_key severed', otherWishRow?.sender_key, `deleted:${otherWishId}`);
  eq('deleted user sender_user_id nulled', otherWishRow?.sender_user_id, null);
  eq('deleted user message snapshot kept', { displayName: otherWishRow?.display_name, content: otherWishRow?.content }, { displayName: 'Alice 昵称', content: '留在别人树上的祝福' });
  eq('deleted user message still visible on tree', (await new Client('10.63.0.8').get(treePath(otherTree.shareCode))).json?.tree?.messageCount, 1);
  const otherOpen = await otherOwner.client.post(`${treePath(otherTree.shareCode)}/messages/${otherWishId}/open`);
  eq('deleted user wish can still be opened', otherOpen.status, 200);
  eq('deleted user wish content preserved', otherOpen.json?.message?.content, '留在别人树上的祝福');
  eq('deleted user wish nickname snapshot preserved', otherOpen.json?.message?.displayName, 'Alice 昵称');
  notContains('deleted user wish does not reveal old username', otherOpen.json, delUser.username);
  // The guest message on the deleted tree is gone too.
  eq('guest wish on deleted tree removed', dbGet('SELECT COUNT(*) AS c FROM messages WHERE id = ?', delTreeMessageId).c, 0);
}

/* ================================================================== */
/* 5. Concurrency: races are settled by D1 unique constraints          */
/* ================================================================== */

async function testConcurrency() {
  section('concurrency: register / tree creation / idempotent send races');

  // Concurrent registration of the same username: exactly one wins.
  const raceName = `race_${RUN}`;
  const [r1, r2] = await Promise.all([
    new Client('10.80.0.1').post('/api/auth/register', { username: raceName, password: BASE_PASSWORD }),
    new Client('10.80.0.2').post('/api/auth/register', { username: raceName, password: BASE_PASSWORD }),
  ]);
  eq('concurrent register: one 201, one 409', [r1.status, r2.status].sort(), [201, 409]);
  const regLoser = r1.status === 409 ? r1 : r2;
  eq('concurrent register loser code', regLoser.json?.error?.code, 'USERNAME_TAKEN');
  eq('concurrent register: single user row', dbGet('SELECT COUNT(*) AS c FROM users WHERE username_key = ?', raceName.toLowerCase()).c, 1);

  // Concurrent tree creation for one account: exactly one tree.
  const concUser = await registerUser(`conc_${RUN}`, BASE_PASSWORD, '10.80.0.3');
  const unlockAt = iso(Date.now() + 60 * 60 * 1000);
  const [t1, t2] = await Promise.all([
    concUser.client.post('/api/trees', { title: '并发种树', unlockAt }),
    concUser.client.post('/api/trees', { title: '并发种树', unlockAt }),
  ]);
  eq('concurrent create tree: one 201, one 409', [t1.status, t2.status].sort(), [201, 409]);
  const treeLoser = t1.status === 409 ? t1 : t2;
  eq('concurrent create tree loser code', treeLoser.json?.error?.code, 'TREE_EXISTS');
  eq('concurrent create tree: single tree row', dbGet('SELECT COUNT(*) AS c FROM trees WHERE owner_id = ?', concUser.userId).c, 1);
  eq('concurrent create tree: single creation-log row', dbGet('SELECT COUNT(*) AS c FROM tree_creation_log WHERE user_id = ?', concUser.userId).c, 1);
  const concTree = (t1.status === 201 ? t1 : t2).json.tree;

  // Concurrent send with the same clientRequestId: one 201, the other replays as 200.
  const raceGuest = new Client('10.80.0.4', 'raceGuest');
  await raceGuest.get('/api/auth/me'); // establish the gt_visitor cookie first
  const requestId = uuid();
  const payload = { content: '并发幂等祝福', anonymous: true, clientRequestId: requestId };
  const [m1, m2] = await Promise.all([
    raceGuest.post(`/api/trees/${concTree.shareCode}/messages`, payload),
    raceGuest.post(`/api/trees/${concTree.shareCode}/messages`, payload),
  ]);
  eq('concurrent idempotent send: one 201, one 200', [m1.status, m2.status].sort(), [200, 201]);
  const created = m1.status === 201 ? m1 : m2;
  const replayed = m1.status === 200 ? m1 : m2;
  eq('concurrent idempotent send: same ornament', replayed.json?.ornament?.id, created.json?.ornament?.id);
  eq('concurrent idempotent send: duplicate flag true', replayed.json?.duplicate, true);
  eq('concurrent idempotent send: single message row', dbGet('SELECT COUNT(*) AS c FROM messages WHERE tree_id = ?', treeIdOf(concTree.shareCode)).c, 1);
  eq('concurrent idempotent send: messageCount 1', created.json?.messageCount, 1);
}

/* ================================================================== */
/* 6. IP rate limits (isolate memory; tested via CF-Connecting-IP)     */
/* ================================================================== */

async function testRateLimits() {
  section('IP rate limits (register / login / message / tree creation)');

  // Register: 10/hour/IP.
  const regIp = '10.70.0.1';
  const regStatuses = [];
  for (let i = 0; i < 11; i += 1) {
    const res = await new Client(regIp).post('/api/auth/register', { username: `rl${i}_${RUN}`, password: BASE_PASSWORD });
    regStatuses.push(res.status);
    if (i === 10) {
      expectError('11th register from same IP → RATE_LIMITED', res, 429, 'RATE_LIMITED');
      check('register throttle Retry-After', Number(res.headers.get('retry-after')) >= 1, res.headers.get('retry-after'));
    }
  }
  check('first 10 registers from same IP succeed', regStatuses.slice(0, 10).every((status) => status === 201), regStatuses.join(','));

  // Login: 60/10min/IP (distinct unknown usernames so the per-username failure cap is not involved).
  const loginIp = '10.70.0.2';
  let lastLogin = null;
  for (let i = 0; i < 61; i += 1) {
    lastLogin = await new Client(loginIp).post('/api/auth/login', { username: `ghost${i}_${RUN}`, password: 'WrongPass1' });
    if (i < 60) check(`login attempt ${i + 1} not IP-limited`, lastLogin.status === 401, String(lastLogin.status));
  }
  expectError('61st login from same IP → RATE_LIMITED', lastLogin, 429, 'RATE_LIMITED');
  check('login IP throttle Retry-After', Number(lastLogin.headers.get('retry-after')) >= 1, lastLogin.headers.get('retry-after'));

  // Message IP limit: 40/min/IP. Different visitor per message so per-sender limits do not apply.
  const msgOwner = await registerUser(`rlmsg_${RUN}`, BASE_PASSWORD, '10.70.0.3');
  const msgTreeRes = await msgOwner.client.post('/api/trees', { title: '留言限流树', unlockAt: iso(Date.now() + 60 * 60 * 1000) });
  eq('rate-limit message tree 201', msgTreeRes.status, 201);
  const msgTree = msgTreeRes.json.tree;
  const msgIp = '10.70.0.4';
  let lastMsg = null;
  for (let i = 0; i < 41; i += 1) {
    lastMsg = await new Client(msgIp, `rlguest${i}`).post(`/api/trees/${msgTree.shareCode}/messages`, {
      content: `限流测试祝福第${i}号`,
      anonymous: true,
      clientRequestId: uuid(),
    });
    if (i < 40) check(`message ${i + 1} from same IP allowed`, lastMsg.status === 201, `${lastMsg.status} ${lastMsg.text.slice(0, 120)}`);
  }
  expectError('41st message from same IP → RATE_LIMITED', lastMsg, 429, 'RATE_LIMITED');
  check('message IP throttle Retry-After', Number(lastMsg.headers.get('retry-after')) >= 1, lastMsg.headers.get('retry-after'));
  eq('40 messages stored on rate-limit tree', dbGet('SELECT COUNT(*) AS c FROM messages WHERE tree_id = ?', treeIdOf(msgTree.shareCode)).c, 40);

  // Tree creation IP limit: 20/24h/IP (accounts registered from distinct IPs, trees planted from one IP).
  const createIp = '10.70.0.5';
  const creators = [];
  for (let i = 0; i < 21; i += 1) {
    creators.push(await registerUser(`rltree${i}_${RUN}`, BASE_PASSWORD, `10.70.1.${i + 1}`));
  }
  let lastCreate = null;
  for (let i = 0; i < 21; i += 1) {
    lastCreate = await creators[i].client.post('/api/trees', { title: `批量树${i}`, unlockAt: iso(Date.now() + 60 * 60 * 1000) }, { ip: createIp });
    if (i < 20) check(`tree create ${i + 1} from same IP allowed`, lastCreate.status === 201, `${lastCreate.status} ${lastCreate.text.slice(0, 120)}`);
  }
  expectError('21st tree create from same IP → RATE_LIMITED', lastCreate, 429, 'RATE_LIMITED');
  check('tree create IP throttle Retry-After', Number(lastCreate.headers.get('retry-after')) >= 1, lastCreate.headers.get('retry-after'));
}

/* ================================================================== */
/* Run                                                                 */
/* ================================================================== */

async function main() {
  console.log(`Cloudflare Workers local E2E — base=${BASE}  run=${RUN}`);
  console.log(`local D1 file: ${d1Files[0]}`);
  await testHealthAndStatic();
  const auth = await testAuth();
  const trees = await testTreesAndReveal(auth);
  const all = { ...auth, ...trees };
  await testMessageRules(all);
  await testAdmin(all);
  await testConcurrency();
  await testRateLimits();

  console.log(`\n${'='.repeat(60)}`);
  if (failures.length === 0) {
    console.log(`ALL CHECKS PASSED — ${passed} assertions, 0 failures`);
  } else {
    console.log(`${passed} passed, ${failures.length} FAILED:`);
    for (const failure of failures) console.log(` - ${failure.name}${failure.detail ? `: ${failure.detail}` : ''}`);
    process.exitCode = 1;
  }
}

main()
  .catch((error) => {
    console.error('\nE2E script crashed:', error);
    process.exitCode = 1;
  })
  .finally(() => {
    try {
      db.close();
    } catch {
      // ignore
    }
  });
