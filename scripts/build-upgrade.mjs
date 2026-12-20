#!/usr/bin/env node
// Build the 1.1.0 -> 1.1.1 upgrade package from the already-built full 1.1.1 release.
//
//   npm run release              # build full 1.1.1 package first
//   node scripts/build-upgrade.mjs
//
// The upgrade package is the runtime subset of the full package (no docs/screenshots,
// no docs/samples) plus upgrade.sh + UPGRADE.md. It reuses the tested install.sh
// "run again" upgrade path and preserves .env / data/.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createTarGz } from './release-tar.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
const VERSION = pkg.version;
const FROM_VERSION = '1.1.0';
if (!/^1\.1\.\d+$/.test(VERSION) || VERSION === '1.1.0') {
  throw new Error(`build-upgrade: expected package version 1.1.x (not 1.1.0), got ${VERSION}`);
}
const outDir = path.join(ROOT, 'release');
const fullArchive = path.join(outDir, `christmas-tree-${VERSION}-linux.tar.gz`);
const upgradeName = `christmas-tree-${VERSION}-upgrade-from-${FROM_VERSION}.tar.gz`;
const upgradeArchive = path.join(outDir, upgradeName);
const prefix = `christmas-tree-${VERSION}-upgrade`;
const stagingRoot = path.join(outDir, '.upgrade-staging');
const extractDir = path.join(stagingRoot, 'full');
const cleanPrefix = path.join(stagingRoot, 'clean');

function log(message) {
  console.log(message);
}
function sha256File(file) {
  return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
}
function run(cmd, args, options = {}) {
  const result = spawnSync(cmd, args, { cwd: ROOT, encoding: 'utf8', ...options });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    throw new Error(`${cmd} ${args.join(' ')} failed (${result.status}):\n${result.stderr || result.stdout || ''}`);
  }
  return result.stdout ?? '';
}

if (!fs.existsSync(fullArchive)) {
  throw new Error(`Full ${VERSION} package not found: ${fullArchive}\nRun "npm run release" first.`);
}
fs.rmSync(stagingRoot, { recursive: true, force: true });
fs.mkdirSync(extractDir, { recursive: true });
fs.mkdirSync(cleanPrefix, { recursive: true });

log(`==> 解压完整包 ${path.basename(fullArchive)}`);
run('tar', ['-xzf', fullArchive, '-C', extractDir]);
const topEntries = fs.readdirSync(extractDir).filter((name) => !name.startsWith('.'));
const fullTop = path.join(extractDir, `christmas-tree-${VERSION}`);
if (!fs.existsSync(fullTop) || topEntries.length !== 1) {
  throw new Error(`Unexpected full archive layout: ${topEntries.join(', ')}`);
}
const fullInfo = JSON.parse(fs.readFileSync(path.join(fullTop, 'BUILD-INFO.json'), 'utf8'));
log(`  ✓ 完整包版本：${fullInfo.version ?? '(unknown)'}`);

// Copy runtime subset (everything except the heavy docs assets and release-only files).
const EXCLUDE_TOP = new Set(['docs/screenshots', 'docs/samples']);
function copyTree(srcDir, dstDir, rel = '') {
  for (const entry of fs.readdirSync(srcDir, { withFileTypes: true })) {
    const relPath = rel ? `${rel}/${entry.name}` : entry.name;
    if (EXCLUDE_TOP.has(relPath)) continue;
    if (relPath === 'releases' || relPath === '.env' || relPath === 'data') continue;
    const src = path.join(srcDir, entry.name);
    const dst = path.join(dstDir, entry.name);
    if (entry.isDirectory()) {
      fs.mkdirSync(dst, { recursive: true });
      copyTree(src, dst, relPath);
    } else if (entry.isFile()) {
      fs.mkdirSync(path.dirname(dst), { recursive: true });
      fs.copyFileSync(src, dst);
      const mode = entry.name.endsWith('.sh') ? 0o755 : 0o644;
      try {
        fs.chmodSync(dst, mode);
      } catch {
        // Windows: modes are encoded by the tar writer anyway.
      }
    }
  }
}
log('==> 组装升级包内容（运行文件 + install.sh + 文档，不含截图/示例 PDF/源码）');
copyTree(fullTop, cleanPrefix);

// Upgrade-specific files.
fs.copyFileSync(path.join(ROOT, 'deploy', 'linux', 'upgrade.sh'), path.join(cleanPrefix, 'upgrade.sh'));
fs.copyFileSync(path.join(ROOT, 'deploy', 'linux', 'UPGRADE-1.1.1.md'), path.join(cleanPrefix, 'UPGRADE.md'));
try {
  fs.chmodSync(path.join(cleanPrefix, 'upgrade.sh'), 0o755);
  fs.chmodSync(path.join(cleanPrefix, 'install.sh'), 0o755);
  fs.chmodSync(path.join(cleanPrefix, 'deploy/linux/upgrade.sh'), 0o755);
  fs.chmodSync(path.join(cleanPrefix, 'deploy/linux/install.sh'), 0o755);
} catch {
  // ignored
}
const buildInfoPath = path.join(cleanPrefix, 'BUILD-INFO.json');
const buildInfo = JSON.parse(fs.readFileSync(buildInfoPath, 'utf8'));
buildInfo.packageType = 'upgrade';
buildInfo.upgradeFrom = FROM_VERSION;
buildInfo.upgradeTo = VERSION;
fs.writeFileSync(buildInfoPath, `${JSON.stringify(buildInfo, null, 2)}\n`, 'utf8');

// Syntax check upgrade.sh when bash is available (Git Bash / WSL / Linux).
const bashCheck = spawnSync('bash', ['-n', path.join(ROOT, 'deploy', 'linux', 'upgrade.sh')], { encoding: 'utf8' });
if (bashCheck.error) {
  log('  ! 未找到 bash，跳过 upgrade.sh 语法检查');
} else if (bashCheck.status !== 0) {
  throw new Error(`bash -n upgrade.sh failed:\n${bashCheck.stderr || bashCheck.stdout}`);
} else {
  log('  ✓ bash -n upgrade.sh 通过');
}

// Guard: never ship secrets/data/tests/screenshots.
for (const forbidden of ['.env', 'data', 'tests', 'docs/screenshots', 'docs/samples', 'release', '.git']) {
  if (fs.existsSync(path.join(cleanPrefix, forbidden))) throw new Error(`Upgrade staging contains forbidden path: ${forbidden}`);
}

log('==> 生成升级包 tar.gz');
fs.rmSync(upgradeArchive, { force: true });
const stats = createTarGz({
  rootDir: cleanPrefix,
  outFile: upgradeArchive,
  prefix,
  modeFor: (rel, isDir) => (isDir ? 0o755 : rel.endsWith('.sh') ? 0o755 : 0o644),
});
const archiveBytes = fs.statSync(upgradeArchive).size;
const archiveSha = sha256File(upgradeArchive);
fs.writeFileSync(`${upgradeArchive}.sha256`, `${archiveSha}  ${upgradeName}\n`, 'utf8');

// Update combined SHA256SUMS with full 1.1.0/1.1.1 + upgrade lines.
const sumsPath = path.join(outDir, 'SHA256SUMS');
const sumLines = new Map();
if (fs.existsSync(sumsPath)) {
  for (const line of fs.readFileSync(sumsPath, 'utf8').split(/\r?\n/)) {
    const match = /^([a-f0-9]{64})\s{2}(.+)$/.exec(line.trim());
    if (match) sumLines.set(match[2], match[1]);
  }
}
sumLines.set(upgradeName, archiveSha);
for (const candidate of [`christmas-tree-1.1.0-linux.tar.gz`, `christmas-tree-${VERSION}-linux.tar.gz`]) {
  const file = path.join(outDir, candidate);
  if (fs.existsSync(file)) sumLines.set(candidate, sha256File(file));
}
const ordered = [...sumLines.entries()].sort(([a], [b]) => a.localeCompare(b));
fs.writeFileSync(sumsPath, ordered.map(([name, sha]) => `${sha}  ${name}`).join('\n') + '\n', 'utf8');

// Lightweight verification of archive contents (tar -tzf).
const list = run('tar', ['-tzf', upgradeArchive]).split(/\r?\n/).filter(Boolean);
const required = [
  `${prefix}/install.sh`,
  `${prefix}/upgrade.sh`,
  `${prefix}/UPGRADE.md`,
  `${prefix}/apps/server/dist/index.js`,
  `${prefix}/apps/web/dist/index.html`,
  `${prefix}/apps/web/dist/assets/clarity-init.js`,
  `${prefix}/packages/core/dist/index.js`,
  `${prefix}/node_modules/express/package.json`,
  `${prefix}/docs/DEPLOYMENT.md`,
  `${prefix}/CHANGELOG.md`,
];
const missing = required.filter((entry) => !list.includes(entry));
const forbiddenEntries = list.filter(
  (entry) =>
    entry.startsWith(`${prefix}/docs/screenshots/`) ||
    entry.startsWith(`${prefix}/docs/samples/`) ||
    entry.startsWith(`${prefix}/apps/web/src/`) ||
    entry === `${prefix}/.env` ||
    entry.startsWith(`${prefix}/data/`),
);
if (missing.length > 0) throw new Error(`Upgrade archive missing entries: ${missing.join(', ')}`);
if (forbiddenEntries.length > 0) throw new Error(`Upgrade archive contains forbidden entries: ${forbiddenEntries.slice(0, 5).join(', ')}`);

const report = `# Christmas Tree ${VERSION} 升级包报告（${FROM_VERSION} → ${VERSION}）

- 生成时间（UTC）：${new Date().toISOString()}
- 升级包：\`${upgradeName}\`
- 大小：${archiveBytes} bytes（约 ${(archiveBytes / 1024 / 1024).toFixed(2)} MB）
- SHA-256：\`${archiveSha}\`
- 顶层目录：\`${prefix}/\`（唯一）
- 条目：${list.length} 条
- 来源完整包：\`christmas-tree-${VERSION}-linux.tar.gz\`（SHA-256 \`${sha256File(fullArchive)}\`）
- 构建命令：\`npm run release && node scripts/build-upgrade.mjs\`

## 内容

- 运行时：\`apps/web/dist\`、\`apps/server/dist\`、\`packages/core/dist\`、生产依赖 \`node_modules\`、\`scripts/start.mjs\`、\`scripts/setup.mjs\`、\`package.json\`、\`.env.example\`；
- 安装/升级：\`install.sh\`（新版，含 Clarity env 支持）、\`upgrade.sh\`、\`UPGRADE.md\`；
- 文档：\`README.md\`、\`CHANGELOG.md\`、\`docs/*.md\`（不含 \`docs/screenshots\`、\`docs/samples\`）；
- 配置模板：\`deploy/\`、\`licenses/\`、\`.nvmrc\`、\`.dev.vars.example\` 等（随完整包）。

## 已做校验

- 升级包为完整包运行子集 + upgrade.sh；不含 \`.env\`、\`data/\`、源码、测试、截图、示例 PDF、旧 release。
- 必需条目齐全（install.sh / upgrade.sh / dist / clarity-init.js / node_modules / CHANGELOG 等）。
- \`bash -n upgrade.sh\`：${bashCheck.status === 0 ? '通过' : '跳过（无 bash）'}。
- 继承完整包已验证的离线解压启动、systemd/nohup、确认码与迁移测试；**升级流程本身**在 WSL Arch Linux 上另做 1.1.0 → 1.1.1 验证（见 \`UPGRADE-VERIFICATION.md\` / 交付说明）。

## 用法

\`\`\`bash
tar -xzf ${upgradeName}
cd ${prefix}
sudo ./upgrade.sh                              # 默认 /opt/christmas-tree
sudo ./upgrade.sh --clarity-project-id <ID>    # 同时启用 Microsoft Clarity
./upgrade.sh --no-systemd --dir ~/christmas-tree
\`\`\`

升级保留 \`.env\` 与 \`data/\`；不修改管理员密码；无需数据库迁移。升级前建议先备份 \`data/\`。
`;
fs.writeFileSync(path.join(outDir, 'UPGRADE-REPORT.md'), report, 'utf8');

const line = `${archiveSha}  ${upgradeName}`;
log('');
log('✓ 升级包构建完成');
log(`  文件：${upgradeArchive}`);
log(`  大小：${(archiveBytes / 1024 / 1024).toFixed(2)} MB（${archiveBytes} bytes）`);
log(`  SHA-256：${archiveSha}`);
log(`  条目：${list.length}`);
log(`  校验文件：${upgradeArchive}.sha256、SHA256SUMS`);
log(`  报告：${path.join(outDir, 'UPGRADE-REPORT.md')}`);
log(`  ${line}`);
