import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import { normalizeClarityProjectId, parseExtraBlockedWords } from '@gift-tree/core';

/** Repository root (works from both src/ during development and dist/ after build). */
export const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');

export type NodeEnv = 'development' | 'production' | 'test';

export interface AppConfig {
  nodeEnv: NodeEnv;
  isProduction: boolean;
  port: number;
  host: string;
  dataDir: string;
  dbPath: string;
  webDistDir: string;
  publicBaseUrl: string | null;
  trustProxy: false | number | string;
  cookieSecure: boolean;
  adminUsername: string;
  adminPassword: string | null;
  extraBlockedWords: string[];
  /** Optional Microsoft Clarity project id; null disables the analytics loader. */
  clarityProjectId: string | null;
}

export function loadEnvFile(envFile?: string): void {
  const file = envFile ?? process.env.ENV_FILE ?? path.join(REPO_ROOT, '.env');
  dotenv.config({ path: file, quiet: true });
}

function parseNodeEnv(raw: string | undefined): NodeEnv {
  if (raw === 'production' || raw === 'test') return raw;
  return 'development';
}

function parseTrustProxy(raw: string | undefined): false | number | string {
  const value = raw?.trim();
  if (!value || value === '0' || value.toLowerCase() === 'false') return false;
  if (value === '1' || value.toLowerCase() === 'true') return 1;
  if (/^\d+$/.test(value)) return Number.parseInt(value, 10);
  return value;
}

function parseBoolean(raw: string | undefined): boolean | null {
  if (raw === undefined || raw.trim() === '') return null;
  return ['1', 'true', 'yes', 'on'].includes(raw.trim().toLowerCase());
}

export function getConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const nodeEnv = parseNodeEnv(env.NODE_ENV);
  const isProduction = nodeEnv === 'production';

  const portRaw = env.PORT ?? '8787';
  const port = Number.parseInt(portRaw, 10);
  if (!Number.isFinite(port) || port < 1 || port > 65535) {
    throw new Error(`PORT 配置无效：${portRaw}（应为 1–65535 的整数）`);
  }

  const dataDir = path.resolve(REPO_ROOT, env.DATA_DIR?.trim() || 'data');

  let publicBaseUrl: string | null = null;
  const rawBaseUrl = env.PUBLIC_BASE_URL?.trim();
  if (rawBaseUrl) {
    let parsed: URL;
    try {
      parsed = new URL(rawBaseUrl);
    } catch {
      throw new Error(`PUBLIC_BASE_URL 配置无效：${rawBaseUrl}`);
    }
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      throw new Error('PUBLIC_BASE_URL 必须以 http:// 或 https:// 开头');
    }
    publicBaseUrl = parsed.toString().replace(/\/+$/, '');
  }

  const cookieSecureEnv = parseBoolean(env.COOKIE_SECURE);
  const adminUsername = env.ADMIN_USERNAME?.trim() || 'admin';
  const adminPassword = env.ADMIN_PASSWORD ? env.ADMIN_PASSWORD : null;

  return {
    nodeEnv,
    isProduction,
    port,
    host: env.HOST?.trim() || '0.0.0.0',
    dataDir,
    dbPath: path.join(dataDir, 'tree.sqlite'),
    webDistDir: path.join(REPO_ROOT, 'apps', 'web', 'dist'),
    publicBaseUrl,
    trustProxy: parseTrustProxy(env.TRUST_PROXY),
    cookieSecure: cookieSecureEnv === null ? isProduction : cookieSecureEnv,
    adminUsername,
    adminPassword,
    extraBlockedWords: parseExtraBlockedWords(env.BLOCKED_WORDS),
    clarityProjectId: normalizeClarityProjectId(env.CLARITY_PROJECT_ID),
  };
}
