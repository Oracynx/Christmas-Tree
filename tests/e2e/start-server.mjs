#!/usr/bin/env node
// Starts the production server on a throwaway data directory for Playwright.
// Requires `npm run build` to have produced apps/web/dist and apps/server/dist.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const port = process.env.E2E_PORT || '8877';
const dataDir = path.join(root, 'test-results', 'e2e-data');

fs.rmSync(dataDir, { recursive: true, force: true });
fs.mkdirSync(dataDir, { recursive: true });

process.env.NODE_ENV = 'production';
process.env.ENV_FILE = path.join(root, 'test-results', 'e2e-no-env-file');
process.env.HOST = '127.0.0.1';
process.env.PORT = port;
process.env.DATA_DIR = dataDir;
process.env.ADMIN_USERNAME = process.env.E2E_ADMIN_USERNAME || 'admin';
process.env.ADMIN_PASSWORD = process.env.E2E_ADMIN_PASSWORD || 'Admin-2026-e2e';
process.env.COOKIE_SECURE = 'false';
process.env.TRUST_PROXY = '0';
process.env.PUBLIC_BASE_URL = `http://127.0.0.1:${port}`;
process.env.BLOCKED_WORDS = '测试违禁词';

await import('../../apps/server/dist/index.js');
