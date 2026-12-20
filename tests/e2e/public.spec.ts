import fs from 'node:fs';
import { expect, request as playwrightRequest, test } from '@playwright/test';
import {
  RECOVERY_CODE_PATTERN,
  TEST_PASSWORD,
  acknowledgeRecoveryCode,
  createTreeViaApi,
  projectContextOptions,
  registerViaApi,
  sendWishViaApi,
  snapshot,
  unique,
  uuid,
} from './helpers';

test.describe('public experience', () => {
  test('landing → register → create tree → owner sees a sealed tree and can manage it', async ({ page }, testInfo) => {
    const username = unique('owner');
    await page.goto('/');
    await expect(page.getByTestId('landing')).toBeVisible();
    await expect(page.getByRole('heading', { level: 1 })).toContainText('把祝福');
    await expect(page.getByTestId('footer-admin-link')).toBeVisible();
    // Developer contact (QQ) is visible in the footer; Clarity loader is present but
    // inactive unless the server injects the project-id meta tag.
    await expect(page.getByTestId('developer-qq')).toContainText('3888648198');
    await expect(page.getByTestId('developer-qq')).toHaveAttribute('href', /wpa\.qq\.com.*3888648198/);
    await expect(page.locator('script[src="/assets/clarity-init.js"]')).toHaveCount(1);
    await expect(page.locator('meta[name="clarity-project-id"]')).toHaveCount(0);
    await snapshot(page, testInfo, 'landing');

    await page.getByTestId('landing-create').click();
    await expect(page).toHaveURL(/\/login\?/);
    await expect(page.getByTestId('auth-page')).toBeVisible();
    await snapshot(page, testInfo, 'auth-register');

    if ((await page.getByTestId('auth-tab-register').getAttribute('aria-selected')) !== 'true') {
      await page.getByTestId('auth-tab-register').click();
    }
    await page.getByTestId('auth-username').fill(username);
    await page.getByTestId('auth-password').fill(TEST_PASSWORD);
    await page.getByTestId('auth-confirm').fill(TEST_PASSWORD);
    await page.getByTestId('auth-submit').click();

    // Register/login first shows the identity-confirmation code, then continues to /create.
    const recoveryCode = await acknowledgeRecoveryCode(page);
    await expect(page).toHaveURL(/\/create$/);
    await expect(page.getByTestId('create-page')).toBeVisible();
    await snapshot(page, testInfo, 'create');
    await page.getByTestId('create-title').fill('给妈妈的圣诞树');
    await page.getByTestId('create-submit').click();

    await expect(page).toHaveURL(/\/t\/[a-z0-9]+\?share=1$/);
    const shareCode = new URL(page.url()).pathname.split('/t/')[1] ?? '';
    expect(shareCode).toMatch(/^[a-z0-9]{9}$/);

    // Creation celebrates and opens the share sheet.
    await expect(page.getByTestId('share-modal')).toBeVisible();
    await expect(page.getByTestId('share-link')).toHaveValue(new RegExp(`/t/${shareCode}\\?wish=1$`));
    await expect(page.getByTestId('share-qr')).toBeVisible();
    await expect(page.getByTestId('share-done')).toBeVisible();
    await snapshot(page, testInfo, 'share-modal');

    // The invitation poster can be generated and downloaded; its QR points at /t/<code>?wish=1.
    const downloadPromise = page.waitForEvent('download', { timeout: 30_000 }).catch(() => null);
    await page.getByTestId('share-poster-generate').click();
    await expect(page.getByTestId('share-poster-preview')).toBeVisible({ timeout: 30_000 });
    // The preview must actually decode (not just be present in the DOM) for long-press saving.
    await expect
      .poll(
        async () =>
          page
            .getByTestId('share-poster-preview')
            .evaluate((img) => (img as HTMLImageElement).complete && (img as HTMLImageElement).naturalWidth > 0),
        { timeout: 15_000 },
      )
      .toBe(true);
    const posterDownload = await downloadPromise;
    expect(posterDownload, 'poster download should start automatically').not.toBeNull();
    if (posterDownload) {
      expect(posterDownload.suggestedFilename()).toBe(`christmas-tree-${shareCode}.png`);
      await posterDownload.saveAs(`test-results/screens/${testInfo.project.name}-poster.png`);
    }
    await expect(page.getByTestId('share-poster-download')).toHaveAttribute(
      'download',
      `christmas-tree-${shareCode}.png`,
    );
    await snapshot(page, testInfo, 'share-poster');

    await page.getByTestId('share-done').click();
    await expect(page.getByTestId('share-modal')).toBeHidden();
    await expect(page).toHaveURL(new RegExp(`/t/${shareCode}$`));

    await expect(page.getByTestId('tree-title')).toHaveText('给妈妈的圣诞树');
    // The owner's username is clearly shown on the tree.
    await expect(page.getByTestId('tree-owner-name')).toContainText(username);
    await expect(page.getByTestId('tree-owner-hint')).toBeVisible();
    await expect(page.getByTestId('tree-owner-hint')).toContainText('等第一颗祝福挂上枝头');
    await expect(page.getByTestId('ornament')).toHaveCount(0);
    await expect(page.getByTestId('tree-empty')).toBeVisible();
    await snapshot(page, testInfo, 'owner-locked-empty');

    // Owner can rename the tree from the management menu.
    await page.getByTestId('owner-menu').click();
    await page.getByTestId('edit-title').click();
    await expect(page.getByTestId('edit-title-input')).toBeVisible();
    await page.getByTestId('edit-title-input').fill('给妈妈的平安夜');
    await page.getByTestId('edit-title-submit').click();
    await expect(page.getByTestId('tree-title')).toHaveText('给妈妈的平安夜');

    // A normal user's account menu has no admin entry, but the footer admin entrance exists.
    await page.getByTestId('account-menu').click();
    await expect(page.getByTestId('account-settings')).toBeVisible();
    await expect(page.getByTestId('admin-link')).toHaveCount(0);
    await expect(page.getByTestId('account-my-tree')).toBeVisible();
    await expect(page.getByTestId('account-create-tree')).toHaveCount(0);
    // The same persistent identity code is available again in account settings.
    await page.getByTestId('account-settings').click();
    await expect(page.getByTestId('account-settings-modal')).toBeVisible();
    await expect(page.getByTestId('account-recovery-code')).toHaveText(recoveryCode);
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('account-settings-modal')).toBeHidden();

    await page.reload();
    await expect(page.getByTestId('tree-title')).toHaveText('给妈妈的平安夜');
    await expect(page.getByTestId('tree-owner-hint')).toBeVisible();
  });

  test('wishes stay hidden until unlock, then the owner opens one by one, re-reads, reports and deletes', async ({
    page,
    browser,
    request,
    baseURL,
  }, testInfo) => {
    test.setTimeout(120_000);
    const info = testInfo;
    const ownerUsername = unique('owner');
    const password = TEST_PASSWORD;
    const reg = await registerViaApi(page.request, ownerUsername, password);
    expect(reg.status()).toBe(201);

    const title = '给妈妈的圣诞树';
    const { shareCode } = await createTreeViaApi(page.request, title, 18_000);

    const wishSigned = '愿妈妈岁岁平安，所愿皆成真。';
    const wishAnonymous = '谢谢你一直以来的照顾，圣诞快乐。';
    const wishFromUi = '新的一年，也要一起去看看雪。';

    const visitorApiA = await playwrightRequest.newContext({ baseURL });
    const visitorApiB = await playwrightRequest.newContext({ baseURL });
    const wishA = await sendWishViaApi(visitorApiA, shareCode, {
      content: wishSigned,
      anonymous: false,
      nickname: '小林',
    });
    expect(wishA.status()).toBe(201);
    const wishB = await sendWishViaApi(visitorApiB, shareCode, {
      content: wishAnonymous,
      anonymous: true,
    });
    expect(wishB.status()).toBe(201);

    const visitorContext = await browser.newContext({
      ...projectContextOptions(info),
      baseURL,
    });
    const visitorPage = await visitorContext.newPage();
    await visitorPage.goto(`/t/${shareCode}`);
    await expect(visitorPage.getByTestId('tree-page')).toBeVisible();
    await expect(visitorPage.getByTestId('tree-title')).toHaveText(title);
    await expect(visitorPage.getByTestId('tree-owner-name')).toContainText(ownerUsername);
    await expect(visitorPage.getByTestId('tree-countdown')).toHaveAttribute('data-state', 'locked');
    await expect(visitorPage.getByTestId('ornament')).toHaveCount(2);

    // No content or sender information is rendered to a visitor (or in the API payload it receives).
    const lockedVisitorText = await visitorPage.locator('body').innerText();
    expect(lockedVisitorText).not.toContain(wishSigned);
    expect(lockedVisitorText).not.toContain(wishAnonymous);
    expect(lockedVisitorText).not.toContain('小林');
    await snapshot(visitorPage, info, 'visitor-locked');

    // A guest can leave a wish without logging in. Invitation links/QR codes carry
    // `?wish=1`, which auto-opens the wish sheet once and then cleans the query.
    await visitorPage.goto(`/t/${shareCode}?wish=1`);
    await expect(visitorPage.getByTestId('message-modal')).toBeVisible();
    // The query is kept while the sheet is open (so transient renders cannot lose it)...
    await expect(visitorPage).toHaveURL(new RegExp(`/t/${shareCode}(?:\\?wish=1)?$`));
    await expect(visitorPage.getByTestId('message-content')).toBeVisible();
    await visitorPage.getByTestId('message-content').fill(wishFromUi);
    await visitorPage.getByTestId('message-anonymous-toggle').click();
    await expect(visitorPage.getByTestId('message-anonymous-toggle')).toHaveAttribute('aria-checked', 'true');
    await expect(visitorPage.getByTestId('message-nickname')).toHaveCount(0);
    await visitorPage.getByTestId('message-submit').click();
    await expect(visitorPage.getByTestId('message-modal')).toBeHidden();
    // ...and removed after closing/submitting; refreshing must not reopen the sheet.
    await expect(visitorPage).toHaveURL(new RegExp(`/t/${shareCode}$`));
    await expect(visitorPage.getByTestId('toast')).toContainText('祝福已挂上枝头');
    await expect(visitorPage.getByTestId('ornament')).toHaveCount(3);
    await expect(visitorPage.getByTestId('tree-message-count')).toContainText('3');
    // Mounting animation class is applied briefly.
    await expect(visitorPage.locator('.ornament.is-fresh')).toHaveCount(1);

    // Conversion guidance: right after hanging a wish, a guest is invited to plant
    // their own tree; the persistent CTA stays available even if the notice is dismissed.
    await expect(visitorPage.getByTestId('wish-followup')).toBeVisible();
    await expect(visitorPage.getByTestId('wish-followup')).toContainText('祝福已挂上枝头');
    await expect(visitorPage.getByTestId('wish-followup-cta')).toHaveAttribute(
      'href',
      '/login?mode=register&intent=create',
    );
    await expect(visitorPage.getByTestId('tree-create-cta')).toHaveAttribute(
      'href',
      '/login?mode=register&intent=create',
    );
    await visitorPage.getByTestId('wish-followup-dismiss').click();
    await expect(visitorPage.getByTestId('wish-followup')).toHaveCount(0);
    await expect(visitorPage.getByTestId('tree-own-cta')).toBeVisible();

    // Owner (logged-in page context) sees three ornaments but no message content while still sealed.
    await page.goto(`/t/${shareCode}`);
    await expect(page.getByTestId('tree-page')).toBeVisible();
    await expect(page.getByTestId('tree-owner-name')).toContainText(ownerUsername);
    await expect(page.getByTestId('tree-owner-hint')).toBeVisible();
    await expect(page.getByTestId('ornament')).toHaveCount(3);
    await expect(page.getByTestId('tree-stage')).toHaveAttribute('data-owner', 'true');
    const lockedOwnerText = await page.locator('body').innerText();
    expect(lockedOwnerText).not.toContain(wishSigned);
    expect(lockedOwnerText).not.toContain(wishAnonymous);
    expect(lockedOwnerText).not.toContain(wishFromUi);
    await snapshot(page, info, 'owner-locked');

    // Clicking an ornament before unlock gives a gentle hint, never opens a letter.
    await page.getByTestId('ornament').first().click();
    await expect(page.getByTestId('toast')).toContainText('还没到揭晓时间');
    await expect(page.getByTestId('reveal-modal')).toHaveCount(0);
    await expect(page.getByTestId('reveal-content')).toHaveCount(0);

    // At the unlock time, both owner and visitor pages automatically refresh from the server.
    await expect(page.getByTestId('tree-countdown')).toHaveAttribute('data-state', 'unlocked', { timeout: 40_000 });
    await expect(page.getByTestId('tree-unlocked-hint')).toBeVisible();
    await expect(visitorPage.getByTestId('tree-countdown')).toHaveAttribute('data-state', 'unlocked', { timeout: 25_000 });
    await expect(visitorPage.getByTestId('tree-message-cta')).toBeDisabled();
    await expect(visitorPage.getByTestId('tree-message-cta')).toContainText('祝福已封存');
    const visitorAfterUnlock = await visitorPage.locator('body').innerText();
    expect(visitorAfterUnlock).not.toContain(wishSigned);
    expect(visitorAfterUnlock).not.toContain(wishAnonymous);
    expect(visitorAfterUnlock).not.toContain(wishFromUi);
    await snapshot(visitorPage, info, 'visitor-sealed');
    await snapshot(page, info, 'owner-unlocked');

    // Open the first wish; the reveal is animated and shows content + sender.
    const firstOrnament = page.getByTestId('ornament').first();
    const firstId = await firstOrnament.getAttribute('data-ornament-id');
    expect(firstId).toBeTruthy();
    await firstOrnament.click();
    await expect(page.getByTestId('reveal-modal')).toBeVisible({ timeout: 10_000 });
    const content1 = (await page.getByTestId('reveal-content').innerText()).trim();
    expect([wishSigned, wishAnonymous, wishFromUi]).toContain(content1);
    const from1 = await page.getByTestId('reveal-from').innerText();
    expect(from1.length).toBeGreaterThan(0);
    await snapshot(page, info, 'reveal');

    // Report the opened wish.
    await page.getByTestId('reveal-report').click();
    await expect(page.getByTestId('report-modal')).toBeVisible();
    await page.getByTestId('report-reason').first().check();
    await page.getByTestId('report-detail').fill('测试举报：请管理员核实');
    await page.getByTestId('report-submit').click();
    await expect(page.getByTestId('report-modal')).toBeHidden();
    await expect(page.getByTestId('reveal-report-pending')).toBeVisible();
    await expect(page.getByTestId('toast')).toContainText('已提交举报');

    // Re-read the same wish: it stays available and identical.
    await page.getByTestId('reveal-close').click();
    await expect(page.getByTestId('reveal-modal')).toBeHidden();
    await page.locator(`[data-testid="ornament"][data-ornament-id="${firstId}"]`).click();
    await expect(page.getByTestId('reveal-content')).toHaveText(content1);
    await expect(page.getByTestId('reveal-report-pending')).toBeVisible();
    await page.getByTestId('reveal-close').click();
    await expect(page.getByTestId('reveal-modal')).toBeHidden();
    // Not all wishes are opened yet → no PDF export entry.
    await expect(page.getByTestId('tree-export-cta')).toHaveCount(0);

    // Open a second, unopened wish and delete it after confirming.
    const unopened = page.locator('[data-testid="ornament"][data-opened="false"]').first();
    await unopened.click();
    await expect(page.getByTestId('reveal-modal')).toBeVisible({ timeout: 10_000 });
    const deletedContent = (await page.getByTestId('reveal-content').innerText()).trim();
    expect([wishSigned, wishAnonymous, wishFromUi]).toContain(deletedContent);
    await page.getByTestId('reveal-delete').click();
    await expect(page.getByTestId('confirm-dialog')).toBeVisible();
    await page.getByTestId('confirm-action').click();
    await expect(page.getByTestId('confirm-dialog')).toBeHidden();
    await expect(page.getByTestId('ornament')).toHaveCount(2);
    await expect(page.getByTestId('tree-message-count')).toContainText('2');
    await expect(page.getByTestId('toast')).toContainText('已取下这条祝福');

    // Open the last remaining wish; now every active wish has been opened.
    const lastUnopened = page.locator('[data-testid="ornament"][data-opened="false"]').first();
    await lastUnopened.click();
    await expect(page.getByTestId('reveal-modal')).toBeVisible({ timeout: 10_000 });
    const openedThird = (await page.getByTestId('reveal-content').innerText()).trim();
    await page.getByTestId('reveal-close').click();
    await expect(page.getByTestId('reveal-modal')).toBeHidden();
    await expect(page.getByTestId('tree-celebration')).toBeVisible();
    await expect(page.getByTestId('tree-opened-count')).toContainText('2');
    await snapshot(page, info, 'owner-all-opened');

    // The book of wishes contains the two active, opened wishes — never the deleted one.
    await page.getByTestId('tree-collection-cta').click();
    await expect(page.getByTestId('collection-modal')).toBeVisible();
    await expect(page.getByTestId('collection-item')).toHaveCount(2);
    const collectionText = await page.getByTestId('collection-modal').innerText();
    expect(collectionText).toContain(content1);
    expect(collectionText).toContain(openedThird);
    expect(collectionText).not.toContain(deletedContent);
    await snapshot(page, info, 'collection');
    await page.getByTestId('collection-item').first().click();
    await expect(page.getByTestId('reveal-modal')).toBeVisible();
    await page.getByTestId('reveal-close').click();
    await expect(page.getByTestId('reveal-modal')).toBeHidden();
    if (await page.getByTestId('collection-modal').isVisible().catch(() => false)) {
      await page.getByTestId('collection-close').click();
      await expect(page.getByTestId('collection-modal')).toBeHidden();
    }

    // --- Export the wish book as a PDF (only available after every wish was opened) ---
    await expect(page.getByTestId('tree-export-cta')).toBeVisible();
    await page.getByTestId('tree-export-cta').click();
    await expect(page.getByTestId('export-modal')).toBeVisible();
    await expect(page.getByTestId('export-wish-item')).toHaveCount(2);

    // Unwanted/inappropriate wishes can be deleted directly from the export flow.
    const exportItem = page.getByTestId('export-wish-item').first();
    const exportItemId = await exportItem.getAttribute('data-message-id');
    expect(exportItemId).toBeTruthy();
    await exportItem.getByTestId('export-wish-delete').click();
    await expect(page.getByTestId('confirm-dialog')).toBeVisible();
    await page.getByTestId('confirm-action').click();
    await expect(page.getByTestId('confirm-dialog')).toBeHidden();
    await expect(page.getByTestId('export-wish-item')).toHaveCount(1);

    const pdfDownloadPromise = page.waitForEvent('download', { timeout: 30_000 });
    await page.getByTestId('export-submit').click();
    const pdfDownload = await pdfDownloadPromise;
    expect(pdfDownload.suggestedFilename()).toBe(`christmas-tree-${shareCode}-wishes.pdf`);
    fs.mkdirSync('test-results/screens', { recursive: true });
    const pdfPath = `test-results/screens/${testInfo.project.name}-wishes-book.pdf`;
    await pdfDownload.saveAs(pdfPath);
    const pdf = fs.readFileSync(pdfPath);
    expect(pdf.subarray(0, 5).toString('latin1')).toBe('%PDF-');
    // Cover page + one page per remaining wish = 2 pages.
    expect((pdf.toString('latin1').match(/\/Type\s*\/Page\b/g) ?? []).length).toBe(2);
    await snapshot(page, info, 'export-modal');
    if (await page.getByTestId('export-modal').isVisible().catch(() => false)) {
      await page.getByTestId('export-close').click();
      await expect(page.getByTestId('export-modal')).toBeHidden();
    }
    // Deleting from the export flow is reflected on the tree too.
    await expect(page.getByTestId('tree-message-count')).toContainText('1');
    await expect(page.getByTestId('ornament')).toHaveCount(1);

    await visitorContext.close();
    await visitorApiA.dispose();
    await visitorApiB.dispose();
  });

  test('a guest who leaves a wish is guided to plant a tree; registering shows the identity code and lands on /create', async ({
    page,
    baseURL,
  }, testInfo) => {
    test.setTimeout(90_000);
    const ownerApi = await playwrightRequest.newContext({ baseURL });
    try {
      const ownerName = unique('owner');
      expect((await registerViaApi(ownerApi, ownerName)).status()).toBe(201);
      const { shareCode } = await createTreeViaApi(ownerApi, '引导种树测试树', 60 * 60 * 1000);

      await page.goto(`/t/${shareCode}`);
      await expect(page.getByTestId('tree-page')).toBeVisible();
      await expect(page.getByTestId('tree-owner-name')).toContainText(ownerName);
      await expect(page.getByTestId('tree-create-cta')).toHaveAttribute('href', '/login?mode=register&intent=create');

      // Guest leaves a wish through the ?wish=1 deep link.
      await page.goto(`/t/${shareCode}?wish=1`);
      await expect(page.getByTestId('message-modal')).toBeVisible();
      await page.getByTestId('message-content').fill('也来挂一颗祝福，圣诞快乐');
      await page.getByTestId('message-anonymous-toggle').click();
      await page.getByTestId('message-submit').click();
      await expect(page.getByTestId('message-modal')).toBeHidden();
      await expect(page.getByTestId('wish-followup')).toBeVisible();
      await expect(page.getByTestId('wish-followup-cta')).toHaveAttribute(
        'href',
        '/login?mode=register&intent=create',
      );
      await snapshot(page, testInfo, 'wish-followup');

      // Follow the guidance: register → identity code notice → create page.
      await page.getByTestId('wish-followup-cta').click();
      await expect(page).toHaveURL(
        (url) =>
          url.pathname === '/login' && url.searchParams.get('mode') === 'register' && url.searchParams.get('intent') === 'create',
      );
      await expect(page.getByTestId('auth-page')).toBeVisible();
      await expect(page.getByTestId('auth-tab-register')).toHaveAttribute('aria-selected', 'true');
      const newcomer = unique('newcomer');
      await page.getByTestId('auth-username').fill(newcomer);
      await page.getByTestId('auth-password').fill(TEST_PASSWORD);
      await page.getByTestId('auth-confirm').fill(TEST_PASSWORD);
      await page.getByTestId('auth-submit').click();
      await expect(page.getByTestId('recovery-code-modal')).toBeVisible();
      const code = (await page.getByTestId('recovery-code-value').innerText()).trim();
      expect(code).toMatch(RECOVERY_CODE_PATTERN);
      await expect(page.getByTestId('recovery-code-notice')).toContainText('截图');
      await page.getByTestId('recovery-code-continue').click();
      await expect(page).toHaveURL(/\/create$/);
      await expect(page.getByTestId('create-page')).toBeVisible();

      // Logged in, still without a tree: the other tree still offers a route to /create,
      // and the account menu has “种一棵我的圣诞树” as well.
      await page.goto(`/t/${shareCode}`);
      await expect(page.getByTestId('tree-create-cta')).toHaveAttribute('href', '/create');
      await page.getByTestId('account-menu').click();
      await expect(page.getByTestId('account-create-tree')).toBeVisible();
      await page.keyboard.press('Escape');
      await page.getByTestId('tree-create-cta').click();
      await expect(page).toHaveURL(/\/create$/);
      await expect(page.getByTestId('create-page')).toBeVisible();
      await snapshot(page, testInfo, 'create-after-wish');
    } finally {
      await ownerApi.dispose();
    }
  });

  test('unknown tree and unknown routes render friendly error states', async ({ page }) => {
    await page.goto('/t/nosuchtree');
    await expect(page.getByTestId('tree-error')).toBeVisible();
    await expect(page.getByTestId('tree-error')).toHaveAttribute('data-error-kind', 'not-found');
    await expect(page.getByTestId('tree-error-home')).toBeVisible();
    await page.goto('/this/path/does/not/exist');
    await expect(page.getByTestId('not-found')).toBeVisible();
    await expect(page.getByTestId('not-found-home')).toBeVisible();
  });

  test('invalid login and validation errors are shown accessibly', async ({ page }) => {
    await page.goto('/login');
    await expect(page.getByTestId('auth-page')).toBeVisible();
    await page.getByTestId('auth-tab-register').click();
    await page.getByTestId('auth-username').fill('a');
    await page.getByTestId('auth-password').fill('short');
    await page.getByTestId('auth-confirm').fill('different');
    await page.getByTestId('auth-submit').click();
    await expect(page.getByTestId('auth-error')).toBeVisible();
    await expect(page.getByTestId('auth-error')).toContainText(/用户名|密码/);

    await page.getByTestId('auth-tab-login').click();
    await page.getByTestId('auth-username').fill('no_such_user');
    await page.getByTestId('auth-password').fill('DefinitelyWrong1');
    await page.getByTestId('auth-submit').click();
    await expect(page.getByTestId('auth-error')).toContainText('用户名或密码不正确');
    await expect(page).toHaveURL(/\/login/);
  });

  test('opening a nonexistent/locked tree as a non-owner is rejected without leaking content', async ({
    page,
    request,
    baseURL,
  }) => {
    const owner = await playwrightRequest.newContext({ baseURL });
    const username = unique('owner');
    expect((await registerViaApi(owner, username)).status()).toBe(201);
    const { shareCode } = await createTreeViaApi(owner, '边界测试树', 60_000);
    await sendWishViaApi(owner, shareCode, { content: '不该被读到的内容', anonymous: true }).catch(() => undefined);

    // The owner cannot write to their own tree.
    const ownWish = await sendWishViaApi(owner, shareCode, { content: '给自己的留言', anonymous: true });
    expect(ownWish.status()).toBe(403);
    expect((await ownWish.json()).error.code).toBe('OWNER_CANNOT_SEND');

    const visitor = await playwrightRequest.newContext({ baseURL });
    const wish = await sendWishViaApi(visitor, shareCode, { content: '秘密内容，不应提前出现', anonymous: true });
    expect(wish.status()).toBe(201);
    const ornamentId = (await wish.json()).ornament.id;

    // Non-owner / guest cannot open; admin cannot open either.
    const guestOpen = await visitor.post(`/api/trees/${shareCode}/messages/${ornamentId}/open`);
    expect(guestOpen.status()).toBe(401);
    const ownerOpen = await owner.post(`/api/trees/${shareCode}/messages/${ornamentId}/open`);
    expect(ownerOpen.status()).toBe(409);
    expect((await ownerOpen.json()).error.code).toBe('TREE_LOCKED');

    // Visiting the locked tree as a guest never ships content in the page payload.
    const res = await visitor.get(`/api/trees/${shareCode}`);
    expect(await res.text()).not.toContain('秘密内容，不应提前出现');

    await page.goto(`/t/${shareCode}`);
    await expect(page.getByTestId('landing')).toHaveCount(0);
    const text = await page.locator('body').innerText();
    expect(text).not.toContain('秘密内容，不应提前出现');
    await owner.dispose();
    await visitor.dispose();
  });
});

