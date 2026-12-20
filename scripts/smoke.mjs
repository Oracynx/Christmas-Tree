#!/usr/bin/env node
// Quick end-to-end API smoke test. Usage:
//   BASE_URL=http://127.0.0.1:8799 ADMIN_USERNAME=admin ADMIN_PASSWORD=... node scripts/smoke.mjs
import crypto from 'node:crypto';

const BASE = process.env.BASE_URL || 'http://127.0.0.1:8787';
const ADMIN_USERNAME = process.env.ADMIN_USERNAME || 'admin';
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || '';

class Jar {
  constructor() {
    this.cookies = new Map();
  }
  capture(response) {
    const list = response.headers.getSetCookie?.() ?? [];
    for (const raw of list) {
      const pair = raw.split(';')[0];
      const index = pair.indexOf('=');
      if (index < 0) continue;
      const name = pair.slice(0, index);
      const value = pair.slice(index + 1);
      if (value) this.cookies.set(name, value);
      else this.cookies.delete(name);
    }
  }
  header() {
    return [...this.cookies.entries()].map(([k, v]) => `${k}=${v}`).join('; ');
  }
}

async function call(jar, method, path, body) {
  const headers = { Accept: 'application/json' };
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const cookie = jar.header();
  if (cookie) headers.Cookie = cookie;
  const response = await fetch(`${BASE}${path}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  jar.capture(response);
  let json = null;
  try {
    json = await response.json();
  } catch {
    // ignore empty
  }
  return { status: response.status, json };
}

let failures = 0;
function check(name, condition, extra = '') {
  if (condition) {
    console.log(`  ok  ${name}`);
  } else {
    failures += 1;
    console.log(`  FAIL ${name} ${extra}`);
  }
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const admin = new Jar();
const owner = new Jar();
const visitor = new Jar();
const stamp = Date.now().toString(36);
const ownerName = `owner_${stamp}`;
const ownerPassword = 'Owner-2026-dev';
const unlockAt = new Date(Date.now() + 6500).toISOString();

const health = await call(admin, 'GET', '/api/health');
check('health', health.status === 200 && health.json?.ok === true);

const login = await call(admin, 'POST', '/api/auth/login', {
  username: ADMIN_USERNAME,
  password: ADMIN_PASSWORD,
});
check('admin login', login.status === 200 && login.json?.user?.role === 'admin', JSON.stringify(login.json));

const register = await call(owner, 'POST', '/api/auth/register', {
  username: ownerName,
  password: ownerPassword,
});
check('register owner', register.status === 201 && register.json?.user?.username === ownerName, JSON.stringify(register.json));

const create = await call(owner, 'POST', '/api/trees', {
  title: '给妈妈的圣诞树',
  unlockAt,
});
check('create tree', create.status === 201 && !!create.json?.tree?.shareCode, JSON.stringify(create.json));
const shareCode = create.json?.tree?.shareCode;

const before = await call(visitor, 'GET', `/api/trees/${shareCode}`);
check('visitor read locked tree', before.status === 200 && before.json?.tree?.unlocked === false && before.json?.viewer?.canSend === true);
check('locked tree has no content', !JSON.stringify(before.json).includes('content'));

const content = '圣诞快乐！愿你新的一年被温柔以待，所愿皆成真。';
const clientRequestId = crypto.randomUUID();
const sent = await call(visitor, 'POST', `/api/trees/${shareCode}/messages`, {
  content,
  anonymous: false,
  nickname: '小林',
  clientRequestId,
});
check('visitor sends message', sent.status === 201 && sent.json?.messageCount === 1, JSON.stringify(sent.json));
const ornamentId = sent.json?.ornament?.id;

const replay = await call(visitor, 'POST', `/api/trees/${shareCode}/messages`, {
  content,
  anonymous: false,
  nickname: '小林',
  clientRequestId,
});
check('idempotent replay', replay.status === 200 && replay.json?.duplicate === true && replay.json?.ornament?.id === ornamentId, JSON.stringify(replay.json));

const ownerLocked = await call(owner, 'GET', `/api/trees/${shareCode}`);
check('owner sees locked ornaments', ownerLocked.status === 200 && ownerLocked.json?.viewer?.isOwner === true && ownerLocked.json?.viewer?.canOpen === false);
check('owner cannot see content while locked', !JSON.stringify(ownerLocked.json).includes(content));

const earlyOpen = await call(owner, 'POST', `/api/trees/${shareCode}/messages/${ornamentId}/open`);
check('open blocked before unlock', earlyOpen.status === 409 && earlyOpen.json?.error?.code === 'TREE_LOCKED', JSON.stringify(earlyOpen.json));

const visitorOpen = await call(visitor, 'POST', `/api/trees/${shareCode}/messages/${ornamentId}/open`);
check('visitor cannot open', visitorOpen.status === 401, JSON.stringify(visitorOpen.json));

await sleep(7500);

const sealed = await call(visitor, 'POST', `/api/trees/${shareCode}/messages`, {
  content: '晚到的祝福',
  anonymous: true,
  clientRequestId: crypto.randomUUID(),
});
check('sealed after unlock', sealed.status === 409 && sealed.json?.error?.code === 'TREE_SEALED', JSON.stringify(sealed.json));

const opened = await call(owner, 'POST', `/api/trees/${shareCode}/messages/${ornamentId}/open`);
check('owner opens after unlock', opened.status === 200 && opened.json?.message?.content === content, JSON.stringify(opened.json));
const openedAt = opened.json?.openedAt;

const reopened = await call(owner, 'POST', `/api/trees/${shareCode}/messages/${ornamentId}/open`);
check('open is idempotent', reopened.status === 200 && reopened.json?.openedAt === openedAt);

const collection = await call(owner, 'GET', `/api/trees/${shareCode}/collection`);
check('collection returns opened message', collection.status === 200 && collection.json?.messages?.length === 1 && collection.json?.messages?.[0]?.content === content);

const visitorAfter = await call(visitor, 'GET', `/api/trees/${shareCode}`);
check('visitor still cannot read content after unlock', !JSON.stringify(visitorAfter.json).includes(content));
check('visitor cannot send after unlock', visitorAfter.json?.viewer?.canSend === false);

const visitorOpenLoggedIn = await call(owner, 'GET', `/api/trees/${shareCode}/collection`);
check('collection owner only', visitorOpenLoggedIn.status === 200);

const report = await call(owner, 'POST', `/api/trees/${shareCode}/messages/${ornamentId}/report`, {
  reason: 'spam',
  detail: '测试举报',
});
check('owner reports opened message', report.status === 201 && report.json?.reportPending === true, JSON.stringify(report.json));

const reports = await call(admin, 'GET', '/api/admin/reports?status=pending');
check('admin sees pending report', reports.status === 200 && reports.json?.reports?.some((r) => r.message.id === ornamentId), JSON.stringify(reports.json));

const resolve = await call(admin, 'PATCH', `/api/admin/reports/${report.json?.reportId}`, { action: 'remove_message' });
check('admin removes reported message', resolve.status === 200 && resolve.json?.report?.status === 'actioned', JSON.stringify(resolve.json));

const ownerAfterDelete = await call(owner, 'GET', `/api/trees/${shareCode}`);
check('removed message disappears', ownerAfterDelete.status === 200 && ownerAfterDelete.json?.tree?.messageCount === 0, JSON.stringify(ownerAfterDelete.json));

const overview = await call(admin, 'GET', '/api/admin/overview');
check('admin overview', overview.status === 200 && overview.json?.users?.total >= 2 && overview.json?.reports?.pending === 0, JSON.stringify(overview.json));

console.log(failures === 0 ? '\nAll smoke checks passed.' : `\n${failures} smoke check(s) failed.`);
process.exit(failures === 0 ? 0 : 1);
