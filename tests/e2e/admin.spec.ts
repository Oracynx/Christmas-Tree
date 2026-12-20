import { expect, request as playwrightRequest, test } from '@playwright/test';
import {
  ADMIN,
  RECOVERY_CODE_PATTERN,
  TEST_PASSWORD,
  acknowledgeRecoveryCode,
  createTreeViaApi,
  registerViaApi,
  sendWishViaApi,
  snapshot,
  unique,
  uuid,
  waitForTreeUnlocked,
} from './helpers';

test.describe('admin console', () => {
  test('admin can handle reports, manage users, and block/delete trees', async ({ page, request, baseURL }, testInfo) => {
    test.setTimeout(180_000);

    const suffix = `${Date.now().toString(36)}${Math.floor(Math.random() * 900 + 100)}`;
    const ownerName = `owner_${suffix}`.slice(0, 20);
    const aliceName = `alice_${suffix}`.slice(0, 20);
    const bobName = `bob_${suffix}`.slice(0, 20);
    const carolName = `carol_${suffix}`.slice(0, 20);
    const ownerApi = await playwrightRequest.newContext({ baseURL });
    const aliceApi = await playwrightRequest.newContext({ baseURL });
    const bobApi = await playwrightRequest.newContext({ baseURL });
    const carolApi = await playwrightRequest.newContext({ baseURL });
    const visitorApi = await playwrightRequest.newContext({ baseURL });
    const visitorApi2 = await playwrightRequest.newContext({ baseURL });

    try {
      expect((await registerViaApi(ownerApi, ownerName)).status()).toBe(201);
      const { shareCode: treeA } = await createTreeViaApi(ownerApi, '需要处理的树', 9_000);
      const wishRemoveContent = `待删除的举报留言 ${suffix}`;
      const wishDismissContent = `待忽略的举报留言 ${suffix}`;
      const removeWish = await sendWishViaApi(visitorApi, treeA, {
        content: wishRemoveContent,
        anonymous: false,
        nickname: '小林',
      });
      expect(removeWish.status()).toBe(201);
      const removeWishId = ((await removeWish.json()) as { ornament: { id: string } }).ornament.id;

      const dismissWish = await sendWishViaApi(visitorApi2, treeA, {
        content: wishDismissContent,
        anonymous: true,
      });
      expect(dismissWish.status()).toBe(201);
      const dismissWishId = ((await dismissWish.json()) as { ornament: { id: string } }).ornament.id;

      // Seed extra users/trees for the users & trees tabs.
      expect((await registerViaApi(aliceApi, aliceName)).status()).toBe(201);
      const { shareCode: treeB } = await createTreeViaApi(aliceApi, 'Alice 的圣诞树', 60 * 60 * 1000);
      const treeBWish = await sendWishViaApi(visitorApi2, treeB, {
        content: `挂在 Alice 树上的祝福 ${suffix}`,
        anonymous: true,
      });
      expect(treeBWish.status()).toBe(201);

      expect((await registerViaApi(bobApi, bobName)).status()).toBe(201);
      const { shareCode: treeC } = await createTreeViaApi(bobApi, 'Bob 的圣诞树', 60 * 60 * 1000);
      expect((await registerViaApi(carolApi, carolName)).status()).toBe(201);

      // Wait for tree A to unlock, open both wishes, and report them.
      await waitForTreeUnlocked(ownerApi, treeA, 25_000);
      expect((await ownerApi.post(`/api/trees/${treeA}/messages/${removeWishId}/open`)).status()).toBe(200);
      expect((await ownerApi.post(`/api/trees/${treeA}/messages/${dismissWishId}/open`)).status()).toBe(200);
      const reportRemove = await ownerApi.post(`/api/trees/${treeA}/messages/${removeWishId}/report`, {
        data: { reason: 'spam', detail: '疑似广告，请管理员删除' },
      });
      expect(reportRemove.status()).toBe(201);
      const reportDismiss = await ownerApi.post(`/api/trees/${treeA}/messages/${dismissWishId}/report`, {
        data: { reason: 'harassment', detail: '误报测试' },
      });
      expect(reportDismiss.status()).toBe(201);

      // --- Admin login through the public login page, with next=/admin ---
      await page.goto('/admin');
      await expect(page).toHaveURL(/\/login\?next=%2Fadmin/);
      await expect(page.getByTestId('auth-page')).toBeVisible();
      await page.getByTestId('auth-username').fill(ADMIN.username);
      await page.getByTestId('auth-password').fill(ADMIN.password);
      await page.getByTestId('auth-submit').click();
      // Login (including admin) first shows the identity-confirmation notice.
      await acknowledgeRecoveryCode(page);
      await expect(page).toHaveURL(/\/admin$/);
      await expect(page.getByTestId('admin-page')).toBeVisible();
      await expect(page.getByTestId('admin-developer-qq')).toContainText('3888648198');
      const overviewBefore = (await (await page.request.get('/api/admin/overview')).json()) as {
        reports: { pending: number };
      };
      const pendingBefore = overviewBefore.reports.pending;
      expect(pendingBefore).toBeGreaterThanOrEqual(2);
      await expect(page.getByTestId('admin-stat-pending')).toContainText(String(pendingBefore));

      // --- Reports: dismiss one, remove the other ---
      const removeItem = page.getByTestId('admin-report-item').filter({ hasText: wishRemoveContent });
      const dismissItem = page.getByTestId('admin-report-item').filter({ hasText: wishDismissContent });
      await expect(removeItem).toBeVisible();
      await expect(dismissItem).toBeVisible();
      await expect(removeItem).toContainText('小林');
      await expect(dismissItem).toContainText('匿名访客');
      await snapshot(page, testInfo, 'admin-reports');

      await dismissItem.getByTestId('admin-report-dismiss').click();
      await expect(dismissItem).toHaveCount(0);
      await expect(page.getByTestId('admin-toast')).toContainText('已忽略');

      await removeItem.getByTestId('admin-report-remove').click();
      await expect(page.getByTestId('admin-modal')).toBeVisible();
      await expect(page.getByTestId('admin-modal')).toContainText(wishRemoveContent);
      await page.getByTestId('admin-modal-confirm').click();
      await expect(page.getByTestId('admin-modal')).toBeHidden();
      await expect(removeItem).toHaveCount(0);
      await expect(page.getByTestId('admin-toast')).toContainText('已删除');

      // Server state: only the dismissed wish remains on tree A.
      const treeAfterReports = await ownerApi.get(`/api/trees/${treeA}`);
      expect(treeAfterReports.status()).toBe(200);
      const treeAfterBody = (await treeAfterReports.json()) as { tree: { messageCount: number; ornaments: Array<{ id: string }> } };
      expect(treeAfterBody.tree.messageCount).toBe(1);
      expect(treeAfterBody.tree.ornaments.map((o) => o.id)).toEqual([dismissWishId]);

      // --- Users: search, disable/enable, reset password, delete ---
      await page.getByTestId('admin-tab-users').click();
      await expect(page.getByTestId('admin-user-list')).toBeVisible();

      await page.getByTestId('admin-user-search').fill(aliceName);
      await page.getByTestId('admin-user-search-submit').click();
      const aliceRow = page.locator(`[data-testid="admin-user-row"][data-username="${aliceName}"]`);
      await expect(aliceRow).toBeVisible();
      // Each user's identity-confirmation code is visible to admins.
      const aliceCode = (await aliceRow.getByTestId('admin-user-recovery-code').innerText()).trim();
      expect(aliceCode).toMatch(RECOVERY_CODE_PATTERN);
      await snapshot(page, testInfo, 'admin-users');
      // Admins can look a user up by the code the user sends them.
      await page.getByTestId('admin-user-search').fill(aliceCode);
      await page.getByTestId('admin-user-search-submit').click();
      await expect(page.getByTestId('admin-user-row')).toHaveCount(1);
      await expect(aliceRow).toBeVisible();

      await aliceRow.getByTestId('admin-user-action-disable').click();
      await expect(page.getByTestId('admin-modal')).toBeVisible();
      await page.getByTestId('admin-modal-confirm').click();
      await expect(page.getByTestId('admin-modal')).toBeHidden();
      await expect(aliceRow).toHaveAttribute('data-status', 'disabled', { timeout: 15_000 });

      // A disabled user cannot log in; their tree is not hidden automatically.
      const disabledLogin = await request.post('/api/auth/login', {
        data: { username: aliceName, password: TEST_PASSWORD },
      });
      expect(disabledLogin.status()).toBe(403);
      expect((await request.get(`/api/trees/${treeB}`)).status()).toBe(200);

      await aliceRow.getByTestId('admin-user-action-enable').click();
      await expect(aliceRow).toHaveAttribute('data-status', 'active', { timeout: 15_000 });

      // Reset Bob's password.
      await page.getByTestId('admin-user-search').fill(bobName);
      await page.getByTestId('admin-user-search-submit').click();
      const bobRow = page.locator(`[data-testid="admin-user-row"][data-username="${bobName}"]`);
      await expect(bobRow).toBeVisible();
      const bobCode = (await bobRow.getByTestId('admin-user-recovery-code').innerText()).trim();
      expect(bobCode).toMatch(RECOVERY_CODE_PATTERN);
      await bobRow.getByTestId('admin-user-action-reset').click();
      await expect(page.getByTestId('admin-modal')).toBeVisible();
      // The reset dialog shows the same code so the admin can verify identity first.
      await expect(page.getByTestId('admin-reset-recovery-code')).toHaveText(bobCode);
      await page.getByTestId('admin-password-input').fill('NewBobPass2026');
      await page.getByTestId('admin-password-confirm-input').fill('NewBobPass2026');
      await page.getByTestId('admin-modal-confirm').click();
      await expect(page.getByTestId('admin-modal')).toBeHidden();
      await expect(page.getByTestId('admin-toast')).toContainText('密码');
      expect((await request.post('/api/auth/login', { data: { username: bobName, password: TEST_PASSWORD } })).status()).toBe(401);
      expect((await request.post('/api/auth/login', { data: { username: bobName, password: 'NewBobPass2026' } })).status()).toBe(200);

      // Delete Carol (no tree).
      await page.getByTestId('admin-user-search').fill(carolName);
      await page.getByTestId('admin-user-search-submit').click();
      const carolRow = page.locator(`[data-testid="admin-user-row"][data-username="${carolName}"]`);
      await expect(carolRow).toBeVisible();
      await carolRow.getByTestId('admin-user-action-delete').click();
      await expect(page.getByTestId('admin-modal')).toBeVisible();
      await page.getByTestId('admin-modal-confirm').click();
      await expect(page.getByTestId('admin-modal')).toBeHidden();
      await expect(carolRow).toHaveCount(0);
      expect((await request.post('/api/auth/login', { data: { username: carolName, password: TEST_PASSWORD } })).status()).toBe(401);

      // --- Trees: search, block/unblock, delete ---
      await page.getByTestId('admin-tab-trees').click();
      await expect(page.getByTestId('admin-tree-list')).toBeVisible();
      await snapshot(page, testInfo, 'admin-trees');

      await page.getByTestId('admin-tree-search').fill(treeB);
      await page.getByTestId('admin-tree-search-submit').click();
      const treeBRow = page.locator(`[data-testid="admin-tree-row"][data-share-code="${treeB}"]`);
      await expect(treeBRow).toBeVisible();
      await expect(treeBRow.getByTestId('admin-tree-link')).toHaveAttribute('href', `/t/${treeB}`);

      await treeBRow.getByTestId('admin-tree-action-block').click();
      await expect(page.getByTestId('admin-modal')).toBeVisible();
      await page.getByTestId('admin-modal-confirm').click();
      await expect(page.getByTestId('admin-modal')).toBeHidden();
      await expect(treeBRow).toHaveAttribute('data-status', 'blocked', { timeout: 15_000 });
      expect((await request.get(`/api/trees/${treeB}`)).status()).toBe(403);
      await expect(treeBRow.getByTestId('admin-tree-action-unblock')).toBeVisible();

      await treeBRow.getByTestId('admin-tree-action-unblock').click();
      await expect(treeBRow).toHaveAttribute('data-status', 'active', { timeout: 15_000 });
      expect((await request.get(`/api/trees/${treeB}`)).status()).toBe(200);

      // Delete tree C.
      await page.getByTestId('admin-tree-search').fill(treeC);
      await page.getByTestId('admin-tree-search-submit').click();
      const treeCRow = page.locator(`[data-testid="admin-tree-row"][data-share-code="${treeC}"]`);
      await expect(treeCRow).toBeVisible();
      await treeCRow.getByTestId('admin-tree-action-delete').click();
      await expect(page.getByTestId('admin-modal')).toBeVisible();
      await page.getByTestId('admin-modal-confirm').click();
      await expect(page.getByTestId('admin-modal')).toBeHidden();
      await expect(treeCRow).toHaveCount(0);
      expect((await request.get(`/api/trees/${treeC}`)).status()).toBe(404);

      // Refresh overview to make sure it converges with server state.
      await page.getByTestId('admin-refresh').click();
      const overviewAfter = (await (await page.request.get('/api/admin/overview')).json()) as {
        reports: { pending: number };
      };
      expect(overviewAfter.reports.pending).toBe(pendingBefore - 2);
      await expect(page.getByTestId('admin-stat-pending')).toContainText(String(pendingBefore - 2));

      await page.getByTestId('admin-logout').click();
      await expect(page).toHaveURL(/\/login\?next=%2Fadmin/);
    } finally {
      await ownerApi.dispose();
      await aliceApi.dispose();
      await bobApi.dispose();
      await carolApi.dispose();
      await visitorApi.dispose();
      await visitorApi2.dispose();
    }
  });

  test('non-admin users cannot enter the console and can switch accounts', async ({ page, request, baseURL }, testInfo) => {
    test.setTimeout(60_000);
    const username = unique('user');
    const api = await playwrightRequest.newContext({ baseURL });
    try {
      expect((await registerViaApi(api, username)).status()).toBe(201);
    } finally {
      await api.dispose();
    }
    await page.goto('/login?next=%2Fadmin');
    await page.getByTestId('auth-username').fill(username);
    await page.getByTestId('auth-password').fill(TEST_PASSWORD);
    await page.getByTestId('auth-submit').click();
    await acknowledgeRecoveryCode(page);
    await expect(page).toHaveURL(/\/admin$/);
    await expect(page.getByTestId('admin-denied')).toBeVisible();
    await expect(page.getByTestId('admin-denied')).toContainText('无管理权限');
    await snapshot(page, testInfo, 'admin-denied');
    await page.getByTestId('admin-login-switch').click();
    await expect(page).toHaveURL(/\/login\?next=%2Fadmin/);
    await expect(page.getByTestId('auth-page')).toBeVisible();
  });
});

