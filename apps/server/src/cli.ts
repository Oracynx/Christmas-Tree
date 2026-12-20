import fs from 'node:fs';
import path from 'node:path';
import {
  AppError,
  parseUsername,
  validatePassword,
} from '@gift-tree/core';
import { allocateRecoveryCode, hashPassword } from './auth.js';
import { getConfig, loadEnvFile } from './config.js';
import { closeDatabase, openDatabase } from './db.js';
import { findUserByUsernameKey } from './queries.js';
import { newId } from './model.js';

function parseArgs(argv: string[]): Record<string, string | true> {
  const args: Record<string, string | true> = {};
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (!token || !token.startsWith('--')) continue;
    const key = token.slice(2);
    const next = argv[i + 1];
    if (next && !next.startsWith('--')) {
      args[key] = next;
      i += 1;
    } else {
      args[key] = true;
    }
  }
  return args;
}

function usage(): void {
  console.log(`Christmas Tree CLI

用法：
  node apps/server/dist/cli.js reset-admin --username <用户名> --password-stdin
      创建管理员、重置管理员密码并提升为管理员；会注销该账号全部会话。
      推荐用 --password-stdin 从标准输入读取密码（避免密码出现在 shell 历史/进程列表），
      或在环境中设置 ADMIN_PASSWORD；也支持 --password <密码>（不推荐）。

  node apps/server/dist/cli.js backup [--out <文件路径>]
      在线生成 SQLite 一致性备份（VACUUM INTO），默认写入 data/backups/。

  node apps/server/dist/cli.js --help
`);
}

async function resetAdmin(args: Record<string, string | true>): Promise<void> {
  const config = getConfig();
  const db = openDatabase(config.dbPath);
  try {
    const rawUsername = typeof args.username === 'string' ? args.username : config.adminUsername;
    let rawPassword: string | null | undefined;
    if (args['password-stdin'] === true) {
      rawPassword = fs.readFileSync(0, 'utf8').replace(/\r?\n$/, '');
    } else if (typeof args.password === 'string') {
      rawPassword = args.password;
    } else {
      rawPassword = config.adminPassword;
    }
    if (!rawPassword) {
      throw new Error('请通过 --password-stdin、环境变量 ADMIN_PASSWORD 或 --password <密码> 提供管理员密码');
    }
    let parsed;
    try {
      parsed = parseUsername(rawUsername);
    } catch (error) {
      throw new Error(error instanceof AppError ? error.message : '管理员用户名无效');
    }
    let password: string;
    try {
      password = validatePassword(rawPassword, { usernameKey: parsed.usernameKey });
    } catch (error) {
      throw new Error(error instanceof AppError ? error.message : '管理员密码不符合要求');
    }
    const hash = await hashPassword(password);
    const now = new Date().toISOString();
    const existing = findUserByUsernameKey(db, parsed.usernameKey);
    if (existing) {
      db.prepare("UPDATE users SET password_hash = ?, role = 'admin', status = 'active' WHERE id = ?").run(hash, existing.id);
      db.prepare('DELETE FROM sessions WHERE user_id = ?').run(existing.id);
      console.log(`已重置管理员「${existing.username}」的密码，并注销该账号全部会话。`);
    } else {
      const id = newId('u', 9);
      const recoveryCode = allocateRecoveryCode(db);
      db.prepare(
        "INSERT INTO users (id, username, username_key, password_hash, role, status, created_at, last_login_at, recovery_code) VALUES (?, ?, ?, ?, 'admin', 'active', ?, NULL, ?)",
      ).run(id, parsed.username, parsed.usernameKey, hash, now, recoveryCode);
      console.log(`已创建管理员「${parsed.username}」。`);
    }
    console.log('请使用新密码登录 /admin。');
  } finally {
    closeDatabase(db);
  }
}

function backup(args: Record<string, string | true>): void {
  const config = getConfig();
  if (!fs.existsSync(config.dbPath)) {
    throw new Error(`数据库不存在：${config.dbPath}`);
  }
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const defaultOut = path.join(config.dataDir, 'backups', `tree-${stamp}.sqlite`);
  const out = path.resolve(config.dataDir, typeof args.out === 'string' ? args.out : defaultOut);
  fs.mkdirSync(path.dirname(out), { recursive: true, mode: 0o700 });
  if (fs.existsSync(out)) {
    throw new Error(`备份目标已存在：${out}`);
  }
  const db = openDatabase(config.dbPath);
  try {
    db.exec(`VACUUM INTO '${out.replace(/'/g, "''")}'`);
    try {
      fs.chmodSync(out, 0o600);
    } catch {
      // Windows / non-POSIX filesystems: best effort only.
    }
    console.log(`备份完成：${out}（包含全部留言与账号哈希，请按敏感数据保护）`);
  } finally {
    closeDatabase(db);
  }
}

async function main(): Promise<void> {
  loadEnvFile();
  const [command, ...rest] = process.argv.slice(2);
  if (!command || command === '--help' || command === '-h' || command === 'help') {
    usage();
    return;
  }
  const args = parseArgs(rest);
  if (command === 'reset-admin') {
    await resetAdmin(args);
    return;
  }
  if (command === 'backup') {
    backup(args);
    return;
  }
  usage();
  throw new Error(`未知命令：${command}`);
}

main().catch((error: unknown) => {
  console.error(`\n[fatal] ${error instanceof Error ? error.message : String(error)}`);
  process.exit(1);
});
