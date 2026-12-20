import crypto from 'node:crypto';
import { expect, type APIRequestContext, type Page, type TestInfo } from '@playwright/test';

export const RECOVERY_CODE_PATTERN = /^[2-9A-HJ-NP-Z]{4}(?:-[2-9A-HJ-NP-Z]{4}){3}$/;

/**
 * After register/login, every account gets the identity-confirmation notice.
 * Verify its shape and continue past it; returns the displayed code.
 */
export async function acknowledgeRecoveryCode(page: Page): Promise<string> {
  const modal = page.getByTestId('recovery-code-modal');
  await expect(modal).toBeVisible();
  await expect(page.getByTestId('recovery-code-notice')).toContainText('截图');
  const code = (await page.getByTestId('recovery-code-value').innerText()).trim();
  expect(code).toMatch(RECOVERY_CODE_PATTERN);
  await page.getByTestId('recovery-code-continue').click();
  await expect(modal).toBeHidden();
  return code;
}

export const ADMIN = {
  username: process.env.E2E_ADMIN_USERNAME || 'admin',
  password: process.env.E2E_ADMIN_PASSWORD || 'Admin-2026-e2e',
};

export const TEST_PASSWORD = 'WishTree2026';

export function unique(prefix: string): string {
  const suffix = `${Date.now().toString(36)}${Math.floor(Math.random() * 900 + 100)}`;
  return `${prefix}_${suffix}`.slice(0, 20);
}

export function uuid(): string {
  return crypto.randomUUID();
}

export async function registerViaApi(api: APIRequestContext, username: string, password = TEST_PASSWORD) {
  return api.post('/api/auth/register', { data: { username, password } });
}

export async function loginViaApi(api: APIRequestContext, username: string, password = TEST_PASSWORD) {
  return api.post('/api/auth/login', { data: { username, password } });
}

export async function createTreeViaApi(
  api: APIRequestContext,
  title: string,
  unlockInMs: number,
): Promise<{ shareCode: string; unlockAt: string }> {
  const unlockAt = new Date(Date.now() + unlockInMs).toISOString();
  const res = await api.post('/api/trees', { data: { title, unlockAt } });
  if (res.status() !== 201) {
    throw new Error(`createTreeViaApi failed: ${res.status()} ${await res.text()}`);
  }
  const body = (await res.json()) as { tree: { shareCode: string; unlockAt: string } };
  return { shareCode: body.tree.shareCode, unlockAt: body.tree.unlockAt };
}

export async function sendWishViaApi(
  api: APIRequestContext,
  shareCode: string,
  options: { content: string; anonymous?: boolean; nickname?: string; clientRequestId?: string },
) {
  const data: Record<string, unknown> = {
    content: options.content,
    anonymous: options.anonymous ?? false,
    clientRequestId: options.clientRequestId ?? uuid(),
  };
  if (!data.anonymous) data.nickname = options.nickname ?? '测试访客';
  return api.post(`/api/trees/${shareCode}/messages`, { data });
}

/** Browser context options matching the current Playwright project. */
export function projectContextOptions(testInfo: TestInfo) {
  const use = testInfo.project.use as {
    viewport?: { width: number; height: number } | null;
    deviceScaleFactor?: number;
    isMobile?: boolean;
    hasTouch?: boolean;
  };
  return {
    viewport: use.viewport ?? { width: 1440, height: 1000 },
    deviceScaleFactor: use.deviceScaleFactor ?? 1,
    isMobile: use.isMobile ?? false,
    hasTouch: use.hasTouch ?? false,
    locale: 'zh-CN',
    timezoneId: 'Asia/Shanghai',
  };
}

export async function snapshot(page: import('@playwright/test').Page, testInfo: TestInfo, name: string): Promise<void> {
  await page.screenshot({
    path: `test-results/screens/${testInfo.project.name}-${name}.png`,
    fullPage: false,
    animations: 'disabled',
  });
}

export async function waitForTreeUnlocked(api: APIRequestContext, shareCode: string, timeoutMs = 40_000): Promise<void> {
  await expect
    .poll(
      async () => {
        const res = await api.get(`/api/trees/${shareCode}`);
        if (!res.ok()) return null;
        const body = (await res.json()) as { tree?: { unlocked?: boolean } };
        return body.tree?.unlocked ?? null;
      },
      { timeout: timeoutMs, intervals: [500, 750, 1000] },
    )
    .toBe(true);
}
