import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import request from 'supertest';
import type { Express } from 'express';
import { createApp } from '../app.js';
import { ensureAdmin } from '../auth.js';
import { getConfig, type AppConfig } from '../config.js';
import { closeDatabase, openDatabase } from '../db.js';

export const ADMIN = { username: 'admin', password: 'Admin-2026-test' };
export const DEFAULT_PASSWORD = 'Passw0rd!';

export interface TestContext {
  dir: string;
  db: DatabaseSync;
  config: AppConfig;
  app: Express;
  cleanup: () => void;
}

export async function createTestContext(overrides: Record<string, string> = {}): Promise<TestContext> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gift-tree-test-'));
  const env: NodeJS.ProcessEnv = {
    NODE_ENV: 'test',
    PORT: '8787',
    DATA_DIR: dir,
    ADMIN_USERNAME: ADMIN.username,
    ADMIN_PASSWORD: ADMIN.password,
    COOKIE_SECURE: 'false',
    TRUST_PROXY: '0',
    ...overrides,
  };
  const config = getConfig(env);
  const db = openDatabase(config.dbPath);
  await ensureAdmin(db, config, new Date());
  const app = createApp({ db, config, serveStatic: false });
  return {
    dir,
    db,
    config,
    app,
    cleanup: () => {
      closeDatabase(db);
      fs.rmSync(dir, { recursive: true, force: true });
    },
  };
}

export type Agent = ReturnType<typeof request.agent>;

export function newAgent(app: Express): Agent {
  return request.agent(app);
}

export async function registerUser(
  ctx: TestContext,
  username: string,
  password = DEFAULT_PASSWORD,
): Promise<{ agent: Agent; username: string; password: string; userId: string }> {
  const agent = newAgent(ctx.app);
  const res = await agent.post('/api/auth/register').send({ username, password });
  if (res.status !== 201) {
    throw new Error(`register ${username} failed: ${res.status} ${JSON.stringify(res.body)}`);
  }
  return { agent, username, password, userId: res.body.user.id };
}

export async function loginUser(ctx: TestContext, username: string, password: string): Promise<Agent> {
  const agent = newAgent(ctx.app);
  const res = await agent.post('/api/auth/login').send({ username, password });
  if (res.status !== 200) {
    throw new Error(`login ${username} failed: ${res.status} ${JSON.stringify(res.body)}`);
  }
  return agent;
}

export async function loginAdmin(ctx: TestContext): Promise<Agent> {
  return loginUser(ctx, ADMIN.username, ADMIN.password);
}

export async function createTreeFor(
  ctx: TestContext,
  agent: Agent,
  options: { title?: string; unlockInMs?: number; shareCode?: string } = {},
): Promise<string> {
  const unlockAt = new Date(Date.now() + (options.unlockInMs ?? 10 * 60 * 1000)).toISOString();
  const res = await agent.post('/api/trees').send({ title: options.title ?? '测试圣诞树', unlockAt });
  if (res.status !== 201) {
    throw new Error(`create tree failed: ${res.status} ${JSON.stringify(res.body)}`);
  }
  const shareCode: string = res.body.tree.shareCode;
  if (options.shareCode) {
    ctx.db.prepare('UPDATE trees SET share_code = ? WHERE share_code = ?').run(options.shareCode, shareCode);
    return options.shareCode;
  }
  return shareCode;
}

export function unlockTree(ctx: TestContext, shareCode: string): void {
  const past = new Date(Date.now() - 1000).toISOString();
  ctx.db.prepare('UPDATE trees SET unlock_at = ? WHERE share_code = ?').run(past, shareCode);
}

export function shiftMessageTimes(ctx: TestContext, treeShareCode: string, secondsAgo: number): void {
  const time = new Date(Date.now() - secondsAgo * 1000).toISOString();
  ctx.db
    .prepare('UPDATE messages SET created_at = ? WHERE tree_id = (SELECT id FROM trees WHERE share_code = ?)')
    .run(time, treeShareCode);
}

export async function sendWish(
  ctx: TestContext,
  agent: Agent,
  shareCode: string,
  options: {
    content?: string;
    anonymous?: boolean;
    nickname?: string;
    clientRequestId?: string;
  } = {},
) {
  const body: Record<string, unknown> = {
    content: options.content ?? '圣诞快乐，愿你被温柔以待。',
    anonymous: options.anonymous ?? false,
    clientRequestId: options.clientRequestId ?? crypto.randomUUID(),
  };
  if (!body.anonymous) body.nickname = options.nickname ?? '测试访客';
  return agent.post(`/api/trees/${shareCode}/messages`).send(body);
}

export function json(res: { body: unknown }): string {
  return JSON.stringify(res.body);
}
