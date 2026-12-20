import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  ADMIN,
  DEFAULT_PASSWORD,
  createTestContext,
  createTreeFor,
  loginAdmin,
  loginUser,
  newAgent,
  registerUser,
  sendWish,
  shiftMessageTimes,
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

describe('accounts and sessions', () => {
  it('registers, logs in, logs out and rejects duplicates and reserved names', async () => {
    const agent = newAgent(ctx.app);
    const short = await agent.post('/api/auth/register').send({ username: 'a', password: 'Passw0rd!' });
    expect(short.status).toBe(400);
    expect(short.body.error.code).toBe('VALIDATION_ERROR');

    const weak = await agent.post('/api/auth/register').send({ username: 'alice', password: 'abcdefgh' });
    expect(weak.status).toBe(400);
    expect(weak.body.error.field).toBe('password');

    const reserved = await agent.post('/api/auth/register').send({ username: 'admin', password: 'Passw0rd!' });
    expect(reserved.status).toBe(400);

    const reg = await agent.post('/api/auth/register').send({ username: 'Alice_01', password: 'Passw0rd!' });
    expect(reg.status).toBe(201);
    expect(reg.body.user).toMatchObject({ username: 'Alice_01', role: 'user' });
    expect(reg.body.user).not.toHaveProperty('password_hash');
    expect(reg.body.tree).toBeNull();

    const me = await agent.get('/api/auth/me');
    expect(me.status).toBe(200);
    expect(me.body.user.username).toBe('Alice_01');

    const duplicate = await newAgent(ctx.app)
      .post('/api/auth/register')
      .send({ username: 'alice_01', password: 'AnotherPass1' });
    expect(duplicate.status).toBe(409);
    expect(duplicate.body.error.code).toBe('USERNAME_TAKEN');

    const logout = await agent.post('/api/auth/logout');
    expect(logout.status).toBe(200);
    expect((await agent.get('/api/auth/me')).body.user).toBeNull();

    const wrong = await agent.post('/api/auth/login').send({ username: 'alice_01', password: 'WrongPass1' });
    expect(wrong.status).toBe(401);
    expect(wrong.body.error.code).toBe('INVALID_CREDENTIALS');

    const login = await agent.post('/api/auth/login').send({ username: 'alice_01', password: 'Passw0rd!' });
    expect(login.status).toBe(200);
    expect(login.body.user.username).toBe('Alice_01');

    const meAgain = await agent.get('/api/auth/me');
    expect(meAgain.body.user.username).toBe('Alice_01');
  });

  it('turns malformed bodies, unsupported charsets and oversized payloads into clean JSON errors', async () => {
    const agent = newAgent(ctx.app);
    const badJson = await agent.post('/api/auth/login').set('Content-Type', 'application/json').send('{');
    expect(badJson.status).toBe(400);
    expect(badJson.body.error.code).toBe('VALIDATION_ERROR');

    const badCharset = await agent
      .post('/api/auth/login')
      .set('Content-Type', 'application/json; charset=iso-8859-1')
      .send('{"username":"a","password":"b"}');
    expect(badCharset.status).toBe(400);
    expect(badCharset.body.error.code).toBe('VALIDATION_ERROR');

    const tooLarge = await agent
      .post('/api/auth/login')
      .set('Content-Type', 'application/json')
      .send(JSON.stringify({ username: 'a', password: 'b', padding: 'x'.repeat(20_000) }));
    expect(tooLarge.status).toBe(413);
    expect(tooLarge.body.error.code).toBe('PAYLOAD_TOO_LARGE');
  });

  it('assigns a persistent identity code, shown only to its owner and admins', async () => {
    const codePattern = /^[2-9A-HJ-NP-Z]{4}(?:-[2-9A-HJ-NP-Z]{4}){3}$/;
    const alice = await registerUser(ctx, 'code_alice');
    const registerBody = await alice.agent.get('/api/auth/me');
    const aliceCode = registerBody.body.user.recoveryCode as string;
    expect(aliceCode).toMatch(codePattern);

    // Same code on every login and /me; its own owner sees it.
    const login = await newAgent(ctx.app).post('/api/auth/login').send({ username: 'code_alice', password: DEFAULT_PASSWORD });
    expect(login.body.user.recoveryCode).toBe(aliceCode);
    expect((await alice.agent.get('/api/auth/me')).body.user.recoveryCode).toBe(aliceCode);

    // Different users get different codes.
    const bob = await registerUser(ctx, 'code_bob');
    const bobCode = (await bob.agent.get('/api/auth/me')).body.user.recoveryCode as string;
    expect(bobCode).toMatch(codePattern);
    expect(bobCode).not.toBe(aliceCode);

    // Logged-in Bob never sees Alice's code; public tree payloads never contain codes.
    const shareCode = await createTreeFor(ctx, alice.agent, { title: '代码测试树' });
    await sendWish(ctx, bob.agent, shareCode, { content: '隐藏确认码测试', anonymous: true });
    expect(JSON.stringify((await bob.agent.get('/api/auth/me')).body)).not.toContain(aliceCode);
    const publicTree = await newAgent(ctx.app).get(`/api/trees/${shareCode}`);
    expect(JSON.stringify(publicTree.body)).not.toContain(aliceCode);
    expect(JSON.stringify(publicTree.body)).not.toContain(bobCode);

    // Admins see each user's code in the user list, and can search by it (with or without dashes).
    const admin = await loginAdmin(ctx);
    const list = await admin.get('/api/admin/users?query=code_alice');
    expect(list.body.users[0].recoveryCode).toBe(aliceCode);
    const byCodeWithDashes = await admin.get(`/api/admin/users?query=${encodeURIComponent(aliceCode)}`);
    expect(byCodeWithDashes.body.total).toBe(1);
    expect(byCodeWithDashes.body.users[0].username).toBe('code_alice');
    const byCodeWithoutDashes = await admin.get(`/api/admin/users?query=${encodeURIComponent(aliceCode.replace(/-/g, '').slice(0, 12))}`);
    expect(byCodeWithoutDashes.body.users.map((u: { username: string }) => u.username)).toContain('code_alice');

    // A normal user cannot read the admin list / other people's codes.
    expect((await bob.agent.get('/api/admin/users')).status).toBe(403);
    void DEFAULT_PASSWORD;
  });

  it('throttles failed logins per username without letting an attacker lock out the right password', async () => {
    const { agent: existing } = await registerUser(ctx, 'lockout_target');
    const attacker = newAgent(ctx.app);
    const statuses: number[] = [];
    for (let i = 0; i < 12; i += 1) {
      const res = await attacker.post('/api/auth/login').send({ username: 'lockout_target', password: `WrongPass${i}` });
      statuses.push(res.status);
    }
    // 10 failures are answered 401; further failures are throttled with 429.
    expect(statuses.slice(0, 10).every((s) => s === 401)).toBe(true);
    expect(statuses.slice(10).every((s) => s === 429)).toBe(true);

    // The correct password still succeeds while the failure counter is exhausted.
    const correct = await newAgent(ctx.app)
      .post('/api/auth/login')
      .send({ username: 'lockout_target', password: DEFAULT_PASSWORD });
    expect(correct.status).toBe(200);

    // A later failed attempt starts from a reset counter (the successful login cleared it).
    const afterReset = await attacker.post('/api/auth/login').send({ username: 'lockout_target', password: 'StillWrong1' });
    expect(afterReset.status).toBe(401);
    expect((await existing.get('/api/auth/me')).body.user.username).toBe('lockout_target');
  });

  it('changes password, keeps the current session and revokes other sessions', async () => {
    const { agent: first, username } = await registerUser(ctx, 'change_user');
    const second = await loginUser(ctx, username, DEFAULT_PASSWORD);

    const wrong = await first
      .post('/api/auth/change-password')
      .send({ currentPassword: 'Nope12345', newPassword: 'NewPassw0rd' });
    expect(wrong.status).toBe(400);
    expect(wrong.body.error.code).toBe('INVALID_CURRENT_PASSWORD');

    const weak = await first
      .post('/api/auth/change-password')
      .send({ currentPassword: DEFAULT_PASSWORD, newPassword: 'short' });
    expect(weak.status).toBe(400);
    expect(weak.body.error.field).toBe('newPassword');

    const ok = await first
      .post('/api/auth/change-password')
      .send({ currentPassword: DEFAULT_PASSWORD, newPassword: 'NewPassw0rd' });
    expect(ok.status).toBe(200);
    expect(ok.body).toEqual({ ok: true });

    expect((await first.get('/api/auth/me')).body.user.username).toBe(username);
    expect((await second.get('/api/auth/me')).body.user).toBeNull();

    const oldLogin = await newAgent(ctx.app).post('/api/auth/login').send({ username, password: DEFAULT_PASSWORD });
    expect(oldLogin.status).toBe(401);
    const newLogin = await newAgent(ctx.app).post('/api/auth/login').send({ username, password: 'NewPassw0rd' });
    expect(newLogin.status).toBe(200);
  });
});

describe('tree lifecycle', () => {
  it('creates one tree per user, edits title, and deletes with confirmation', async () => {
    const unauth = await newAgent(ctx.app)
      .post('/api/trees')
      .send({ title: '我的树', unlockAt: new Date(Date.now() + 60_000).toISOString() });
    expect(unauth.status).toBe(401);

    const { agent } = await registerUser(ctx, 'tree_owner');
    const badUnlock = await agent
      .post('/api/trees')
      .send({ title: '我的树', unlockAt: new Date(Date.now() - 60_000).toISOString() });
    expect(badUnlock.status).toBe(400);
    expect(badUnlock.body.error.field).toBe('unlockAt');

    const created = await agent
      .post('/api/trees')
      .send({ title: '  我的   圣诞树 ', unlockAt: new Date(Date.now() + 60_000).toISOString() });
    expect(created.status).toBe(201);
    expect(created.body.tree.title).toBe('我的 圣诞树');
    const { shareCode } = created.body.tree;

    const again = await agent
      .post('/api/trees')
      .send({ title: '第二棵', unlockAt: new Date(Date.now() + 60_000).toISOString() });
    expect(again.status).toBe(409);
    expect(again.body.error.code).toBe('TREE_EXISTS');

    const me = await agent.get('/api/auth/me');
    expect(me.body.tree.shareCode).toBe(shareCode);

    const view = await agent.get(`/api/trees/${shareCode}`);
    expect(view.status).toBe(200);
    expect(view.body.viewer).toMatchObject({ isOwner: true, canSend: false, canOpen: false });
    expect(view.body.tree).toMatchObject({ title: '我的 圣诞树', unlocked: false, messageCount: 0 });
    expect(view.body.tree.ownerView).toEqual({ openedCount: 0, allOpened: false });

    const edit = await agent.patch(`/api/trees/${shareCode}`).send({ title: '给妈妈的圣诞树' });
    expect(edit.status).toBe(200);
    expect(edit.body.tree.title).toBe('给妈妈的圣诞树');

    const wrongConfirm = await agent.delete(`/api/trees/${shareCode}`).send({ confirmTitle: '给妈妈' });
    expect(wrongConfirm.status).toBe(400);
    expect(wrongConfirm.body.error.field).toBe('confirmTitle');

    const deleted = await agent.delete(`/api/trees/${shareCode}`).send({ confirmTitle: '给妈妈的圣诞树' });
    expect(deleted.status).toBe(200);
    expect((await agent.get(`/api/trees/${shareCode}`)).status).toBe(404);

    const recreated = await agent
      .post('/api/trees')
      .send({ title: '新的圣诞树', unlockAt: new Date(Date.now() + 60_000).toISOString() });
    expect(recreated.status).toBe(201);
  });

  it('only lets the owner edit or delete a tree', async () => {
    const owner = await registerUser(ctx, 'owner_edit');
    const other = await registerUser(ctx, 'other_edit');
    const shareCode = await createTreeFor(ctx, owner.agent, { title: '边界测试' });

    const patch = await other.agent.patch(`/api/trees/${shareCode}`).send({ title: '被改了' });
    expect(patch.status).toBe(403);
    expect(patch.body.error.code).toBe('NOT_TREE_OWNER');
    const del = await other.agent.delete(`/api/trees/${shareCode}`).send({ confirmTitle: '边界测试' });
    expect(del.status).toBe(403);
    expect(del.body.error.code).toBe('NOT_TREE_OWNER');

    const adminView = await (await loginAdmin(ctx)).get(`/api/trees/${shareCode}`);
    expect(adminView.body.viewer.isOwner).toBe(false);
  });
});

describe('message privacy and reveal lifecycle', () => {
  it('never leaks content before unlock, then opens and re-reads idempotently', async () => {
    const owner = await registerUser(ctx, 'owner_life');
    const visitor = await registerUser(ctx, 'visitor_life');
    const other = await registerUser(ctx, 'other_life');
    const shareCode = await createTreeFor(ctx, owner.agent, { title: '秘密祝福' });

    const signed = await sendWish(ctx, visitor.agent, shareCode, {
      content: '给树主人的第一颗祝福',
      nickname: '小林',
    });
    expect(signed.status).toBe(201);
    expect(signed.body.messageCount).toBe(1);
    const signedId = signed.body.ornament.id as string;

    const anonAgent = newAgent(ctx.app);
    const anon = await sendWish(ctx, anonAgent, shareCode, {
      content: '匿名的一颗祝福',
      anonymous: true,
      nickname: '不会显示',
    });
    expect(anon.status).toBe(201);
    const anonId = anon.body.ornament.id as string;

    // Public metadata contains no message bodies, names or sender info.
    const publicLocked = await newAgent(ctx.app).get(`/api/trees/${shareCode}`);
    expect(publicLocked.status).toBe(200);
    expect(publicLocked.body.tree.ownerUsername).toBe('owner_life');
    expect(publicLocked.body.tree.ornaments).toHaveLength(2);
    expect(JSON.stringify(publicLocked.body)).not.toContain('给树主人的第一颗祝福');
    expect(JSON.stringify(publicLocked.body)).not.toContain('匿名的一颗祝福');
    expect(JSON.stringify(publicLocked.body)).not.toContain('小林');
    expect(JSON.stringify(publicLocked.body)).not.toContain('不会显示');
    expect(publicLocked.body.tree.ornaments[0]).not.toHaveProperty('opened');
    expect(publicLocked.body.tree.ornaments[0]).not.toHaveProperty('reportPending');

    const publicVisitor = await visitor.agent.get(`/api/trees/${shareCode}`);
    expect(JSON.stringify(publicVisitor.body)).not.toContain('给树主人的第一颗祝福');

    const ownerLocked = await owner.agent.get(`/api/trees/${shareCode}`);
    expect(JSON.stringify(ownerLocked.body)).not.toContain('给树主人的第一颗祝福');
    expect(ownerLocked.body.tree.ornaments[0]).toMatchObject({ opened: false, openedAt: null, reportPending: false });
    expect(ownerLocked.body.viewer).toMatchObject({ isOwner: true, canSend: false, canOpen: false });

    // Nobody can open before unlock.
    const early = await owner.agent.post(`/api/trees/${shareCode}/messages/${signedId}/open`);
    expect(early.status).toBe(409);
    expect(early.body.error.code).toBe('TREE_LOCKED');
    const earlyCollection = await owner.agent.get(`/api/trees/${shareCode}/collection`);
    expect(earlyCollection.status).toBe(409);
    const earlyReport = await owner.agent
      .post(`/api/trees/${shareCode}/messages/${signedId}/report`)
      .send({ reason: 'spam' });
    expect(earlyReport.status).toBe(409);

    const guestOpen = await newAgent(ctx.app).post(`/api/trees/${shareCode}/messages/${signedId}/open`);
    expect(guestOpen.status).toBe(401);
    const otherOpen = await other.agent.post(`/api/trees/${shareCode}/messages/${signedId}/open`);
    expect(otherOpen.status).toBe(403);
    expect(otherOpen.body.error.code).toBe('NOT_TREE_OWNER');
    const otherCollection = await other.agent.get(`/api/trees/${shareCode}/collection`);
    expect(otherCollection.status).toBe(403);

    // Server time passes.
    unlockTree(ctx, shareCode);

    const publicUnlocked = await newAgent(ctx.app).get(`/api/trees/${shareCode}`);
    expect(publicUnlocked.body.tree.unlocked).toBe(true);
    expect(publicUnlocked.body.viewer.canSend).toBe(false);
    expect(JSON.stringify(publicUnlocked.body)).not.toContain('给树主人的第一颗祝福');
    expect(publicUnlocked.body.tree.ornaments[0]).not.toHaveProperty('opened');

    const late = await sendWish(ctx, newAgent(ctx.app), shareCode, { anonymous: true });
    expect(late.status).toBe(409);
    expect(late.body.error.code).toBe('TREE_SEALED');

    const ownerUnlocked = await owner.agent.get(`/api/trees/${shareCode}`);
    expect(ownerUnlocked.body.viewer).toMatchObject({ isOwner: true, canOpen: true, canSend: false });
    expect(ownerUnlocked.body.tree.ornaments[0].opened).toBe(false);

    const opened = await owner.agent.post(`/api/trees/${shareCode}/messages/${signedId}/open`);
    expect(opened.status).toBe(200);
    expect(opened.body.message).toMatchObject({
      id: signedId,
      content: '给树主人的第一颗祝福',
      displayName: '小林',
      anonymous: false,
      reportPending: false,
    });
    expect(opened.body).toMatchObject({ openedCount: 1, messageCount: 2, allOpened: false });
    expect(JSON.stringify(opened.body)).not.toContain('visitor_life');

    const openedAgain = await owner.agent.post(`/api/trees/${shareCode}/messages/${signedId}/open`);
    expect(openedAgain.status).toBe(200);
    expect(openedAgain.body.openedAt).toBe(opened.body.openedAt);
    expect(openedAgain.body.message.content).toBe('给树主人的第一颗祝福');

    const anonOpened = await owner.agent.post(`/api/trees/${shareCode}/messages/${anonId}/open`);
    expect(anonOpened.status).toBe(200);
    expect(anonOpened.body.message).toMatchObject({
      displayName: '匿名访客',
      anonymous: true,
      content: '匿名的一颗祝福',
    });
    expect(anonOpened.body).toMatchObject({ openedCount: 2, messageCount: 2, allOpened: true });

    const collection = await owner.agent.get(`/api/trees/${shareCode}/collection`);
    expect(collection.status).toBe(200);
    expect(collection.body.messages.map((m: { id: string }) => m.id)).toEqual([signedId, anonId]);
    expect(collection.body.allOpened).toBe(true);

    const collectionOther = await other.agent.get(`/api/trees/${shareCode}/collection`);
    expect(collectionOther.status).toBe(403);
    const guestCollection = await newAgent(ctx.app).get(`/api/trees/${shareCode}/collection`);
    expect(guestCollection.status).toBe(401);

    // Admin is not the owner: cannot open/read messages through tree endpoints.
    const admin = await loginAdmin(ctx);
    const adminTree = await admin.get(`/api/trees/${shareCode}`);
    expect(adminTree.body.viewer.isOwner).toBe(false);
    expect(JSON.stringify(adminTree.body)).not.toContain('给树主人的第一颗祝福');
    const adminOpen = await admin.post(`/api/trees/${shareCode}/messages/${signedId}/open`);
    expect(adminOpen.status).toBe(403);
    const adminCollection = await admin.get(`/api/trees/${shareCode}/collection`);
    expect(adminCollection.status).toBe(403);

    // Re-read after unlock; public still sees nothing.
    const publicAfter = await newAgent(ctx.app).get(`/api/trees/${shareCode}`);
    expect(publicAfter.body.tree).toMatchObject({ unlocked: true, messageCount: 2 });
    expect(JSON.stringify(publicAfter.body)).not.toContain('给树主人的第一颗祝福');
    expect(JSON.stringify(publicAfter.body)).not.toContain('匿名的一颗祝福');
    expect(JSON.stringify(publicAfter.body)).not.toContain('小林');

    // Deletion rules: opened messages can be deleted; deleted messages disappear.
    const delOpened = await owner.agent.delete(`/api/trees/${shareCode}/messages/${signedId}`);
    expect(delOpened.status).toBe(200);
    expect(delOpened.body).toMatchObject({ ok: true, messageCount: 1, openedCount: 1, allOpened: true });
    expect((await owner.agent.post(`/api/trees/${shareCode}/messages/${signedId}/open`)).status).toBe(404);
    expect((await owner.agent.get(`/api/trees/${shareCode}/collection`)).body.messages.map((m: { id: string }) => m.id)).toEqual([
      anonId,
    ]);
    const delAgain = await owner.agent.delete(`/api/trees/${shareCode}/messages/${signedId}`);
    expect(delAgain.status).toBe(200);
    expect(delAgain.body.messageCount).toBe(1);
  });

  it('does not allow deleting or reporting an unopened message', async () => {
    const owner = await registerUser(ctx, 'owner_unopened');
    const visitor = await registerUser(ctx, 'visitor_unopened');
    const shareCode = await createTreeFor(ctx, owner.agent);
    const wish = await sendWish(ctx, visitor.agent, shareCode);
    const id = wish.body.ornament.id as string;

    const delLocked = await owner.agent.delete(`/api/trees/${shareCode}/messages/${id}`);
    expect(delLocked.status).toBe(409);
    expect(delLocked.body.error.code).toBe('MESSAGE_NOT_OPENED');

    unlockTree(ctx, shareCode);
    const delUnopened = await owner.agent.delete(`/api/trees/${shareCode}/messages/${id}`);
    expect(delUnopened.status).toBe(409);
    expect(delUnopened.body.error.code).toBe('MESSAGE_NOT_OPENED');
    const reportUnopened = await owner.agent.post(`/api/trees/${shareCode}/messages/${id}/report`).send({ reason: 'spam' });
    expect(reportUnopened.status).toBe(409);
    expect(reportUnopened.body.error.code).toBe('MESSAGE_NOT_OPENED');
  });
});

describe('message rules and limits', () => {
  it('validates content, nickname, request id and owner self-sending', async () => {
    const owner = await registerUser(ctx, 'owner_rules');
    const visitor = await newAgent(ctx.app);
    const shareCode = await createTreeFor(ctx, owner.agent);

    const empty = await sendWish(ctx, visitor, shareCode, { content: '   ' });
    expect(empty.status).toBe(400);
    expect(empty.body.error.field).toBe('content');

    // Anti-spam quality floor: emoji/symbol-only, single-character and repeated spam are rejected.
    for (const spam of ['🎄🎄', '。。！', '好', '哈哈哈', 'ababab']) {
      const lowQuality = await sendWish(ctx, visitor, shareCode, { content: spam });
      expect(lowQuality.status, `expected "${spam}" to be rejected`).toBe(400);
      expect(lowQuality.body.error.field).toBe('content');
      expect(lowQuality.body.error.message).toContain('有效字符');
    }
    const lowQualityTitle = await registerUser(ctx, 'owner_bad_title');
    const badTree = await lowQualityTitle.agent
      .post('/api/trees')
      .send({ title: '🎄🎄', unlockAt: new Date(Date.now() + 60_000).toISOString() });
    expect(badTree.status).toBe(400);
    expect(badTree.body.error.field).toBe('title');
    expect(badTree.body.error.message).toContain('有效字符');

    const tooLong = await sendWish(ctx, visitor, shareCode, { content: '祝'.repeat(201) });
    expect(tooLong.status).toBe(400);

    const link = await sendWish(ctx, visitor, shareCode, { content: '点这里 https://spam.example.com' });
    expect(link.status).toBe(400);
    expect(link.body.error.message).toContain('链接');

    const phone = await sendWish(ctx, visitor, shareCode, { content: '联系我 13800138000' });
    expect(phone.status).toBe(400);
    expect(phone.body.error.message).toContain('联系方式');

    const badWord = await sendWish(ctx, visitor, shareCode, { content: '来赌博吧' });
    expect(badWord.status).toBe(400);

    const noNickname = await visitor.post(`/api/trees/${shareCode}/messages`).send({
      content: '圣诞快乐',
      anonymous: false,
      clientRequestId: crypto.randomUUID(),
    });
    expect(noNickname.status).toBe(400);
    expect(noNickname.body.error.field).toBe('nickname');

    const badAnonymous = await visitor.post(`/api/trees/${shareCode}/messages`).send({
      content: '圣诞快乐',
      anonymous: 'no',
      clientRequestId: crypto.randomUUID(),
    });
    expect(badAnonymous.status).toBe(400);
    expect(badAnonymous.body.error.field).toBe('anonymous');

    const badRequestId = await sendWish(ctx, visitor, shareCode, { clientRequestId: 'bad id' });
    expect(badRequestId.status).toBe(400);
    expect(badRequestId.body.error.field).toBe('clientRequestId');

    const anonIgnoresNickname = await sendWish(ctx, visitor, shareCode, {
      anonymous: true,
      nickname: 'bad www.example.com',
    });
    expect(anonIgnoresNickname.status).toBe(201);

    const ownerSend = await sendWish(ctx, owner.agent, shareCode, { anonymous: true });
    expect(ownerSend.status).toBe(403);
    expect(ownerSend.body.error.code).toBe('OWNER_CANNOT_SEND');
  });

  it('is idempotent under retries and enforces cooldown and per-sender limits', async () => {
    const owner = await registerUser(ctx, 'owner_limits');
    const visitor = await newAgent(ctx.app);
    const shareCode = await createTreeFor(ctx, owner.agent);
    const requestId = crypto.randomUUID();

    const first = await sendWish(ctx, visitor, shareCode, {
      content: '第一颗祝福',
      clientRequestId: requestId,
    });
    expect(first.status).toBe(201);
    expect(first.body.duplicate).toBe(false);
    const ornamentId = first.body.ornament.id as string;

    const replay = await sendWish(ctx, visitor, shareCode, {
      content: '第一颗祝福',
      clientRequestId: requestId,
    });
    expect(replay.status).toBe(200);
    expect(replay.body.duplicate).toBe(true);
    expect(replay.body.ornament.id).toBe(ornamentId);
    expect(replay.body.messageCount).toBe(1);

    const tooFast = await sendWish(ctx, visitor, shareCode, { content: '第二颗太快了' });
    expect(tooFast.status).toBe(429);
    expect(tooFast.body.error.code).toBe('MESSAGE_RATE_LIMITED');

    for (let i = 2; i <= 5; i += 1) {
      shiftMessageTimes(ctx, shareCode, 30);
      const next = await sendWish(ctx, visitor, shareCode, { content: `第${i}颗祝福` });
      expect(next.status).toBe(201);
    }
    shiftMessageTimes(ctx, shareCode, 30);
    const sixth = await sendWish(ctx, visitor, shareCode, { content: '第六颗' });
    expect(sixth.status).toBe(429);
    expect(sixth.body.error.message).toContain('5 颗');

    const otherVisitor = await sendWish(ctx, newAgent(ctx.app), shareCode, { content: '换个人来挂' });
    expect(otherVisitor.status).toBe(201);
  });

  it('has no tree capacity: wishes beyond 48 are accepted on smaller extra layers', async () => {
    const owner = await registerUser(ctx, 'owner_many');
    const shareCode = await createTreeFor(ctx, owner.agent);
    const treeRow = ctx.db.prepare('SELECT id FROM trees WHERE share_code = ?').get(shareCode) as { id: string };
    const insert = ctx.db.prepare(
      `INSERT INTO messages (id, tree_id, slot, sender_key, sender_user_id, content, anonymous, display_name, created_at, status, client_request_id)
       VALUES (?, ?, ?, ?, NULL, ?, 1, '匿名访客', ?, 'active', ?)`,
    );
    const now = new Date().toISOString();
    for (let i = 0; i < 48; i += 1) {
      insert.run(`m_seed_${i}`, treeRow.id, i, `g:seed${i}`, `预置祝福 ${i}`, now, `seed-request-${i}`);
    }

    // The 49th wish is accepted; no TREE_FULL state exists anymore.
    const extra = await sendWish(ctx, newAgent(ctx.app), shareCode, { content: '第四十九颗祝福' });
    expect(extra.status).toBe(201);
    expect(extra.body.messageCount).toBe(49);
    expect(extra.body.ornament).toMatchObject({ x: expect.any(Number), y: expect.any(Number) });
    expect(extra.body.ornament.scale).toBeLessThanOrEqual(0.6);
    expect(extra.body.ornament.scale).toBeGreaterThanOrEqual(0.4);

    const view = await owner.agent.get(`/api/trees/${shareCode}`);
    expect(view.body.tree.messageCount).toBe(49);
    expect(view.body.tree.ornaments).toHaveLength(49);
    expect(view.body.tree).not.toHaveProperty('maxMessages');
    expect(view.body.tree.ownerUsername).toBe('owner_many');
    // First 48 keep the hand-tuned base positions; the 49th is the smaller extra layer.
    const last = view.body.tree.ornaments[48];
    expect(last.id).toBe(extra.body.ornament.id);
    expect(last.scale).toBeLessThanOrEqual(0.6);
    expect(new Set(view.body.tree.ornaments.map((o: { x: number; y: number }) => `${o.x},${o.y}`)).size).toBeGreaterThan(40);

    // Deleting an earlier wish must not move or renumber the remaining ornaments.
    const firstId = view.body.tree.ornaments[0].id as string;
    unlockTree(ctx, shareCode);
    expect((await owner.agent.post(`/api/trees/${shareCode}/messages/${firstId}/open`)).status).toBe(200);
    expect((await owner.agent.delete(`/api/trees/${shareCode}/messages/${firstId}`)).status).toBe(200);
    const afterDelete = await owner.agent.get(`/api/trees/${shareCode}`);
    expect(afterDelete.body.tree.messageCount).toBe(48);
    expect(afterDelete.body.tree.ornaments.find((o: { id: string }) => o.id === last.id)).toMatchObject({
      x: last.x,
      y: last.y,
      scale: last.scale,
    });

    // The next wish gets a fresh slot (max + 1), never reusing a deleted slot.
    const afterDeleteSend = await sendWish(ctx, newAgent(ctx.app), shareCode, { content: '第五十颗祝福' });
    expect(afterDeleteSend.status).toBe(409); // tree is now unlocked/sealed after unlockTree
    expect(afterDeleteSend.body.error.code).toBe('TREE_SEALED');
  });

  it('caps repeated content and one sender\'s daily volume across trees', async () => {
    const owner = await registerUser(ctx, 'owner_dup');
    const visitor = await registerUser(ctx, 'visitor_dup');
    const shareCode = await createTreeFor(ctx, owner.agent);

    const first = await sendWish(ctx, visitor.agent, shareCode, { content: '重复的祝福' });
    expect(first.status).toBe(201);
    shiftMessageTimes(ctx, shareCode, 30);
    const duplicate = await sendWish(ctx, visitor.agent, shareCode, { content: '重复的祝福！' });
    expect(duplicate.status).toBe(429);
    expect(duplicate.body.error.code).toBe('MESSAGE_RATE_LIMITED');
    expect(duplicate.body.error.message).toContain('刚刚已经挂过');

    shiftMessageTimes(ctx, shareCode, 30);
    const different = await sendWish(ctx, visitor.agent, shareCode, { content: '换一句新的祝福' });
    expect(different.status).toBe(201);

    // Deleting the whole tree and replanting must NOT reset the sender's 24h abuse history.
    const deletedTree = await owner.agent.delete(`/api/trees/${shareCode}`).send({ confirmTitle: '测试圣诞树' });
    expect(deletedTree.status).toBe(200);
    const newShareCode = await createTreeFor(ctx, owner.agent, { title: '重建的树' });
    const duplicateAfterReplant = await sendWish(ctx, visitor.agent, newShareCode, { content: '重复的祝福' });
    expect(duplicateAfterReplant.status).toBe(429);
    expect(duplicateAfterReplant.body.error.message).toContain('刚刚已经挂过');

    // Fill up the sender's rolling 24h quota (20) with durable abuse-log rows, then the next wish is refused.
    const insertLog = ctx.db.prepare('INSERT INTO message_abuse_log (sender_key, content_key, created_at) VALUES (?, ?, ?)');
    const now = new Date().toISOString();
    for (let i = 0; i < 18; i += 1) {
      insertLog.run(`u:${visitor.userId}`, `quota${i}`, now);
    }
    const overQuota = await sendWish(ctx, visitor.agent, newShareCode, { content: '第二十一条祝福' });
    expect(overQuota.status).toBe(429);
    expect(overQuota.body.error.code).toBe('MESSAGE_RATE_LIMITED');
    expect(overQuota.body.error.message).toContain('今天已经挂了不少');

    // Another sender on the same tree is unaffected by this sender's quota.
    const other = await sendWish(ctx, newAgent(ctx.app), newShareCode, { content: '另一位朋友的祝福' });
    expect(other.status).toBe(201);
  });

  it('caps tree churn per account (delete + replant counts)', async () => {
    const owner = await registerUser(ctx, 'owner_churn');
    const unlockAt = new Date(Date.now() + 60_000).toISOString();
    for (let i = 0; i < 5; i += 1) {
      const created = await owner.agent.post('/api/trees').send({ title: `循环种树${i}`, unlockAt });
      expect(created.status).toBe(201);
      const shareCode = created.body.tree.shareCode as string;
      const deleted = await owner.agent.delete(`/api/trees/${shareCode}`).send({ confirmTitle: `循环种树${i}` });
      expect(deleted.status).toBe(200);
    }
    const sixth = await owner.agent.post('/api/trees').send({ title: '第六棵树', unlockAt });
    expect(sixth.status).toBe(429);
    expect(sixth.body.error.code).toBe('RATE_LIMITED');
    expect(sixth.body.error.message).toContain('种过好几棵树');
  });
});

describe('anonymous identity and reporting', () => {
  it('hides anonymous senders from the owner, public API, and admin reports', async () => {
    const owner = await registerUser(ctx, 'owner_anon');
    const sender = await registerUser(ctx, 'secret_sender');
    const shareCode = await createTreeFor(ctx, owner.agent);
    const wish = await sendWish(ctx, sender.agent, shareCode, {
      content: '匿名的心意',
      anonymous: true,
      nickname: 'secret_sender',
    });
    expect(wish.status).toBe(201);
    const id = wish.body.ornament.id as string;
    unlockTree(ctx, shareCode);
    const opened = await owner.agent.post(`/api/trees/${shareCode}/messages/${id}/open`);
    expect(opened.body.message.displayName).toBe('匿名访客');

    const report = await owner.agent
      .post(`/api/trees/${shareCode}/messages/${id}/report`)
      .send({ reason: 'harassment', detail: '测试匿名举报' });
    expect(report.status).toBe(201);

    const admin = await loginAdmin(ctx);
    const reports = await admin.get('/api/admin/reports');
    expect(reports.status).toBe(200);
    const row = reports.body.reports.find((r: { message: { id: string } }) => r.message.id === id);
    expect(row).toBeTruthy();
    expect(row.message.displayName).toBe('匿名访客');
    expect(row.message.anonymous).toBe(true);
    expect(JSON.stringify(reports.body)).not.toContain('secret_sender');
    expect(JSON.stringify(opened.body)).not.toContain('secret_sender');
    expect(JSON.stringify((await owner.agent.get(`/api/trees/${shareCode}`)).body)).not.toContain('secret_sender');
    expect(JSON.stringify((await newAgent(ctx.app).get(`/api/trees/${shareCode}`)).body)).not.toContain('secret_sender');

    const users = await admin.get('/api/admin/users?query=secret_sender');
    expect(users.body.users).toHaveLength(1);
    // Admin user list has no link to messages, and no password hash.
    expect(JSON.stringify(users.body)).not.toContain('password_hash');
  });

  it('supports owner reports, dismissal, removal, and owner deletion resolving reports', async () => {
    const owner = await registerUser(ctx, 'owner_report');
    const visitor = await registerUser(ctx, 'visitor_report');
    const visitor2 = await registerUser(ctx, 'visitor_report2');
    const shareCode = await createTreeFor(ctx, owner.agent);
    const wish = await sendWish(ctx, visitor.agent, shareCode, { content: '可举报的留言', nickname: '访客' });
    const wish2 = await sendWish(ctx, visitor2.agent, shareCode, { content: '第二条留言', nickname: '访客二' });
    const id = wish.body.ornament.id as string;
    const id2 = wish2.body.ornament.id as string;
    unlockTree(ctx, shareCode);
    expect((await owner.agent.post(`/api/trees/${shareCode}/messages/${id}/open`)).status).toBe(200);
    expect((await owner.agent.post(`/api/trees/${shareCode}/messages/${id2}/open`)).status).toBe(200);

    const other = await registerUser(ctx, 'not_owner_report');
    const notOwner = await other.agent.post(`/api/trees/${shareCode}/messages/${id}/report`).send({ reason: 'spam' });
    expect(notOwner.status).toBe(403);
    expect(notOwner.body.error.code).toBe('NOT_TREE_OWNER');

    const badReason = await owner.agent.post(`/api/trees/${shareCode}/messages/${id}/report`).send({ reason: 'nonsense' });
    expect(badReason.status).toBe(400);
    expect(badReason.body.error.field).toBe('reason');

    const first = await owner.agent.post(`/api/trees/${shareCode}/messages/${id}/report`).send({ reason: 'spam' });
    expect(first.status).toBe(201);
    expect(first.body).toMatchObject({ alreadyReported: false, reportPending: true });
    const second = await owner.agent.post(`/api/trees/${shareCode}/messages/${id}/report`).send({ reason: 'other' });
    expect(second.status).toBe(200);
    expect(second.body).toMatchObject({ alreadyReported: true, reportPending: true });
    expect(second.body.reportId).toBe(first.body.reportId);

    const ownerTree = await owner.agent.get(`/api/trees/${shareCode}`);
    expect(ownerTree.body.tree.ornaments.find((o: { id: string }) => o.id === id).reportPending).toBe(true);

    const admin = await loginAdmin(ctx);
    const pending = await admin.get('/api/admin/reports?status=pending');
    expect(pending.body.pendingCount).toBe(1);
    expect(pending.body.reports[0].message.content).toBe('可举报的留言');
    expect(pending.body.reports[0].tree.ownerUsername).toBe('owner_report');

    const dismiss = await admin.patch(`/api/admin/reports/${first.body.reportId}`).send({ action: 'dismiss' });
    expect(dismiss.status).toBe(200);
    expect(dismiss.body.report.status).toBe('dismissed');
    const afterDismiss = await owner.agent.get(`/api/trees/${shareCode}`);
    expect(afterDismiss.body.tree.ornaments.find((o: { id: string }) => o.id === id).reportPending).toBe(false);

    const again = await owner.agent.post(`/api/trees/${shareCode}/messages/${id}/report`).send({ reason: 'other' });
    expect(again.status).toBe(201);
    const remove = await admin.patch(`/api/admin/reports/${again.body.reportId}`).send({ action: 'remove_message' });
    expect(remove.status).toBe(200);
    expect(remove.body.report).toMatchObject({ status: 'actioned' });
    expect(remove.body.report.message.status).toBe('deleted');
    const afterRemove = await owner.agent.get(`/api/trees/${shareCode}`);
    expect(afterRemove.body.tree.messageCount).toBe(1);
    expect(afterRemove.body.tree.ornaments).toHaveLength(1);
    expect(afterRemove.body.tree.ornaments[0].id).toBe(id2);

    // A pending report is resolved when the owner deletes the message.
    const report2 = await owner.agent.post(`/api/trees/${shareCode}/messages/${id2}/report`).send({ reason: 'spam' });
    expect(report2.status).toBe(201);
    const del = await owner.agent.delete(`/api/trees/${shareCode}/messages/${id2}`);
    expect(del.status).toBe(200);
    expect(del.body.messageCount).toBe(0);
    const resolvedList = await admin.get('/api/admin/reports?status=resolved');
    const resolvedRow = resolvedList.body.reports.find((r: { id: string }) => r.id === report2.body.reportId);
    expect(resolvedRow.status).toBe('dismissed');
    const afterDelete = await admin.get('/api/admin/reports?status=pending');
    expect(afterDelete.body.pendingCount).toBe(0);
    expect((await admin.get('/api/admin/overview')).body.reports.pending).toBe(0);
    expect(report2.body.reportPending).toBe(true);
    expect((await owner.agent.get(`/api/trees/${shareCode}/collection`)).body.messages).toEqual([]);
    void ADMIN;
  });
});
