#!/usr/bin/env node
// Generates a ready-to-run .env with a strong random admin password.
// Run: npm run setup [-- --force] [-- --admin-password <value>]
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const envPath = path.join(root, '.env');

const args = process.argv.slice(2);
const force = args.includes('--force');
const pwdIndex = args.indexOf('--admin-password');
const providedPassword = pwdIndex >= 0 ? args[pwdIndex + 1] : undefined;

function fail(message) {
  console.error(`\n[setup] ${message}\n`);
  process.exit(1);
}

function generatePassword(length = 18) {
  const letters = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz';
  const digits = '23456789';
  const all = letters + digits;
  for (let attempt = 0; attempt < 20; attempt += 1) {
    const bytes = crypto.randomBytes(length);
    let out = '';
    for (let i = 0; i < length; i += 1) out += all[bytes[i] % all.length];
    if (/[A-Za-z]/.test(out) && /\d/.test(out)) return out;
  }
  return `Ct${crypto.randomBytes(9).toString('base64url')}7`;
}

function validatePassword(password) {
  if (typeof password !== 'string' || /\s/.test(password)) return '密码不能包含空格';
  const chars = Array.from(password).length;
  if (chars < 8 || chars > 72) return '密码长度需为 8–72 位';
  if (!/[A-Za-z]/.test(password) || !/\d/.test(password)) return '密码需同时包含字母和数字';
  return null;
}

if (fs.existsSync(envPath) && !force) {
  console.log('\n已存在 .env，未做修改。');
  console.log('  · 如需查看/修改配置，直接编辑 .env；');
  console.log('  · 如需重新生成（会覆盖现有配置），运行：npm run setup -- --force\n');
  process.exit(0);
}

let adminPassword;
if (providedPassword !== undefined) {
  const problem = validatePassword(providedPassword);
  if (problem) fail(`--admin-password 不符合要求：${problem}`);
  adminPassword = providedPassword;
} else {
  adminPassword = generatePassword();
}

const content = `# Christmas Tree 运行配置（由 npm run setup 生成）
# 请勿把本文件提交到版本库。更多说明见 docs/DEPLOYMENT.md。

NODE_ENV=production

# 服务监听地址：直接对外可用 0.0.0.0；仅通过本机 Nginx/Caddy 反代时建议 127.0.0.1
HOST=0.0.0.0
PORT=8787

# 对外访问地址（含协议，末尾不要加斜杠）。用于分享链接 / 社交预览；上线后请改成你的 HTTPS 域名。
PUBLIC_BASE_URL=

# SQLite 数据目录（相对于项目根目录，或填写绝对路径）；请确保该目录持久化并定期备份。
DATA_DIR=./data

# 首次启动时自动创建的管理员。已有管理员时不会覆盖密码；忘记密码可用 npm run admin:reset。
ADMIN_USERNAME=admin
ADMIN_PASSWORD=${adminPassword}

# Cookie 只在 HTTPS 下发送。使用 HTTPS 反代时保持 true；仅本机 http 测试时改为 false。
COOKIE_SECURE=true

# 通过 Nginx / Caddy 等反向代理提供 HTTPS 时设为 1（用于识别真实客户端 IP 与协议）。
# 直接暴露 Node 端口时保持 0。
TRUST_PROXY=0

# 可选：追加本地内容过滤词（逗号分隔）。留空即可。
BLOCKED_WORDS=

# 可选：Microsoft Clarity 项目 ID（clarity.microsoft.com；通常 10 位字母数字）。
# 留空 = 不加载 Clarity、不向 Microsoft 发送数据。设置后 /admin 仍不录制，
# 身份确认码/账号设置/拆信/祝福册/导出弹层已屏蔽；请阅读 docs/SECURITY.md 的隐私说明。
CLARITY_PROJECT_ID=
`;

fs.writeFileSync(envPath, content, { encoding: 'utf8', mode: 0o600 });
try {
  fs.chmodSync(envPath, 0o600);
} catch {
  // Windows may not support POSIX modes; ignore.
}

console.log('\n✓ 已生成 .env');
console.log('────────────────────────────────────────────');
console.log(`  管理员用户名：admin`);
console.log(`  管理员密码：  ${adminPassword}`);
console.log('────────────────────────────────────────────');
console.log('请妥善保存以上密码，并尽快在登录后通过「账号设置」修改。');
console.log('上线前请：');
console.log('  1. 编辑 .env，把 PUBLIC_BASE_URL 设为你的 HTTPS 域名；');
console.log('  2. 若使用 Nginx/Caddy 反代，设 TRUST_PROXY=1 并保持 COOKIE_SECURE=true；');
console.log('  3. 运行 npm run build && npm start，或使用 Linux 一键发布包（release/*.tar.gz + install.sh，见 docs/DEPLOYMENT.md）。');
console.log('');
