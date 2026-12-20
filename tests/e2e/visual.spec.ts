import fs from 'node:fs';
import path from 'node:path';
import { expect, request as playwrightRequest, test } from '@playwright/test';
import { ADMIN, TEST_PASSWORD, createTreeViaApi, registerViaApi, sendWishViaApi, waitForTreeUnlocked } from './helpers';

const SCREENSHOTS = path.resolve('docs/screenshots');
fs.mkdirSync(SCREENSHOTS, { recursive: true });

async function capture(page: import('@playwright/test').Page, name: string, options: { fullPage?: boolean } = {}) {
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(350);
  await page.screenshot({
    path: path.join(SCREENSHOTS, `${name}.png`),
    fullPage: options.fullPage ?? false,
    animations: 'disabled',
  });
}

const MOBILE = {
  viewport: { width: 390, height: 844 },
  deviceScaleFactor: 2,
  isMobile: true,
  hasTouch: true,
  locale: 'zh-CN',
  timezoneId: 'Asia/Shanghai',
};

test('curated product screenshots (desktop + mobile)', async ({ browser, baseURL }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'curated screenshots are captured once (desktop run)');
  test.setTimeout(180_000);

  const treeTitle = '给妈妈的圣诞树';
  const wishes = [
    { content: '愿妈妈岁岁平安，所愿皆成真。', nickname: '小林', anonymous: false },
    { content: '谢谢你一直以来的照顾。新的一年，也要一起去看雪。', nickname: '阿澈', anonymous: false },
    { content: '希望这棵树能替你挡住所有不开心。', nickname: '', anonymous: true },
    { content: '圣诞快乐！愿新的一年，所念皆如愿。', nickname: '小满', anonymous: false },
    { content: '阿姨，谢谢您总给我留一盏灯。', nickname: '周周', anonymous: false },
    { content: '把这一年的好运，都挂在这颗星星旁边。', nickname: '', anonymous: true },
  ];

  // ---- Auth page & create page screenshots (a fresh account, no tree created) ----
  const authCtx = await browser.newContext({ ...MOBILE, viewport: { width: 1440, height: 1000 }, deviceScaleFactor: 1, isMobile: false, hasTouch: false, baseURL });
  const authPage = await authCtx.newPage();
  await authPage.goto('/login?mode=register');
  await expect(authPage.getByTestId('auth-page')).toBeVisible();
  await capture(authPage, 'auth-register-desktop');
  await authPage.getByTestId('auth-username').fill('青禾');
  await authPage.getByTestId('auth-password').fill(TEST_PASSWORD);
  await authPage.getByTestId('auth-confirm').fill(TEST_PASSWORD);
  await authPage.getByTestId('auth-submit').click();
  await expect(authPage.getByTestId('recovery-code-modal')).toBeVisible();
  await capture(authPage, 'recovery-code-desktop');
  await authPage.getByTestId('recovery-code-continue').click();
  await expect(authPage).toHaveURL(/\/create$/);
  await expect(authPage.getByTestId('create-page')).toBeVisible();
  await capture(authPage, 'create-desktop');
  await authCtx.close();

  // ---- Seed: owner 林晚 + tree A, and extra users/trees for the admin lists ----
  const ownerApi = await playwrightRequest.newContext({ baseURL });
  expect((await registerViaApi(ownerApi, '林晚')).status()).toBe(201);
  const { shareCode } = await createTreeViaApi(ownerApi, treeTitle, 18_000);

  const aliceApi = await playwrightRequest.newContext({ baseURL });
  expect((await registerViaApi(aliceApi, '阿澈')).status()).toBe(201);
  const { shareCode: aliceTree } = await createTreeViaApi(aliceApi, '阿澈的平安夜', 60 * 60 * 1000);
  const carolApi = await playwrightRequest.newContext({ baseURL });
  expect((await registerViaApi(carolApi, '小满')).status()).toBe(201);
  const { shareCode: carolTree } = await createTreeViaApi(carolApi, '小满的圣诞树', 60 * 60 * 1000);
  const daveApi = await playwrightRequest.newContext({ baseURL });
  expect((await registerViaApi(daveApi, '周周')).status()).toBe(201);

  const guestContexts = [];
  const wishIds: string[] = [];
  for (const wish of wishes) {
    const guest = await playwrightRequest.newContext({ baseURL });
    guestContexts.push(guest);
    const res = await sendWishViaApi(guest, shareCode, {
      content: wish.content,
      anonymous: wish.anonymous,
      ...(wish.nickname ? { nickname: wish.nickname } : {}),
    });
    expect(res.status()).toBe(201);
    wishIds.push(((await res.json()) as { ornament: { id: string } }).ornament.id);
  }
  // A couple of wishes on the extra trees so the admin lists look lived-in.
  const extraGuest1 = await playwrightRequest.newContext({ baseURL });
  const extraGuest2 = await playwrightRequest.newContext({ baseURL });
  guestContexts.push(extraGuest1, extraGuest2);
  await sendWishViaApi(extraGuest1, aliceTree, { content: '平安夜快乐，记得吃苹果。', anonymous: true });
  await sendWishViaApi(extraGuest2, carolTree, { content: '小满，圣诞快乐！', anonymous: false, nickname: '阿澈' });

  // ---- Landing desktop + mobile ----
  const landingDesktop = await browser.newContext({ baseURL, viewport: { width: 1440, height: 1000 }, locale: 'zh-CN', timezoneId: 'Asia/Shanghai' });
  const landingPage = await landingDesktop.newPage();
  await landingPage.goto('/');
  await expect(landingPage.getByTestId('landing')).toBeVisible();
  await capture(landingPage, 'landing-desktop');

  const mobileCtx = await browser.newContext({ ...MOBILE, baseURL });
  const mobilePage = await mobileCtx.newPage();
  await mobilePage.goto('/');
  await expect(mobilePage.getByTestId('landing')).toBeVisible();
  await capture(mobilePage, 'landing-mobile');

  // ---- Owner locked view ----
  const ownerCtx = await browser.newContext({ baseURL, viewport: { width: 1440, height: 1000 }, locale: 'zh-CN', timezoneId: 'Asia/Shanghai' });
  await ownerCtx.request.post('/api/auth/login', { data: { username: '林晚', password: TEST_PASSWORD } });
  const ownerPage = await ownerCtx.newPage();
  await ownerPage.goto(`/t/${shareCode}`);
  await expect(ownerPage.getByTestId('tree-owner-hint')).toBeVisible();
  await expect(ownerPage.getByTestId('tree-owner-name')).toContainText('林晚');
  await expect(ownerPage.getByTestId('ornament')).toHaveCount(6);
  await capture(ownerPage, 'owner-locked-desktop');

  // ---- Visitor locked (mobile) ----
  const visitorCtx = await browser.newContext({ ...MOBILE, baseURL });
  const visitorPage = await visitorCtx.newPage();
  await visitorPage.goto(`/t/${shareCode}`);
  await expect(visitorPage.getByTestId('tree-message-cta')).toBeEnabled();
  await expect(visitorPage.getByTestId('ornament')).toHaveCount(6);
  await capture(visitorPage, 'visitor-locked-mobile');

  // ---- Wait for automatic unlock, then capture the owner's unlocked view ----
  await expect(ownerPage.getByTestId('tree-countdown')).toHaveAttribute('data-state', 'unlocked', { timeout: 40_000 });
  await waitForTreeUnlocked(ownerApi, shareCode);
  await capture(ownerPage, 'owner-unlocked-desktop');

  // Open every wish and report two of them (feeds the admin reports screenshot).
  for (const id of wishIds) {
    const opened = await ownerPage.request.post(`/api/trees/${shareCode}/messages/${id}/open`);
    expect(opened.status()).toBe(200);
  }
  for (const [index, wishId] of wishIds.slice(0, 2).entries()) {
    const reported = await ownerPage.request.post(`/api/trees/${shareCode}/messages/${wishId}/report`, {
      data: {
        reason: index === 0 ? 'harassment' : 'spam',
        detail: index === 0 ? '言辞让我不太舒服，请管理员看一下。' : '疑似广告引流，请核实。',
      },
    });
    expect(reported.status()).toBe(201);
  }

  // Reload: all wishes opened, two reported.
  await ownerPage.reload();
  await expect(ownerPage.getByTestId('tree-celebration')).toBeVisible();
  await capture(ownerPage, 'owner-all-opened-desktop');
  // Mobile owner view: fresh mobile context, logged in as owner.
  const ownerMobileCtx = await browser.newContext({ ...MOBILE, baseURL });
  await ownerMobileCtx.request.post('/api/auth/login', { data: { username: '林晚', password: TEST_PASSWORD } });
  const ownerMobile = await ownerMobileCtx.newPage();
  await ownerMobile.goto(`/t/${shareCode}`);
  await expect(ownerMobile.getByTestId('tree-celebration')).toBeVisible();
  await capture(ownerMobile, 'owner-all-opened-mobile');

  // Collection + reveal letter (desktop).
  await ownerPage.getByTestId('tree-collection-cta').click();
  await expect(ownerPage.getByTestId('collection-item')).toHaveCount(6);
  await capture(ownerPage, 'collection-desktop');
  const letterItem = ownerPage.getByTestId('collection-item').filter({ hasText: '愿妈妈岁岁平安' });
  await letterItem.click();
  await expect(ownerPage.getByTestId('reveal-content')).toContainText('愿妈妈岁岁平安');
  await capture(ownerPage, 'reveal-desktop');
  await ownerPage.getByTestId('reveal-close').click();
  await expect(ownerPage.getByTestId('reveal-modal')).toBeHidden();
  if (await ownerPage.getByTestId('collection-modal').isVisible().catch(() => false)) {
    await ownerPage.getByTestId('collection-close').click();
    await expect(ownerPage.getByTestId('collection-modal')).toBeHidden();
  }

  // Export sheet: all six wishes opened, each can be removed before exporting.
  await ownerPage.getByTestId('tree-export-cta').click();
  await expect(ownerPage.getByTestId('export-modal')).toBeVisible();
  await expect(ownerPage.getByTestId('export-wish-item')).toHaveCount(6);
  await capture(ownerPage, 'export-modal-desktop');
  // Also produce a real sample PDF for the docs (cover + 6 wish pages = 7).
  fs.mkdirSync(path.resolve('docs/samples'), { recursive: true });
  const samplePdfPromise = ownerPage.waitForEvent('download', { timeout: 30_000 });
  await ownerPage.getByTestId('export-submit').click();
  const samplePdf = await samplePdfPromise;
  await samplePdf.saveAs(path.resolve('docs/samples/sample-wishes-book.pdf'));
  await expect(ownerPage.getByTestId('export-status')).toContainText('共 7 页');
  await ownerPage.getByTestId('export-close').click();
  await expect(ownerPage.getByTestId('export-modal')).toBeHidden();

  // Share sheet + poster with all six ornaments.
  await ownerPage.getByTestId('tree-share').click();
  await expect(ownerPage.getByTestId('share-modal')).toBeVisible();
  const downloadPromise = ownerPage.waitForEvent('download', { timeout: 30_000 }).catch(() => null);
  await ownerPage.getByTestId('share-poster-generate').click();
  await expect(ownerPage.getByTestId('share-poster-preview')).toBeVisible({ timeout: 30_000 });
  await expect
    .poll(async () =>
      ownerPage
        .getByTestId('share-poster-preview')
        .evaluate((img) => (img as HTMLImageElement).complete && (img as HTMLImageElement).naturalWidth > 0),
    )
    .toBe(true);
  const download = await downloadPromise;
  if (download) await download.saveAs(path.join(SCREENSHOTS, 'poster.png'));
  await ownerPage.getByTestId('share-poster-result').scrollIntoViewIfNeeded();
  await capture(ownerPage, 'share-modal-desktop');
  await ownerPage.getByTestId('share-done').click();

  // ---- Admin console (desktop + mobile) ----
  const adminCtx = await browser.newContext({ baseURL, viewport: { width: 1440, height: 1000 }, locale: 'zh-CN', timezoneId: 'Asia/Shanghai' });
  await adminCtx.request.post('/api/auth/login', { data: { username: ADMIN.username, password: ADMIN.password } });
  const adminPage = await adminCtx.newPage();
  await adminPage.goto('/admin');
  await expect(adminPage.getByTestId('admin-page')).toBeVisible();
  await expect(adminPage.getByTestId('admin-report-item')).toHaveCount(2);
  // Let the public-shell "welcome back" toast fade before capturing.
  await adminPage.waitForTimeout(5200);
  await capture(adminPage, 'admin-reports-desktop');
  await adminPage.getByTestId('admin-tab-users').click();
  await expect(adminPage.getByTestId('admin-user-list')).toBeVisible();
  await adminPage.waitForTimeout(500);
  await capture(adminPage, 'admin-users-desktop');
  await adminPage.getByTestId('admin-tab-trees').click();
  await expect(adminPage.getByTestId('admin-tree-list')).toBeVisible();
  await adminPage.waitForTimeout(500);
  await capture(adminPage, 'admin-trees-desktop');

  const adminMobileCtx = await browser.newContext({ ...MOBILE, baseURL });
  await adminMobileCtx.request.post('/api/auth/login', { data: { username: ADMIN.username, password: ADMIN.password } });
  const adminMobile = await adminMobileCtx.newPage();
  await adminMobile.goto('/admin');
  await expect(adminMobile.getByTestId('admin-page')).toBeVisible();
  await adminMobile.waitForTimeout(5200);
  await capture(adminMobile, 'admin-reports-mobile');

  // ---- Cleanup ----
  await authCtx.close();
  await landingDesktop.close();
  await mobileCtx.close();
  await visitorCtx.close();
  await ownerCtx.close();
  await ownerMobileCtx.close();
  await adminCtx.close();
  await adminMobileCtx.close();
  await ownerApi.dispose();
  await aliceApi.dispose();
  await carolApi.dispose();
  await daveApi.dispose();
  for (const guest of guestContexts) await guest.dispose();
});
