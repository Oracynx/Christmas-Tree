import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ensureAdmin } from '../auth.js';
import { getConfig } from '../config.js';
import { closeDatabase, openDatabase } from '../db.js';
import {
  DEFAULT_PASSWORD,
  createTestContext,
  createTreeFor,
  loginAdmin,
  loginUser,
  newAgent,
  registerUser,
  sendWish,
  unlockTree,
  type TestContext,
} from './helpers.js';

let ctx: TestContext;

beforeEach(async () => {
  ctx = await createTestContext();
});

afterEach(() => {
  ctx.cleanup();
});

describe('admin guards', () => {
  it('requires an authenticated admin account', async () => {
    const unauth = await newAgent(ctx.app).get('/api/admin/overview');
    expect(unauth.status).toBe(401);
    expect(unauth.body.error.code).toBe('AUTH_REQUIRED');

    const { agent: userAgent } = await registerUser(ctx, 'normal_user');
    for (const [method, path] of [
      ['get', '/api/admin/overview'],
      ['get', '/api/admin/reports'],
      ['get', '/api/admin/users'],
      ['get', '/api/admin/trees'],
      ['patch', '/api/admin/users/someone'],
      ['post', '/api/admin/users/someone/reset-password'],
      ['delete', '/api/admin/users/someone'],
      ['patch', '/api/admin/trees/somecode'],
      ['delete', '/api/admin/trees/somecode'],
    ] as const) {
      const res = await (userAgent as any)[method](path).send({});
      expect(res.status, `${method} ${path}`).toBe(403);
      expect(res.body.error.code).toBe('FORBIDDEN');
    }

    const admin = await loginAdmin(ctx);
    const overview = await admin.get('/api/admin/overview');
    expect(overview.status).toBe(200);
    expect(overview.body).toMatchObject({
      users: { total: 2, active: 2, disabled: 0, admins: 1 },
      trees: { total: 0, active: 0, blocked: 0 },
      messages: { total: 0, active: 0, opened: 0 },
      reports: { pending: 0 },
    });
  });
});

describe('admin user management', () => {
  it('searches, filters and paginates users safely', async () => {
    await registerUser(ctx, 'Alice_One');
    await registerUser(ctx, 'bob_two');
    await registerUser(ctx, 'carol_three');
    const admin = await loginAdmin(ctx);

    const all = await admin.get('/api/admin/users');
    expect(all.status).toBe(200);
    expect(all.body.total).toBe(4);
    expect(all.body.users.map((u: { username: string }) => u.username)).toContain('Alice_One');
    expect(JSON.stringify(all.body)).not.toContain('password_hash');

    const searched = await admin.get('/api/admin/users?query=alice');
    expect(searched.body.total).toBe(1);
    expect(searched.body.users[0].username).toBe('Alice_One');

    const wildcard = await admin.get('/api/admin/users?query=%25');
    expect(wildcard.body.total).toBe(0);

    const admins = await admin.get('/api/admin/users?role=admin');
    expect(admins.body.users).toHaveLength(1);
    expect(admins.body.users[0].role).toBe('admin');

    const page = await admin.get('/api/admin/users?limit=2&offset=0');
    expect(page.body.users).toHaveLength(2);
    expect(page.body.total).toBe(4);
    const page2 = await admin.get('/api/admin/users?limit=2&offset=2');
    expect(page2.body.users).toHaveLength(2);
    expect(page2.body.users[0].id).not.toBe(page.body.users[0].id);

    const badFilter = await admin.get('/api/admin/users?role=superadmin');
    expect(badFilter.status).toBe(400);
  });

  it('disables and enables accounts, revoking sessions immediately', async () => {
    const alice = await registerUser(ctx, 'alice_disable');
    const admin = await loginAdmin(ctx);
    const before = await admin.get('/api/admin/users?query=alice_disable');
    const userId = before.body.users[0].id as string;

    const disabled = await admin.patch(`/api/admin/users/${userId}`).send({ status: 'disabled' });
    expect(disabled.status).toBe(200);
    expect(disabled.body.user.status).toBe('disabled');
    expect((await alice.agent.get('/api/auth/me')).body.user).toBeNull();
    const login = await newAgent(ctx.app).post('/api/auth/login').send({ username: 'alice_disable', password: DEFAULT_PASSWORD });
    expect(login.status).toBe(403);
    expect(login.body.error.code).toBe('ACCOUNT_DISABLED');

    const filtered = await admin.get('/api/admin/users?status=disabled');
    expect(filtered.body.users.map((u: { username: string }) => u.username)).toEqual(['alice_disable']);

    // A disabled user's tree is not hidden automatically; moderation of the tree is separate.
    expect((await alice.agent.post('/api/trees').send({ title: 'x', unlockAt: new Date(Date.now() + 60_000).toISOString() })).status).toBe(401);

    const enabled = await admin.patch(`/api/admin/users/${userId}`).send({ status: 'active' });
    expect(enabled.status).toBe(200);
    expect(enabled.body.user.status).toBe('active');
    const relogin = await newAgent(ctx.app).post('/api/auth/login').send({ username: 'alice_disable', password: DEFAULT_PASSWORD });
    expect(relogin.status).toBe(200);
  });

  it('resets passwords, manages roles, and protects self / last admin', async () => {
    const bob = await registerUser(ctx, 'bob_roles');
    const admin = await loginAdmin(ctx);
    const bobList = await admin.get('/api/admin/users?query=bob_roles');
    const bobId = bobList.body.users[0].id as string;
    const adminList = await admin.get('/api/admin/users?query=admin');
    const adminId = adminList.body.users.find((u: { role: string }) => u.role === 'admin').id as string;

    // Password reset
    const weak = await admin.post(`/api/admin/users/${bobId}/reset-password`).send({ newPassword: 'short' });
    expect(weak.status).toBe(400);
    expect(weak.body.error.field).toBe('newPassword');
    const reset = await admin.post(`/api/admin/users/${bobId}/reset-password`).send({ newPassword: 'BrandNewPass9' });
    expect(reset.status).toBe(200);
    expect((await bob.agent.get('/api/auth/me')).body.user).toBeNull();
    expect((await newAgent(ctx.app).post('/api/auth/login').send({ username: 'bob_roles', password: DEFAULT_PASSWORD })).status).toBe(401);
    const bobLogin = await newAgent(ctx.app).post('/api/auth/login').send({ username: 'bob_roles', password: 'BrandNewPass9' });
    expect(bobLogin.status).toBe(200);

    // Promote to admin; old session is revoked and a new login can access admin.
    const promote = await admin.patch(`/api/admin/users/${bobId}`).send({ role: 'admin' });
    expect(promote.status).toBe(200);
    expect(promote.body.user.role).toBe('admin');
    const bobAfterPromote = await newAgent(ctx.app).post('/api/auth/login').send({ username: 'bob_roles', password: 'BrandNewPass9' });
    expect(bobAfterPromote.status).toBe(200);
    const bobAdminAgent = await loginUser(ctx, 'bob_roles', 'BrandNewPass9');
    expect((await bobAdminAgent.get('/api/admin/overview')).status).toBe(200);

    // Demote bob; his admin session is revoked and a new login is a normal user.
    const demote = await admin.patch(`/api/admin/users/${bobId}`).send({ role: 'user' });
    expect(demote.status).toBe(200);
    expect(demote.body.user.role).toBe('user');
    expect((await bobAdminAgent.get('/api/admin/overview')).status).toBe(401);
    const bobUserAgent = await loginUser(ctx, 'bob_roles', 'BrandNewPass9');
    expect((await bobUserAgent.get('/api/admin/overview')).status).toBe(403);

    // Self-protection
    expect((await admin.patch(`/api/admin/users/${adminId}`).send({ status: 'disabled' })).body.error.code).toBe('CANNOT_MODIFY_SELF');
    expect((await admin.patch(`/api/admin/users/${adminId}`).send({ role: 'user' })).body.error.code).toBe('CANNOT_MODIFY_SELF');
    expect((await admin.delete(`/api/admin/users/${adminId}`)).status).toBe(400);
    expect((await admin.post(`/api/admin/users/${adminId}/reset-password`).send({ newPassword: 'OtherPass9' })).body.error.code).toBe('CANNOT_RESET_SELF');

    const missing = await admin.patch('/api/admin/users/u_missing').send({ status: 'disabled' });
    expect(missing.status).toBe(404);
    expect(missing.body.error.code).toBe('USER_NOT_FOUND');
    const noFields = await admin.patch(`/api/admin/users/${bobId}`).send({});
    expect(noFields.status).toBe(400);
    const badStatus = await admin.patch(`/api/admin/users/${bobId}`).send({ status: 'deleted' });
    expect(badStatus.status).toBe(400);
  });

  it('deletes users, cascading their own tree but preserving wishes on other trees', async () => {
    const alice = await registerUser(ctx, 'alice_delete');
    const bob = await registerUser(ctx, 'bob_delete');
    const aliceTree = await createTreeFor(ctx, alice.agent, { title: 'Alice 的树' });
    const bobTree = await createTreeFor(ctx, bob.agent, { title: 'Bob 的树' });
    await sendWish(ctx, alice.agent, bobTree, { content: 'Alice 留在 Bob 树上的祝福', nickname: 'Alice 昵称' });
    await sendWish(ctx, bob.agent, aliceTree, { content: 'Bob 留在 Alice 树上的祝福', nickname: 'Bob 昵称' });
    unlockTree(ctx, bobTree);

    const admin = await loginAdmin(ctx);
    const aliceRow = (await admin.get('/api/admin/users?query=alice_delete')).body.users[0];
    expect(aliceRow.tree.shareCode).toBe(aliceTree);

    const deleted = await admin.delete(`/api/admin/users/${aliceRow.id}`);
    expect(deleted.status).toBe(200);
    expect(deleted.body).toEqual({ ok: true });
    expect((await admin.get('/api/admin/users?query=alice_delete')).body.total).toBe(0);
    expect((await newAgent(ctx.app).get(`/api/trees/${aliceTree}`)).status).toBe(404);

    // Bob's tree and Alice's wish on it survive; the sender reference is severed.
    const bobView = await bob.agent.get(`/api/trees/${bobTree}`);
    expect(bobView.status).toBe(200);
    expect(bobView.body.tree.messageCount).toBe(1);
    const wishId = bobView.body.tree.ornaments[0].id as string;
    const opened = await bob.agent.post(`/api/trees/${bobTree}/messages/${wishId}/open`);
    expect(opened.status).toBe(200);
    expect(opened.body.message).toMatchObject({ content: 'Alice 留在 Bob 树上的祝福', displayName: 'Alice 昵称' });
    expect(JSON.stringify(opened.body)).not.toContain('alice_delete');

    const row = ctx.db
      .prepare('SELECT sender_key, sender_user_id FROM messages WHERE content = ?')
      .get('Alice 留在 Bob 树上的祝福') as { sender_key: string; sender_user_id: string | null };
    expect(row.sender_user_id).toBeNull();
    expect(row.sender_key.startsWith('deleted:')).toBe(true);

    // Account-scoped anti-abuse history is cleaned up when the account is deleted.
    const creationLeft = ctx.db
      .prepare('SELECT COUNT(*) AS count FROM tree_creation_log WHERE user_id = ?')
      .get(alice.userId) as { count: number };
    const abuseLeft = ctx.db
      .prepare('SELECT COUNT(*) AS count FROM message_abuse_log WHERE sender_key = ?')
      .get(`u:${alice.userId}`) as { count: number };
    expect(creationLeft.count).toBe(0);
    expect(abuseLeft.count).toBe(0);

    // Deleting a normal user frees their username for reuse.
    const reRegister = await newAgent(ctx.app).post('/api/auth/register').send({ username: 'alice_delete', password: DEFAULT_PASSWORD });
    expect(reRegister.status).toBe(201);
  });
});

describe('admin tree management and reports', () => {
  it('lists, blocks, unblocks and deletes trees; reports cascade', async () => {
    const alice = await registerUser(ctx, 'alice_trees');
    const bob = await registerUser(ctx, 'bob_trees');
    const aliceTree = await createTreeFor(ctx, alice.agent, { title: '需要审查的树' });
    const bobTree = await createTreeFor(ctx, bob.agent, { title: '无辜的树' });
    const wish = await sendWish(ctx, bob.agent, aliceTree, { content: '待举报内容', nickname: 'Bob' });
    unlockTree(ctx, aliceTree);
    await alice.agent.post(`/api/trees/${aliceTree}/messages/${wish.body.ornament.id}/open`);
    const report = await alice.agent
      .post(`/api/trees/${aliceTree}/messages/${wish.body.ornament.id}/report`)
      .send({ reason: 'spam', detail: '广告' });
    expect(report.status).toBe(201);

    const admin = await loginAdmin(ctx);
    const list = await admin.get('/api/admin/trees?query=审查');
    expect(list.status).toBe(200);
    expect(list.body.total).toBe(1);
    const row = list.body.trees[0];
    expect(row).toMatchObject({
      shareCode: aliceTree,
      title: '需要审查的树',
      status: 'active',
      unlocked: true,
      owner: { username: 'alice_trees' },
      messageCount: 1,
      openedCount: 1,
      pendingReports: 1,
    });

    const byOwner = await admin.get('/api/admin/trees?query=alice_trees');
    expect(byOwner.body.trees.map((t: { shareCode: string }) => t.shareCode)).toEqual([aliceTree]);
    const byCode = await admin.get(`/api/admin/trees?query=${aliceTree}`);
    expect(byCode.body.total).toBe(1);
    const all = await admin.get('/api/admin/trees');
    expect(all.body.total).toBe(2);
    void bobTree;

    // Block: owner and visitors both lose access, reports stay pending.
    const blocked = await admin.patch(`/api/admin/trees/${aliceTree}`).send({ status: 'blocked' });
    expect(blocked.status).toBe(200);
    expect(blocked.body.tree).toMatchObject({ status: 'blocked', pendingReports: 1 });
    expect((await newAgent(ctx.app).get(`/api/trees/${aliceTree}`)).status).toBe(403);
    expect((await alice.agent.get(`/api/trees/${aliceTree}`)).status).toBe(403);
    expect((await sendWish(ctx, newAgent(ctx.app), aliceTree, { anonymous: true })).status).toBe(403);
    expect((await admin.get('/api/admin/overview')).body.reports.pending).toBe(1);
    const ownerMe = await alice.agent.get('/api/auth/me');
    expect(ownerMe.body.tree).toMatchObject({ shareCode: aliceTree, status: 'blocked' });

    const filtered = await admin.get('/api/admin/trees?status=blocked');
    expect(filtered.body.trees.map((t: { shareCode: string }) => t.shareCode)).toEqual([aliceTree]);

    // Unblock restores access.
    const restored = await admin.patch(`/api/admin/trees/${aliceTree}`).send({ status: 'active' });
    expect(restored.status).toBe(200);
    expect((await newAgent(ctx.app).get(`/api/trees/${aliceTree}`)).status).toBe(200);

    const invalid = await admin.patch(`/api/admin/trees/${aliceTree}`).send({ status: 'hidden' });
    expect(invalid.status).toBe(400);
    const missing = await admin.patch('/api/admin/trees/nosuchcode').send({ status: 'blocked' });
    expect(missing.status).toBe(404);

    // Deleting the tree removes its reports and frees the owner to create a new tree.
    const deleted = await admin.delete(`/api/admin/trees/${aliceTree}`);
    expect(deleted.status).toBe(200);
    expect(deleted.body).toEqual({ ok: true });
    expect((await newAgent(ctx.app).get(`/api/trees/${aliceTree}`)).status).toBe(404);
    const reportsAfter = await admin.get('/api/admin/reports?status=all');
    expect(reportsAfter.body.reports).toHaveLength(0);
    expect((await admin.get('/api/admin/overview')).body.reports.pending).toBe(0);
    const aliceMe = await alice.agent.get('/api/auth/me');
    expect(aliceMe.body.tree).toBeNull();
    const recreate = await alice.agent
      .post('/api/trees')
      .send({ title: '重新开始', unlockAt: new Date(Date.now() + 60_000).toISOString() });
    expect(recreate.status).toBe(201);
  });

  it('filters, paginates and validates report handling', async () => {
    const alice = await registerUser(ctx, 'owner_reports');
    const bob = await registerUser(ctx, 'sender_reports');
    const shareCode = await createTreeFor(ctx, alice.agent);
    const wishes = [];
    for (let i = 0; i < 3; i += 1) {
      const visitor = await registerUser(ctx, `rep_visitor_${i}`);
      wishes.push(await sendWish(ctx, visitor.agent, shareCode, { content: `被举报留言 ${i}` }));
      // Avoid sender cooldown across different senders is unnecessary; each sender is unique.
      void bob;
    }
    unlockTree(ctx, shareCode);
    const reportIds: string[] = [];
    for (const wish of wishes) {
      const id = wish.body.ornament.id as string;
      await alice.agent.post(`/api/trees/${shareCode}/messages/${id}/open`);
      const rep = await alice.agent.post(`/api/trees/${shareCode}/messages/${id}/report`).send({ reason: 'spam' });
      reportIds.push(rep.body.reportId);
    }

    const admin = await loginAdmin(ctx);
    const pending = await admin.get('/api/admin/reports?status=pending&limit=2&offset=0');
    expect(pending.body.pendingCount).toBe(3);
    expect(pending.body.total).toBe(3);
    expect(pending.body.reports).toHaveLength(2);

    const adminList = (await admin.get('/api/admin/reports?status=pending')).body.reports;
    expect(adminList.map((r: { id: string }) => r.id).sort()).toEqual([...reportIds].sort());

    const badFilter = await admin.get('/api/admin/reports?status=nope');
    expect(badFilter.status).toBe(400);
    const badAction = await admin.patch(`/api/admin/reports/${reportIds[0]}`).send({ action: 'ban' });
    expect(badAction.status).toBe(400);
    expect(badAction.body.error.field).toBe('action');

    const dismissed = await admin.patch(`/api/admin/reports/${reportIds[0]}`).send({ action: 'dismiss' });
    expect(dismissed.status).toBe(200);
    const secondAttempt = await admin.patch(`/api/admin/reports/${reportIds[0]}`).send({ action: 'remove_message' });
    expect(secondAttempt.status).toBe(409);
    expect(secondAttempt.body.error.code).toBe('REPORT_NOT_PENDING');

    const resolved = await admin.get('/api/admin/reports?status=resolved');
    expect(resolved.body.total).toBe(1);
    expect(resolved.body.pendingCount).toBe(2);
    expect(resolved.body.reports[0].status).toBe('dismissed');
    expect(resolved.body.reports[0].resolvedAt).toBeTruthy();

    const all = await admin.get('/api/admin/reports?status=all');
    expect(all.body.total).toBe(3);
    expect(all.body.reports[0].status).toBe('pending'); // pending first

    const missing = await admin.patch('/api/admin/reports/r_missing').send({ action: 'dismiss' });
    expect(missing.status).toBe(404);
    expect(missing.body.error.code).toBe('REPORT_NOT_FOUND');
  });
});

describe('production safeguards', () => {
  it('rejects cross-origin writes and sends CSP/security headers in production', async () => {
    const prod = await createTestContext({
      NODE_ENV: 'production',
      COOKIE_SECURE: 'false',
      PUBLIC_BASE_URL: 'https://tree.example.com',
    });
    try {
      const admin = await loginAdmin(prod);
      const health = await admin.get('/api/health');
      expect(health.status).toBe(200);
      expect(health.headers['content-security-policy']).toContain("default-src 'self'");
      // Clarity domains are only allowed when CLARITY_PROJECT_ID is configured.
      expect(health.headers['content-security-policy']).not.toContain('clarity.ms');
      expect(health.headers['content-security-policy']).not.toContain('c.bing.com');
      expect(health.headers['x-content-type-options']).toBe('nosniff');
      expect(health.headers['x-frame-options']).toBe('DENY');

      const evil = await admin
        .post('/api/trees')
        .set('Origin', 'https://evil.example')
        .send({ title: '坏来源', unlockAt: new Date(Date.now() + 60_000).toISOString() });
      expect(evil.status).toBe(403);
      expect(evil.body.error.code).toBe('ORIGIN_MISMATCH');

      const good = await admin
        .post('/api/trees')
        .set('Host', 'tree.example.com')
        .set('Origin', 'https://tree.example.com')
        .send({ title: '合法来源', unlockAt: new Date(Date.now() + 60_000).toISOString() });
      expect(good.status).toBe(201);

      const sameHost = await admin
        .post('/api/trees')
        .set('Host', '127.0.0.1:8787')
        .set('Origin', 'http://127.0.0.1:8787')
        .send({ title: '另一个合法来源', unlockAt: new Date(Date.now() + 60_000).toISOString() });
      expect(sameHost.status).toBe(409); // already has a tree, and origin matched request Host
    } finally {
      prod.cleanup();
    }
  });

  it('allows Microsoft Clarity domains in CSP only when CLARITY_PROJECT_ID is configured', async () => {
    const prod = await createTestContext({
      NODE_ENV: 'production',
      COOKIE_SECURE: 'false',
      CLARITY_PROJECT_ID: 'abc1234567',
    });
    try {
      const health = await newAgent(prod.app).get('/api/health');
      const csp = health.headers['content-security-policy'] as string;
      expect(csp).toContain("script-src 'self' https://www.clarity.ms https://*.clarity.ms");
      expect(csp).toContain("connect-src 'self' https://*.clarity.ms https://c.bing.com");
      expect(csp).toContain("img-src 'self' data: blob: https://*.clarity.ms https://c.bing.com");
      expect(csp).toContain('frame-src https://*.clarity.ms');
    } finally {
      prod.cleanup();
    }

    // A malformed id is ignored (no Clarity domains, no meta).
    const invalid = await createTestContext({
      NODE_ENV: 'production',
      COOKIE_SECURE: 'false',
      CLARITY_PROJECT_ID: 'not a valid id!',
    });
    try {
      const health = await newAgent(invalid.app).get('/api/health');
      expect(health.headers['content-security-policy']).not.toContain('clarity.ms');
      expect(invalid.config.clarityProjectId).toBeNull();
    } finally {
      invalid.cleanup();
    }
  });

  it('refuses to start production without an admin bootstrap credential or existing admin', async () => {
    const env: NodeJS.ProcessEnv = {
      NODE_ENV: 'production',
      PORT: '8787',
      DATA_DIR: ctx.dir,
      ADMIN_USERNAME: 'admin',
      ADMIN_PASSWORD: '',
    };
    const config = getConfig(env);
    let db = openDatabase(config.dbPath);
    try {
      // The context DB already has an admin, so production starts fine without ADMIN_PASSWORD.
      await expect(ensureAdmin(db, config, new Date())).resolves.toMatchObject({ username: 'admin', generatedPassword: null });
    } finally {
      closeDatabase(db);
    }

    const freshDir = `${ctx.dir}-fresh`;
    const freshConfig = getConfig({ ...env, DATA_DIR: freshDir });
    db = openDatabase(freshConfig.dbPath);
    try {
      await expect(ensureAdmin(db, freshConfig, new Date())).rejects.toThrow(/ADMIN_PASSWORD|管理员/);
    } finally {
      closeDatabase(db);
      // Lazy cleanup of the fresh temp dir.
      const { rmSync } = await import('node:fs');
      rmSync(freshDir, { recursive: true, force: true });
    }
  });
});
