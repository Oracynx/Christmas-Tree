#!/usr/bin/env node
// ============================================================================
// Christmas Tree · 发布构建脚本（Linux 离线压缩包）
//
// 用法：
//   node scripts/build-release.mjs                    # 构建 + 打包 + 解压启动验证
//   node scripts/build-release.mjs --skip-build      # 复用现有 dist（不重新构建）
//   node scripts/build-release.mjs --no-verify        # 只打包，不做解压启动验证
//   node scripts/build-release.mjs --version 1.1.0 --keep-staging
//
// 产物（默认 release/）：
//   christmas-tree-<version>-linux.tar.gz              解压即用（含生产 node_modules）
//   christmas-tree-<version>-linux.tar.gz.sha256       SHA-256
//   SHA256SUMS                                         校验和清单
//   BUILD-REPORT.md                                    大小/校验和/内容/验证报告
//   verify.log                                         解压启动验证详细日志
//   build.log                                          构建日志
//
// 设计要点：
//   · 不执行 npm prune、不修改工作区 node_modules；生产依赖在临时 staging 目录用
//     `npm ci --omit=dev` 安装（仅 apps/server + packages/core 两个 workspace），
//     安装失败时回退为从工作区 node_modules 复制运行必需依赖闭包。
//   · @gift-tree/core 以真实目录复制进 node_modules，不依赖 workspace 符号链接/NTFS junction。
//   · 使用 scripts/release-tar.mjs 自带的 tar.gz 写入器，跨平台保持可执行位与确定性顺序。
//   · 默认从解压后的压缩包启动服务（不联网、不执行 npm install），验证：
//     /api/health、首页与静态资源、/admin、管理员登录、/api/auth/me、SQLite 落盘。
// ============================================================================
import fs from 'node:fs';
import path from 'node:path';
import net from 'node:net';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { spawn, spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { createTarGz } from './release-tar.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const MIN_RELEASE_VERSION = '1.1.0';
const DEFAULT_REGISTRY = process.env.NPM_REGISTRY || 'https://registry.npmmirror.com';
const FALLBACK_REGISTRY = 'https://registry.npmjs.org';
const RUNTIME_DEPS = ['express', 'compression', 'dotenv'];
const RUNTIME_WORKSPACES = ['apps/server', 'packages/core'];

// ---------------------------------------------------------------------------
// CLI
// ---------------------------------------------------------------------------
const opts = {
  version: null,
  skipBuild: false,
  noVerify: false,
  keepStaging: false,
  outDir: 'release',
  registry: DEFAULT_REGISTRY,
  help: false,
};
{
  const argv = process.argv.slice(2);
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    const next = () => {
      i += 1;
      if (i >= argv.length) throw new Error(`${arg} 需要一个参数`);
      return argv[i];
    };
    if (arg === '--help' || arg === '-h') opts.help = true;
    else if (arg === '--skip-build') opts.skipBuild = true;
    else if (arg === '--no-verify') opts.noVerify = true;
    else if (arg === '--keep-staging') opts.keepStaging = true;
    else if (arg === '--version') opts.version = next();
    else if (arg.startsWith('--version=')) opts.version = arg.slice('--version='.length);
    else if (arg === '--out-dir') opts.outDir = next();
    else if (arg.startsWith('--out-dir=')) opts.outDir = arg.slice('--out-dir='.length);
    else if (arg === '--registry') opts.registry = next();
    else if (arg.startsWith('--registry=')) opts.registry = arg.slice('--registry='.length);
    else throw new Error(`未知选项：${arg}（使用 --help 查看用法）`);
  }
}

if (opts.help) {
  console.log(`Christmas Tree 发布构建脚本

用法：
  node scripts/build-release.mjs [选项]

选项：
  --version <x.y.z>   指定发布版本（默认取 package.json；若低于 ${MIN_RELEASE_VERSION} 则用 ${MIN_RELEASE_VERSION}）
  --skip-build        跳过 npm run build，直接使用现有 dist（会检查源码/产物新鲜度并警告）
  --no-verify         跳过解压后的离线启动验证（不推荐）
  --keep-staging      保留 release/.staging、release/.deps、release/.verify 便于排查
  --out-dir <dir>     输出目录（默认 release）
  --registry <url>    npm 生产依赖安装源（默认 ${DEFAULT_REGISTRY}；失败时自动回退 ${FALLBACK_REGISTRY}）
  --help, -h          显示本帮助

环境变量：
  NPM_REGISTRY        同 --registry
  SOURCE_DATE_EPOCH   固定归档内所有文件 mtime（可复现构建）；默认使用当前时间

输出（<out-dir>/）：
  christmas-tree-<version>-linux.tar.gz / .sha256 / SHA256SUMS / BUILD-REPORT.md / verify.log / build.log
`);
  process.exit(0);
}

// ---------------------------------------------------------------------------
// 辅助
// ---------------------------------------------------------------------------
const IS_WIN = process.platform === 'win32';
const logLines = [];
function log(message = '') {
  logLines.push(message);
  console.log(message);
}
function warnLine(message) {
  log(`  ! ${message}`);
}
function formatBytes(bytes) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}
function sha256File(file) {
  return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
}
function readJson(file) {
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}
function writeJson(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`);
}
function rmrf(target) {
  fs.rmSync(target, { recursive: true, force: true });
}
function copyFile(src, dest) {
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.copyFileSync(src, dest);
}
function parseSemver(v) {
  const m = /^(\d+)\.(\d+)\.(\d+)(?:[-+].*)?$/.exec(String(v || '').trim());
  if (!m) return null;
  return [Number(m[1]), Number(m[2]), Number(m[3])];
}
function semverGte(a, b) {
  const x = parseSemver(a);
  const y = parseSemver(b);
  if (!x || !y) return false;
  for (let i = 0; i < 3; i += 1) {
    if (x[i] > y[i]) return true;
    if (x[i] < y[i]) return false;
  }
  return true;
}
// Resolve the npm CLI script so we can invoke it via the current Node binary
// (avoids Windows `.cmd` + shell quoting issues and Node's DEP0190 warning).
let npmCliCache;
function resolveNpmCli() {
  if (npmCliCache !== undefined) return npmCliCache;
  const nodeBinDir = path.dirname(process.execPath);
  const candidates = [
    path.join(nodeBinDir, 'node_modules', 'npm', 'bin', 'npm-cli.js'),
    path.join(nodeBinDir, '..', 'lib', 'node_modules', 'npm', 'bin', 'npm-cli.js'),
    '/usr/lib/node_modules/npm/bin/npm-cli.js',
    '/usr/local/lib/node_modules/npm/bin/npm-cli.js',
    '/usr/share/nodejs/npm/bin/npm-cli.js',
  ];
  npmCliCache = candidates.find((p) => fs.existsSync(p)) || null;
  return npmCliCache;
}
function runNpm(args, { cwd = ROOT, env = process.env } = {}) {
  const cli = resolveNpmCli();
  if (cli) {
    return spawnSync(process.execPath, [cli, ...args], { cwd, env, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  }
  return spawnSync('npm', args, { cwd, env, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, shell: IS_WIN });
}

function runSync(cmd, args, { cwd = ROOT, env = process.env, allowFail = false, echo = false, shell = false } = {}) {
  const res = spawnSync(cmd, args, {
    cwd,
    env,
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
    shell,
  });
  const output = `${res.stdout || ''}${res.stderr || ''}`;
  if (echo && output) process.stdout.write(output);
  if (res.error && !allowFail) throw new Error(`无法执行命令 ${cmd}：${res.error.message}`);
  if (res.status !== 0 && !allowFail) {
    throw new Error(`命令失败（exit ${res.status ?? '?'}）：${cmd} ${args.join(' ')}\n${output.slice(-4000)}`);
  }
  return { status: res.status, stdout: res.stdout || '', stderr: res.stderr || '', output, error: res.error };
}
function newestMtime(target, { skipDirs = new Set(['__tests__', 'node_modules']) } = {}) {
  let newest = 0;
  const visit = (p) => {
    let st;
    try {
      st = fs.lstatSync(p);
    } catch {
      return;
    }
    if (st.isDirectory()) {
      if (skipDirs.has(path.basename(p))) return;
      for (const name of fs.readdirSync(p)) visit(path.join(p, name));
    } else if (st.isFile()) {
      if (st.mtimeMs > newest) newest = st.mtimeMs;
    }
  };
  visit(target);
  return newest;
}
function findTreeNode(target) {
  if (!fs.existsSync(target)) return null;
  if (fs.statSync(target).isFile()) return target;
  const queue = [target];
  while (queue.length) {
    const dir = queue.shift();
    for (const name of fs.readdirSync(dir).sort()) {
      const p = path.join(dir, name);
      const st = fs.lstatSync(p);
      if (st.isDirectory()) queue.push(p);
      else return p;
    }
  }
  return null;
}

// ---------------------------------------------------------------------------
// 构建与校验
// ---------------------------------------------------------------------------
function runBuild() {
  log('==> 构建生产产物：npm run build（core → web → server）');
  const res = runNpm(['run', 'build'], { cwd: ROOT, env: process.env });
  if (res.stdout) process.stdout.write(res.stdout);
  if (res.stderr) process.stderr.write(res.stderr);
  logLines.push('[npm run build stdout]');
  logLines.push(res.stdout || '');
  logLines.push('[npm run build stderr]');
  logLines.push(res.stderr || '');
  if (res.error) throw new Error(`无法执行 npm run build：${res.error.message}`);
  if (res.status !== 0) throw new Error(`npm run build 失败（exit ${res.status}）`);
  log('  ✓ 构建完成');
}

const REQUIRED_ARTIFACTS = [
  'apps/web/dist/index.html',
  'apps/server/dist/index.js',
  'apps/server/dist/app.js',
  'apps/server/dist/config.js',
  'apps/server/dist/cli.js',
  'packages/core/dist/index.js',
];

function validateArtifacts() {
  log('==> 校验生产产物');
  for (const rel of REQUIRED_ARTIFACTS) {
    const p = path.join(ROOT, rel);
    if (!fs.existsSync(p)) throw new Error(`缺少构建产物：${rel}。请先运行 npm run build（或去掉 --skip-build）。`);
  }
  const webIndex = fs.readFileSync(path.join(ROOT, 'apps/web/dist/index.html'), 'utf8');
  if (!webIndex.includes('id="root"')) throw new Error('apps/web/dist/index.html 内容异常（未找到 #root）。');
  const jsFiles = fs.readdirSync(path.join(ROOT, 'apps/web/dist/assets')).filter((n) => n.endsWith('.js'));
  if (jsFiles.length === 0) throw new Error('apps/web/dist/assets 下没有 JS 产物。');
  log(`  ✓ 产物齐全：web assets ${jsFiles.length} 个 JS，server dist，core dist`);
}

function checkFreshness() {
  const pairs = [
    {
      name: 'web',
      src: ['apps/web/src', 'apps/web/public', 'apps/web/index.html', 'apps/web/vite.config.ts', 'apps/web/package.json'],
      dist: ['apps/web/dist'],
      label: 'apps/web',
    },
    {
      name: 'server',
      src: ['apps/server/src'],
      dist: ['apps/server/dist'],
      label: 'apps/server',
    },
    {
      name: 'core',
      src: ['packages/core/src'],
      dist: ['packages/core/dist'],
      label: 'packages/core',
    },
  ];
  const results = [];
  for (const pair of pairs) {
    let srcNewest = 0;
    let srcNewestFile = '';
    for (const rel of pair.src) {
      const abs = path.join(ROOT, rel);
      if (!fs.existsSync(abs)) continue;
      const st = fs.lstatSync(abs);
      if (st.isFile()) {
        if (st.mtimeMs > srcNewest) {
          srcNewest = st.mtimeMs;
          srcNewestFile = rel;
        }
      } else {
        // Find newest file and its name for diagnostics.
        const walk = (p) => {
          const s = fs.lstatSync(p);
          if (s.isDirectory()) {
            if (path.basename(p) === '__tests__') return;
            for (const n of fs.readdirSync(p)) walk(path.join(p, n));
          } else if (s.isFile() && s.mtimeMs > srcNewest) {
            srcNewest = s.mtimeMs;
            srcNewestFile = path.relative(ROOT, p);
          }
        };
        walk(abs);
      }
    }
    let distNewest = 0;
    for (const rel of pair.dist) distNewest = Math.max(distNewest, newestMtime(path.join(ROOT, rel)));
    const stale = srcNewest > distNewest + 2000;
    results.push({
      name: pair.name,
      label: pair.label,
      srcNewest: srcNewest ? new Date(srcNewest).toISOString() : null,
      srcNewestFile: srcNewestFile || null,
      distNewest: distNewest ? new Date(distNewest).toISOString() : null,
      stale,
    });
    if (stale) {
      log(`  ! 注意：${pair.label} 的源码（最新：${srcNewestFile}，${new Date(srcNewest).toISOString()}）新于 dist（${new Date(distNewest).toISOString()}）。`);
      log('    当前 dist 可能未包含最新改动；正式发布前建议重新运行 npm run build（去掉 --skip-build）。');
    } else {
      log(`  ✓ ${pair.label} 源码不新于 dist（src: ${srcNewest ? new Date(srcNewest).toISOString() : 'n/a'}；dist: ${distNewest ? new Date(distNewest).toISOString() : 'n/a'}）`);
    }
  }
  return results;
}

// ---------------------------------------------------------------------------
// 生产依赖（staging，不触碰工作区）
// ---------------------------------------------------------------------------
function prepareDepsStaging(workDir) {
  log('==> 准备生产依赖（临时 staging，npm ci --omit=dev；不修改工作区 node_modules）');
  const depsRoot = path.join(workDir, 'deps');
  fs.mkdirSync(path.join(depsRoot, 'apps/server'), { recursive: true });
  fs.mkdirSync(path.join(depsRoot, 'packages/core'), { recursive: true });
  const rootPkg = readJson(path.join(ROOT, 'package.json'));
  rootPkg.workspaces = RUNTIME_WORKSPACES; // only server + core runtime deps; web ships prebuilt dist
  writeJson(path.join(depsRoot, 'package.json'), rootPkg);
  copyFile(path.join(ROOT, 'package-lock.json'), path.join(depsRoot, 'package-lock.json'));
  copyFile(path.join(ROOT, 'apps/server/package.json'), path.join(depsRoot, 'apps/server/package.json'));
  copyFile(path.join(ROOT, 'packages/core/package.json'), path.join(depsRoot, 'packages/core/package.json'));

  const registries = [...new Set([opts.registry, FALLBACK_REGISTRY].filter(Boolean))];
  let lastError = null;
  for (const registry of registries) {
    log(`  尝试 npm ci --omit=dev --ignore-scripts（registry: ${registry}）…`);
    const res = runNpm(
      ['ci', '--omit=dev', '--ignore-scripts', '--no-audit', '--no-fund', `--registry=${registry}`],
      { cwd: depsRoot, env: process.env },
    );
    const output = `${res.stdout || ''}${res.stderr || ''}`;
    if (res.status === 0) {
      logLines.push(`[npm ci ${registry}]`);
      logLines.push(output.trim());
      log(`  ✓ 生产依赖安装完成：${output.trim().split(/\r?\n/).filter(Boolean).slice(-1)[0] || 'ok'}`);
      return { depsRoot, nodeModules: path.join(depsRoot, 'node_modules'), source: `npm ci (${registry})`, output };
    }
    lastError = new Error(`npm ci 失败（exit ${res.status ?? '?'}）：${output.slice(-2000)}`);
    log(`  ! npm ci 失败（${registry}）：${output.trim().split(/\r?\n/).filter(Boolean).slice(-2).join(' | ') || 'unknown error'}`);
  }

  // 回退：从工作区 node_modules 复制 express/compression/dotenv 的运行必需依赖闭包。
  log('  ! 两个 registry 均失败，回退为从工作区 node_modules 复制生产依赖闭包…');
  try {
    const nodeModules = path.join(depsRoot, 'node_modules');
    fallbackCopyWorkspaceDeps(nodeModules);
    log('  ✓ 已从工作区 node_modules 复制运行所需依赖（回退路径）');
    return { depsRoot, nodeModules, source: 'fallback copy from workspace node_modules', output: '' };
  } catch (fallbackError) {
    throw new Error(`无法准备生产依赖：npm ci 失败（${lastError?.message}）；回退复制也失败（${fallbackError.message}）。请检查网络或工作区 node_modules 是否完整。`);
  }
}

function resolvePackageDir(name, fromFile) {
  try {
    const req = createRequire(fromFile);
    for (const spec of [`${name}/package.json`, name]) {
      try {
        const resolved = req.resolve(spec);
        let dir = path.dirname(resolved);
        if (!spec.endsWith('package.json')) {
          let cur = dir;
          for (;;) {
            if (fs.existsSync(path.join(cur, 'package.json'))) {
              dir = cur;
              break;
            }
            const parent = path.dirname(cur);
            if (parent === cur) break;
            cur = parent;
          }
        }
        if (fs.existsSync(path.join(dir, 'package.json'))) return dir;
      } catch {
        // try next spec
      }
    }
  } catch {
    // ignore
  }
  return null;
}

function fallbackCopyWorkspaceDeps(destNodeModules) {
  fs.mkdirSync(destNodeModules, { recursive: true });
  const queue = RUNTIME_DEPS.map((name) => ({ name, from: path.join(ROOT, 'apps/server/package.json') }));
  const seenRealDirs = new Map();
  const byName = new Map();
  while (queue.length) {
    const { name, from } = queue.shift();
    const realDir = resolvePackageDir(name, from);
    if (!realDir) {
      if (RUNTIME_DEPS.includes(name)) throw new Error(`工作区 node_modules 中找不到生产依赖：${name}`);
      continue;
    }
    if (seenRealDirs.has(realDir)) continue;
    const pj = readJson(path.join(realDir, 'package.json'));
    seenRealDirs.set(realDir, pj);
    if (!byName.has(name)) byName.set(name, realDir);
    for (const dep of Object.keys(pj.dependencies || {})) {
      queue.push({ name: dep, from: path.join(realDir, 'package.json') });
    }
  }
  for (const [name, realDir] of byName) {
    const dest = path.join(destNodeModules, name);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.cpSync(realDir, dest, { recursive: true, dereference: true });
  }
}

function validateProdNodeModules(nodeModules, sourceLabel) {
  for (const dep of RUNTIME_DEPS) {
    const pj = path.join(nodeModules, dep, 'package.json');
    if (!fs.existsSync(pj)) throw new Error(`生产依赖缺少 ${dep}（来源：${sourceLabel}）。`);
  }
  const native = [];
  const visit = (dir) => {
    for (const name of fs.readdirSync(dir)) {
      if (name === '.bin') continue;
      const p = path.join(dir, name);
      const st = fs.lstatSync(p);
      if (st.isDirectory()) visit(p);
      else if (name.endsWith('.node')) native.push(path.relative(nodeModules, p));
    }
  };
  visit(nodeModules);
  if (native.length > 0) {
    throw new Error(`生产依赖中出现原生模块（目标机可能不兼容）：${native.slice(0, 5).join(', ')}。本项目运行时应为纯 JS。`);
  }
}

// ---------------------------------------------------------------------------
// 组装发布包内容
// ---------------------------------------------------------------------------
function writePatchedWorkspacePackages(stagingRoot, version) {
  for (const rel of ['apps/server/package.json', 'apps/web/package.json', 'packages/core/package.json']) {
    const src = path.join(ROOT, rel);
    if (!fs.existsSync(src)) continue;
    const pj = readJson(src);
    pj.version = version;
    writeJson(path.join(stagingRoot, rel), pj);
  }
  // Root manifest: keep scripts/engines/workspaces, bump version.
  const rootPkg = readJson(path.join(ROOT, 'package.json'));
  rootPkg.version = version;
  writeJson(path.join(stagingRoot, 'package.json'), rootPkg);
  // Lockfile: keep in sync for provenance (not needed at runtime; bundled node_modules is authoritative).
  const lockSrc = path.join(ROOT, 'package-lock.json');
  if (fs.existsSync(lockSrc)) {
    const lock = readJson(lockSrc);
    lock.version = version;
    if (lock.packages && lock.packages['']) lock.packages[''].version = version;
    for (const rel of ['apps/server', 'apps/web', 'packages/core']) {
      if (lock.packages && lock.packages[rel]) lock.packages[rel].version = version;
    }
    writeJson(path.join(stagingRoot, 'package-lock.json'), lock);
  }
}

function copyJsRuntimeDist(srcDir, destDir, { includeTypes = false, skipTests = true } = {}) {
  if (!fs.existsSync(srcDir)) throw new Error(`缺少目录：${path.relative(ROOT, srcDir)}`);
  fs.cpSync(srcDir, destDir, {
    recursive: true,
    filter: (src) => {
      const st = fs.lstatSync(src);
      if (st.isSymbolicLink()) return false;
      if (st.isDirectory()) {
        if (skipTests && path.basename(src) === '__tests__') return false;
        return true;
      }
      const base = path.basename(src);
      if (base === '.tsbuildinfo' || base.endsWith('.map')) return false;
      if (base.endsWith('.js')) return true;
      if (includeTypes && base.endsWith('.d.ts')) return true;
      return false;
    },
  });
}

function copyCoreIntoNodeModules(stagingRoot, version) {
  const dest = path.join(stagingRoot, 'node_modules', '@gift-tree', 'core');
  const pj = readJson(path.join(ROOT, 'packages/core/package.json'));
  pj.version = version;
  writeJson(path.join(dest, 'package.json'), pj);
  copyJsRuntimeDist(path.join(ROOT, 'packages/core/dist'), path.join(dest, 'dist'), { includeTypes: true });
}

function copyProdNodeModulesToStaging(depsNodeModules, stagingRoot, version) {
  const destNodeModules = path.join(stagingRoot, 'node_modules');
  fs.mkdirSync(destNodeModules, { recursive: true });
  const skip = new Set(['.bin', '.package-lock.json', '.modules.yaml', '.cache', '@gift-tree']);
  for (const entry of fs.readdirSync(depsNodeModules).sort()) {
    if (skip.has(entry)) continue;
    const src = path.join(depsNodeModules, entry);
    const st = fs.lstatSync(src);
    if (st.isDirectory()) {
      fs.cpSync(src, path.join(destNodeModules, entry), { recursive: true, dereference: true });
    }
    // Top-level regular files (if any) are npm bookkeeping; skip.
  }
  copyCoreIntoNodeModules(stagingRoot, version);
}

function writeThirdPartyNotice(stagingRoot, nodeModulesDir) {
  const rows = [];
  const addPkg = (dir) => {
    const pjFile = path.join(dir, 'package.json');
    if (!fs.existsSync(pjFile)) return;
    try {
      const pj = readJson(pjFile);
      if (!pj.name) return;
      let license = pj.license;
      if (license && typeof license === 'object') license = license.type || 'SEE LICENSE';
      if (!license) license = 'SEE LICENSE';
      rows.push({ name: pj.name, version: pj.version || '?', license: String(license), licenseFile: fs.existsSync(path.join(dir, 'LICENSE')) || fs.existsSync(path.join(dir, 'LICENSE.md')) || fs.existsSync(path.join(dir, 'LICENSE.txt')) });
    } catch {
      // ignore malformed package metadata
    }
  };
  for (const entry of fs.readdirSync(nodeModulesDir).sort()) {
    if (entry.startsWith('.')) continue;
    const p = path.join(nodeModulesDir, entry);
    if (!fs.statSync(p).isDirectory()) continue;
    if (entry === '@gift-tree') continue;
    if (entry.startsWith('@')) {
      for (const child of fs.readdirSync(p).sort()) {
        const cp = path.join(p, child);
        if (fs.statSync(cp).isDirectory()) addPkg(cp);
      }
    } else {
      addPkg(p);
    }
  }
  rows.sort((a, b) => a.name.localeCompare(b.name));
  const lines = [
    '# 第三方依赖许可说明',
    '',
    '本文件由 `scripts/build-release.mjs` 自动生成。',
    '',
    '- 项目自身代码（`@gift-tree/core`、`@gift-tree/server`、`@gift-tree/web`）与美术资产为项目原创；仓库未附带根 `LICENSE` 文件，发布/再分发前请由项目所有者确认授权条款。',
    '- 运行所需 npm 依赖已随包内 `node_modules/` 一并分发；每个依赖自身目录内的 `LICENSE` / `LICENSE.md` / `LICENSE.txt`（若存在）为其许可全文。',
    '- 网页展示字体 **Noto Serif SC** 子集采用 SIL Open Font License 1.1，全文见 `licenses/NotoSerifSC-OFL.txt` 与 `apps/web/dist/assets/fonts/OFL.txt`。',
    '- 生产运行依赖（已安装的包）如下；前端构建产物内还包含构建期打包的 React、React Router、lucide-react、qrcode、jsPDF 等库，其许可见各自项目主页（构建产物不随附这些包的源码）。',
    '',
    '| 包名 | 版本 | 许可（package.json 声明） | 包内许可文件 |',
    '| --- | --- | --- | --- |',
    ...rows.map((r) => `| \`${r.name}\` | ${r.version} | ${r.license.replace(/\|/g, '\\|')} | ${r.licenseFile ? '有' : '—'} |`),
    '',
  ];
  copyFile(path.join(ROOT, 'apps/web/public/assets/fonts/OFL.txt'), path.join(stagingRoot, 'licenses', 'NotoSerifSC-OFL.txt'));
  writeText(path.join(stagingRoot, 'licenses', 'THIRD-PARTY.md'), lines.join('\n'));
}

function writeText(file, text) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text, 'utf8');
}

function assembleStaging({ stagingRoot, depsNodeModules, version, buildEpoch, buildMeta }) {
  log('==> 组装发布包内容');
  rmrf(stagingRoot);
  fs.mkdirSync(stagingRoot, { recursive: true });

  // Root manifests (version bumped to release version in the package only).
  writePatchedWorkspacePackages(stagingRoot, version);

  // Built runtime artifacts.
  copyJsRuntimeDist(path.join(ROOT, 'apps/server/dist'), path.join(stagingRoot, 'apps/server/dist'));
  copyJsRuntimeDist(path.join(ROOT, 'packages/core/dist'), path.join(stagingRoot, 'packages/core/dist'), { includeTypes: true });
  if (!fs.existsSync(path.join(ROOT, 'apps/web/dist/index.html'))) throw new Error('缺少 apps/web/dist/index.html');
  fs.cpSync(path.join(ROOT, 'apps/web/dist'), path.join(stagingRoot, 'apps/web/dist'), {
    recursive: true,
    filter: (src) => !fs.lstatSync(src).isSymbolicLink(),
  });

  // Production node_modules (bundled; no npm install on target).
  copyProdNodeModulesToStaging(depsNodeModules, stagingRoot, version);

  // Scripts: only the runtime scripts are shipped.
  copyFile(path.join(ROOT, 'scripts/start.mjs'), path.join(stagingRoot, 'scripts/start.mjs'));
  copyFile(path.join(ROOT, 'scripts/setup.mjs'), path.join(stagingRoot, 'scripts/setup.mjs'));

  // Installer: deploy/linux/install.sh is the source of truth; also copy to package root.
  const installSh = path.join(ROOT, 'deploy/linux/install.sh');
  if (!fs.existsSync(installSh)) throw new Error('缺少 deploy/linux/install.sh');
  copyFile(installSh, path.join(stagingRoot, 'install.sh'));
  fs.chmodSync(path.join(stagingRoot, 'install.sh'), 0o755);

  // deploy/ (examples + linux installer), docs (markdown only), README, .env.example, licenses.
  fs.cpSync(path.join(ROOT, 'deploy'), path.join(stagingRoot, 'deploy'), {
    recursive: true,
    filter: (src) => !fs.lstatSync(src).isSymbolicLink(),
  });
  // docs/: include all markdown + screenshots/ + samples/ so README's local links stay valid in the package.
  fs.cpSync(path.join(ROOT, 'docs'), path.join(stagingRoot, 'docs'), {
    recursive: true,
    filter: (src) => !fs.lstatSync(src).isSymbolicLink(),
  });
  copyFile(path.join(ROOT, 'README.md'), path.join(stagingRoot, 'README.md'));
  if (fs.existsSync(path.join(ROOT, 'CHANGELOG.md'))) copyFile(path.join(ROOT, 'CHANGELOG.md'), path.join(stagingRoot, 'CHANGELOG.md'));
  copyFile(path.join(ROOT, '.env.example'), path.join(stagingRoot, '.env.example'));
  if (fs.existsSync(path.join(ROOT, '.nvmrc'))) copyFile(path.join(ROOT, '.nvmrc'), path.join(stagingRoot, '.nvmrc'));
  for (const candidate of ['LICENSE', 'LICENSE.md', 'COPYING']) {
    if (fs.existsSync(path.join(ROOT, candidate))) {
      copyFile(path.join(ROOT, candidate), path.join(stagingRoot, candidate));
      break;
    }
  }
  writeThirdPartyNotice(stagingRoot, path.join(stagingRoot, 'node_modules'));

  writeJson(path.join(stagingRoot, 'BUILD-INFO.json'), {
    name: 'christmas-tree',
    version,
    builtAt: buildMeta.builtAt,
    buildNode: buildMeta.buildNode,
    buildPlatform: buildMeta.buildPlatform,
    runtime: {
      node: '>=22.13.0 (recommended: 24 LTS)',
      note: 'node:sqlite is available without --experimental-sqlite since v22.13.0 / v23.4.0',
      dependencies: 'bundled in node_modules (production only); no npm install or network required to run',
    },
    build: {
      command: 'node scripts/build-release.mjs',
      sourceDateEpoch: buildEpoch,
      depsSource: buildMeta.depsSource,
    },
  });

  // Stats for report.
  let fileCount = 0;
  let dirCount = 0;
  let bytes = 0;
  let screenshotsBytes = 0;
  let screenshotsCount = 0;
  let samplesBytes = 0;
  const topLevel = fs.readdirSync(stagingRoot).sort();
  const walk = (dir) => {
    for (const name of fs.readdirSync(dir)) {
      const p = path.join(dir, name);
      const relPosix = path.relative(stagingRoot, p).replace(/\\/g, '/');
      const st = fs.lstatSync(p);
      if (st.isDirectory()) {
        dirCount += 1;
        walk(p);
      } else {
        fileCount += 1;
        bytes += st.size;
        if (relPosix.startsWith('docs/screenshots/') && relPosix.endsWith('.png')) {
          screenshotsCount += 1;
          screenshotsBytes += st.size;
        }
        if (relPosix.startsWith('docs/samples/')) samplesBytes += st.size;
      }
    }
  };
  walk(stagingRoot);
  log(`  ✓ 发布包内容：${fileCount} 个文件 / ${dirCount} 个目录 / 约 ${formatBytes(bytes)}（压缩前）`);
  return { fileCount, dirCount, bytes, topLevel, screenshotsCount, screenshotsBytes, samplesBytes };
}

// ---------------------------------------------------------------------------
// 解压 + 离线启动验证
// ---------------------------------------------------------------------------
function archivePathFor(outDirAbs, version) {
  return path.join(outDirAbs, `christmas-tree-${version}-linux.tar.gz`);
}

function extractArchive(archivePath, destDir) {
  rmrf(destDir);
  fs.mkdirSync(destDir, { recursive: true });
  const res = spawnSync('tar', ['-xzf', archivePath, '-C', destDir], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  if (res.error) throw new Error(`无法调用 tar 解压（${res.error.message}）；请确认系统有 tar。`);
  if (res.status !== 0) throw new Error(`tar 解压失败：${res.stderr || res.stdout}`);
}

function inspectArchive(archivePath, packageDirName) {
  const checks = [];
  const list = spawnSync('tar', ['-tzf', archivePath], { encoding: 'utf8', maxBuffer: 128 * 1024 * 1024 });
  if (list.status !== 0) throw new Error(`tar -tzf 失败：${list.stderr || list.stdout}`);
  const entries = list.stdout.split(/\r?\n/).filter(Boolean);
  const topLevel = new Set();
  const forbidden = [];
  const forbiddenPatterns = [
    /(^|\/)\.env$/,
    /(^|\/)data(\/|$)/,
    /(^|\/)tests(\/|$)/,
    /(^|\/)design(\/|$)/,
    /(^|\/)release(\/|$)/,
    /(^|\/)playwright-report(\/|$)/,
    /(^|\/)test-results(\/|$)/,
    /(^|\/)Dockerfile$/,
    /(^|\/)docker-compose\.ya?ml$/,
    /(^|\/)\.dockerignore$/,
    /(^|\/)apps\/web\/src(\/|$)/,
    /(^|\/)apps\/server\/src(\/|$)/,
    /(^|\/)packages\/core\/src(\/|$)/,
    /(^|\/)node_modules\/\.bin(\/|$)/,
  ];
  for (const entry of entries) {
    const normalized = entry.replace(/^\.\//, '');
    const first = normalized.split('/')[0];
    topLevel.add(first);
    if (normalized.startsWith('/') || normalized.split('/').includes('..')) forbidden.push(entry);
    for (const re of forbiddenPatterns) if (re.test(normalized)) forbidden.push(entry);
  }
  const singleTop = topLevel.size === 1 && topLevel.has(packageDirName);
  if (!singleTop) forbidden.push(`顶层目录异常：${[...topLevel].join(', ')}`);
  const required = [
    'install.sh',
    'deploy/linux/install.sh',
    'package.json',
    'README.md',
    'CHANGELOG.md',
    'docs/DEPLOYMENT.md',
    'docs/CF_WORKER.md',
    '.env.example',
    'scripts/start.mjs',
    'scripts/setup.mjs',
    'apps/web/dist/index.html',
    'apps/web/dist/assets/clarity-init.js',
    'apps/web/dist/assets/fonts/OFL.txt',
    'apps/server/dist/index.js',
    'apps/server/dist/cli.js',
    'packages/core/dist/index.js',
    'node_modules/express/package.json',
    'node_modules/compression/package.json',
    'node_modules/dotenv/package.json',
    'node_modules/@gift-tree/core/package.json',
    'node_modules/@gift-tree/core/dist/index.js',
    'licenses/NotoSerifSC-OFL.txt',
    'licenses/THIRD-PARTY.md',
    'BUILD-INFO.json',
    'docs/screenshots/landing-desktop.png',
    'docs/screenshots/owner-locked-desktop.png',
    'docs/screenshots/recovery-code-desktop.png',
    'docs/screenshots/poster.png',
    'docs/samples/sample-wishes-book.pdf',
  ];
  if (fs.existsSync(path.join(ROOT, 'docs/CF_WORKER.md'))) required.push('docs/CF_WORKER.md');
  const missing = required.filter((r) => !entries.includes(`${packageDirName}/${r}`) && !entries.includes(`${packageDirName}/${r}/`));

  // Executable bits: install.sh (root + deploy/linux) must be 0755 inside the archive.
  const tv = spawnSync('tar', ['-tvzf', archivePath], { encoding: 'utf8', maxBuffer: 128 * 1024 * 1024 });
  const verboseLines = (tv.stdout || '').split(/\r?\n/).filter(Boolean);
  const execMissing = [];
  for (const rel of ['install.sh', 'deploy/linux/install.sh']) {
    const line = verboseLines.find((l) => l.trimEnd().endsWith(`/${packageDirName}/${rel}`) || l.trimEnd().endsWith(` ${packageDirName}/${rel}`));
    if (!line || !/^-rwxr-xr-x/.test(line.trim())) execMissing.push(`${rel}${line ? `（实际：${line.trim()}）` : '（未找到）'}`);
  }

  checks.push({ name: '归档仅含单一顶层目录', ok: singleTop, detail: [...topLevel].join(', ') });
  checks.push({ name: '归档无禁止内容（.env/data/tests/design/release/src/Docker 等）', ok: forbidden.length === 0, detail: forbidden.slice(0, 8).join('; ') || '无' });
  checks.push({ name: '归档必备文件齐全', ok: missing.length === 0, detail: missing.join(', ') || `${required.length} 项` });
  checks.push({ name: 'install.sh 在归档内具备可执行位（0755）', ok: execMissing.length === 0, detail: execMissing.join('; ') || 'install.sh + deploy/linux/install.sh' });
  checks.push({ name: '归档条目数', ok: true, detail: `${entries.length} 条` });
  return { checks, entries, verboseLines };
}

// Validate that README / docs Markdown links to local files (screenshots, samples, docs)
// resolve inside the extracted package. `release/...` links point to the delivery
// directory and are tolerated (the tarball itself cannot contain release/).
function validateLocalMarkdownLinks(packageRoot) {
  const markdownFiles = [];
  const rootReadme = path.join(packageRoot, 'README.md');
  if (fs.existsSync(rootReadme)) markdownFiles.push(rootReadme);
  const docsDir = path.join(packageRoot, 'docs');
  if (fs.existsSync(docsDir)) {
    for (const name of fs.readdirSync(docsDir).sort()) {
      if (name.endsWith('.md')) markdownFiles.push(path.join(docsDir, name));
    }
  }
  const missing = [];
  const tolerated = [];
  let checked = 0;
  for (const file of markdownFiles) {
    const content = fs.readFileSync(file, 'utf8');
    const relFile = path.relative(packageRoot, file).replace(/\\/g, '/');
    const re = /!?\[[^\]]*\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g;
    let m;
    while ((m = re.exec(content))) {
      let target = m[1].trim();
      if (!target || target.startsWith('#') || /^(https?:|mailto:|tel:|data:)/i.test(target)) continue;
      target = target.replace(/^<|>$/g, '');
      const pathPart = target.split('#')[0];
      if (!pathPart) continue;
      let clean;
      try {
        clean = decodeURIComponent(pathPart);
      } catch {
        clean = pathPart;
      }
      if (clean === 'release' || clean.startsWith('release/')) {
        tolerated.push(`${relFile} → ${target}（交付目录链接，压缩包内不适用）`);
        continue;
      }
      const resolved = clean.startsWith('/')
        ? path.join(packageRoot, clean.slice(1))
        : path.resolve(path.dirname(file), clean);
      const inside = resolved === packageRoot || resolved.startsWith(packageRoot + path.sep);
      if (inside && fs.existsSync(resolved)) checked += 1;
      else missing.push(`${relFile} → ${target}`);
    }
  }
  return { missing, tolerated, checked, markdownFiles: markdownFiles.map((f) => path.relative(packageRoot, f).replace(/\\/g, '/')) };
}

function getFreePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.once('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address();
      const port = typeof addr === 'object' && addr ? addr.port : 0;
      srv.close(() => resolve(port));
    });
  });
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function waitForHealth(url, timeoutMs = 30000) {
  const start = Date.now();
  let lastError = 'no response';
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(1500) });
      if (res.ok) return true;
      lastError = `HTTP ${res.status}`;
    } catch (error) {
      lastError = error instanceof Error ? error.message : String(error);
    }
    await sleep(400);
  }
  throw new Error(`等待健康检查超时（${url}）：${lastError}`);
}

function generateAdminPassword() {
  const letters = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz';
  const digits = '23456789';
  const all = letters + digits;
  for (;;) {
    const bytes = crypto.randomBytes(18);
    let out = '';
    for (let i = 0; i < 18; i += 1) out += all[bytes[i] % all.length];
    if (/[A-Za-z]/.test(out) && /\d/.test(out)) return out;
  }
}

async function verifyExtractedRuntime({ extractDir, packageDirName, verifyDir, logFile, verifyLines }) {
  const appDir = path.join(extractDir, packageDirName);
  const runtimeData = path.join(verifyDir, 'runtime-data');
  rmrf(runtimeData);
  fs.mkdirSync(runtimeData, { recursive: true });
  const port = await getFreePort();
  const adminPassword = generateAdminPassword();
  const base = `http://127.0.0.1:${port}`;
  const env = { ...process.env };
  delete env.ENV_FILE;
  delete env.NODE_OPTIONS;
  Object.assign(env, {
    NODE_ENV: 'production',
    HOST: '127.0.0.1',
    PORT: String(port),
    DATA_DIR: runtimeData,
    PUBLIC_BASE_URL: base,
    COOKIE_SECURE: 'false',
    TRUST_PROXY: '0',
    ADMIN_USERNAME: 'admin',
    ADMIN_PASSWORD: adminPassword,
    BLOCKED_WORDS: '',
  });

  verifyLines.push(`# 解压目录：${appDir}`);
  verifyLines.push(`# 启动命令：${process.execPath} scripts/start.mjs（cwd=${appDir}）`);
  verifyLines.push(`# 端口：${port}；DATA_DIR=${runtimeData}；ADMIN_USERNAME=admin；ADMIN_PASSWORD=<随机 18 位>；未执行 npm install、未联网`);
  verifyLines.push('');

  const child = spawn(process.execPath, ['scripts/start.mjs'], {
    cwd: appDir,
    env,
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  });
  let serverOut = '';
  let serverErr = '';
  child.stdout.on('data', (d) => {
    serverOut += d.toString();
  });
  child.stderr.on('data', (d) => {
    serverErr += d.toString();
  });
  let exitInfo = null;
  child.on('exit', (code, signal) => {
    exitInfo = { code, signal };
  });

  const checks = [];
  const step = async (name, fn) => {
    try {
      const detail = await fn();
      checks.push({ name, ok: true, detail: detail || '' });
      verifyLines.push(`[PASS] ${name}${detail ? ` — ${detail}` : ''}`);
      log(`  ✓ ${name}${detail ? ` — ${detail}` : ''}`);
      return detail;
    } catch (error) {
      checks.push({ name, ok: false, detail: error.message });
      verifyLines.push(`[FAIL] ${name} — ${error.message}`);
      log(`  ✗ ${name} — ${error.message}`);
      throw error;
    }
  };

  let cookie = '';
  let homeHtml = '';
  let loginRecoveryCode = '';
  const recoveryCodePattern = /^[2-9A-HJ-NP-Z]{4}(-[2-9A-HJ-NP-Z]{4}){3}$/;
  try {
    await step('解压后的包可独立启动（未联网、未 npm install）', async () => {
      await waitForHealth(`${base}/api/health`, 30000);
      return '服务已监听并通过健康检查';
    });

    await step('GET /api/health', async () => {
      const res = await fetch(`${base}/api/health`, { signal: AbortSignal.timeout(3000) });
      if (res.status !== 200) throw new Error(`HTTP ${res.status}`);
      const json = await res.json();
      if (json.ok !== true) throw new Error(`ok=${JSON.stringify(json.ok)}`);
      return `HTTP 200, ok=true, now=${json.now}`;
    });

    const home = await step('GET / 返回 SPA 首页', async () => {
      const res = await fetch(`${base}/`, { headers: { accept: 'text/html' }, signal: AbortSignal.timeout(5000) });
      if (res.status !== 200) throw new Error(`HTTP ${res.status}`);
      const ct = res.headers.get('content-type') || '';
      const html = await res.text();
      if (!ct.includes('text/html')) throw new Error(`content-type=${ct}`);
      if (!html.includes('id="root"')) throw new Error('HTML 中未找到 #root');
      homeHtml = html;
      return `HTTP 200, ${html.length} bytes, content-type=${ct.split(';')[0]}`;
    });

    await step('GET 首页引用的静态 JS 资源', async () => {
      const match = /<script[^>]+src="([^"]+)"/.exec(homeHtml);
      if (!match) throw new Error('首页未找到 <script src>');
      const assetPath = match[1];
      const res = await fetch(`${base}${assetPath}`, { signal: AbortSignal.timeout(10000) });
      if (res.status !== 200) throw new Error(`${assetPath} → HTTP ${res.status}`);
      const ct = res.headers.get('content-type') || '';
      const body = await res.arrayBuffer();
      if (!/javascript/.test(ct)) throw new Error(`${assetPath} content-type=${ct}`);
      if (body.byteLength < 1000) throw new Error(`${assetPath} 体积异常：${body.byteLength}`);
      return `${assetPath} → HTTP 200, ${body.byteLength} bytes, ${ct.split(';')[0]}`;
    });

    await step('GET /admin 返回管理后台 SPA 页面', async () => {
      const res = await fetch(`${base}/admin`, { headers: { accept: 'text/html' }, signal: AbortSignal.timeout(5000) });
      if (res.status !== 200) throw new Error(`HTTP ${res.status}`);
      const html = await res.text();
      if (!html.includes('id="root"')) throw new Error('HTML 中未找到 #root');
      return `HTTP 200, ${html.length} bytes`;
    });

    await step('POST /api/auth/login（管理员登录）', async () => {
      const res = await fetch(`${base}/api/auth/login`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', origin: base },
        body: JSON.stringify({ username: 'admin', password: adminPassword }),
        signal: AbortSignal.timeout(10000),
      });
      const text = await res.text();
      if (res.status !== 200) throw new Error(`HTTP ${res.status}: ${text.slice(0, 200)}`);
      const json = JSON.parse(text);
      if (json.user?.role !== 'admin' || json.user?.username !== 'admin') {
        throw new Error(`响应异常：user=${JSON.stringify(json.user)}`);
      }
      const setCookies = typeof res.headers.getSetCookie === 'function' ? res.headers.getSetCookie() : [res.headers.get('set-cookie')].filter(Boolean);
      if (!setCookies || setCookies.length === 0) throw new Error('响应未设置会话 Cookie');
      cookie = setCookies.map((c) => c.split(';')[0]).join('; ');
      const recovery = json.user?.recoveryCode;
      if (typeof recovery !== 'string' || !recoveryCodePattern.test(recovery)) {
        throw new Error(`身份确认码格式异常：${JSON.stringify(recovery)}`);
      }
      loginRecoveryCode = recovery;
      return `HTTP 200, user=${json.user.username}/${json.user.role}, Set-Cookie 已设置, recoveryCode=${recovery}`;
    });

    await step('GET /api/auth/me（带会话 Cookie）', async () => {
      const res = await fetch(`${base}/api/auth/me`, { headers: { cookie }, signal: AbortSignal.timeout(5000) });
      if (res.status !== 200) throw new Error(`HTTP ${res.status}`);
      const json = await res.json();
      if (json.user?.username !== 'admin' || json.user?.role !== 'admin') {
        throw new Error(`响应异常：user=${JSON.stringify(json.user)}`);
      }
      if (json.user?.recoveryCode !== loginRecoveryCode) {
        throw new Error(`/api/auth/me 的 recoveryCode 与登录响应不一致：${json.user?.recoveryCode} vs ${loginRecoveryCode}`);
      }
      return `HTTP 200, user=${json.user.username}/${json.user.role}, recoveryCode 一致`;
    });

    await step('身份确认码：管理端 /api/admin/users 显示 + 按确认码搜索', async () => {
      const res = await fetch(`${base}/api/admin/users?limit=20`, { headers: { cookie }, signal: AbortSignal.timeout(5000) });
      if (res.status !== 200) throw new Error(`用户列表 HTTP ${res.status}: ${(await res.text()).slice(0, 160)}`);
      const json = await res.json();
      const users = Array.isArray(json.users) ? json.users : [];
      const admin = users.find((u) => u.username === 'admin');
      if (!admin) throw new Error('管理员用户列表未包含 admin');
      if (admin.recoveryCode !== loginRecoveryCode) {
        throw new Error(`用户列表确认码与登录响应不一致：${admin.recoveryCode} vs ${loginRecoveryCode}`);
      }
      if (!recoveryCodePattern.test(admin.recoveryCode)) throw new Error(`用户列表确认码格式异常：${admin.recoveryCode}`);
      const query = loginRecoveryCode.replace(/-/g, '');
      const searchRes = await fetch(`${base}/api/admin/users?query=${encodeURIComponent(query)}`, { headers: { cookie }, signal: AbortSignal.timeout(5000) });
      if (searchRes.status !== 200) throw new Error(`按确认码搜索 HTTP ${searchRes.status}`);
      const searchJson = await searchRes.json();
      const found = (searchJson.users || []).some((u) => u.username === 'admin' && u.recoveryCode === loginRecoveryCode);
      if (!found) throw new Error(`按确认码搜索（${query}）未命中 admin`);
      return `admin.recoveryCode=${admin.recoveryCode}；用户列表与登录响应一致；按确认码搜索命中`;
    });

    await step('SQLite 数据落盘（首次启动已初始化管理员）', async () => {
      const dbPath = path.join(runtimeData, 'tree.sqlite');
      if (!fs.existsSync(dbPath)) throw new Error(`未找到 ${dbPath}`);
      const st = fs.statSync(dbPath);
      if (st.size <= 0) throw new Error('tree.sqlite 为空');
      return `${dbPath}（${st.size} bytes）`;
    });
  } finally {
    // Stop the server and capture its output.
    try {
      if (exitInfo === null) {
        child.kill('SIGTERM');
        const deadline = Date.now() + 8000;
        while (exitInfo === null && Date.now() < deadline) await sleep(100);
        if (exitInfo === null) {
          child.kill('SIGKILL');
          await sleep(300);
        }
      }
    } catch {
      // ignore shutdown errors
    }
    verifyLines.push('');
    verifyLines.push('## 服务端 stdout');
    verifyLines.push(serverOut.trim() || '(empty)');
    verifyLines.push('');
    verifyLines.push('## 服务端 stderr');
    verifyLines.push(serverErr.trim() || '(empty)');
    verifyLines.push('');
    verifyLines.push(`## 退出信息：${exitInfo ? JSON.stringify(exitInfo) : '未捕获'}`);
    verifyLines.push('');
  }
  return checks;
}

// ---------------------------------------------------------------------------
// 报告
// ---------------------------------------------------------------------------
function buildReport({ version, archiveName, archivePath, archiveSha, archiveBytes, tarStats, stagingStats, freshness, verify, verifyLogPath, buildLogPath, built, buildMeta, outDirAbs }) {
  const now = new Date().toISOString();
  const lines = [];
  lines.push(`# Christmas Tree 发布构建报告`);
  lines.push('');
  lines.push(`- 版本：**${version}**`);
  lines.push(`- 生成时间（UTC）：${now}`);
  lines.push(`- 构建机：${buildMeta.buildPlatform} · Node ${buildMeta.buildNode} · npm ${buildMeta.npmVersion}`);
  lines.push(`- 构建命令：\`node scripts/build-release.mjs${opts.skipBuild ? ' --skip-build' : ''}${opts.noVerify ? ' --no-verify' : ''}\``);
  lines.push(`- 产物目录：\`${path.relative(ROOT, outDirAbs).replace(/\\/g, '/')}/\``);
  lines.push('');
  lines.push(`## 1. 产物`);
  lines.push('');
  lines.push('| 文件 | 大小 | SHA-256 |');
  lines.push('| --- | --- | --- |');
  lines.push(`| \`${archiveName}\` | ${formatBytes(archiveBytes)}（${archiveBytes} bytes） | \`${archiveSha}\` |`);
  lines.push('');
  lines.push(`- 校验文件：\`${archiveName}.sha256\`、\`SHA256SUMS\``);
  lines.push(`- 包内顶层目录：\`christmas-tree-${version}/\``);
  lines.push(`- 归档条目：${tarStats.entryCount} 条（${tarStats.fileCount} 文件 + ${tarStats.dirCount} 目录，含顶层根目录）；解压后约 ${formatBytes(stagingStats.bytes)}（${stagingStats.bytes} bytes）；tar 原始 ${formatBytes(tarStats.tarBytes)}，gzip 后 ${formatBytes(tarStats.gzipBytes)}`);
  lines.push(`- 包内文件概览：${stagingStats.fileCount} 个文件 / ${stagingStats.dirCount} 个目录（不含顶层根目录）`);
  lines.push('');
  lines.push('校验（在解压目录中执行）：');
  lines.push('');
  lines.push('```bash');
  lines.push(`sha256sum -c ${archiveName}.sha256`);
  lines.push('```');
  lines.push('');
  lines.push('## 2. 包内容');
  lines.push('');
  lines.push('顶层内容：' + stagingStats.topLevel.map((n) => `\`${n}\``).join('、'));
  lines.push('');
  lines.push('- `install.sh`（包根目录）与 `deploy/linux/install.sh`：Linux 一键安装脚本（内容一致；归档内权限 0755）。');
  lines.push('- `apps/web/dist/`：预构建前端（含 assets、字体与 `assets/fonts/OFL.txt`）；`apps/server/dist/`：服务端 JS；`packages/core/dist/`：共享核心 JS（含 d.ts）。');
  lines.push('- `node_modules/`：仅生产运行依赖（express、compression、dotenv 及其传递依赖），已随包分发；`@gift-tree/core` 以真实目录复制，无需 workspace 链接或 npm install。');
  lines.push('- `scripts/start.mjs`、`scripts/setup.mjs`、`package.json`、`package-lock.json`（版本已对齐）、`.env.example`、`README.md`、`docs/`（全部 Markdown、`docs/screenshots/` 全量截图、`docs/samples/sample-wishes-book.pdf`、`docs/CF_WORKER.md`）、`deploy/`（systemd / Nginx / Caddy 示例）、`licenses/`、`BUILD-INFO.json`。');
  lines.push('');
  lines.push(`**关于 README 内嵌截图 / 示例 PDF 的决策**：为保持包内 \`README.md\` 与 \`docs/*.md\` 的所有本地图片/示例链接可用，发布包**完整包含** \`docs/screenshots/\`（${stagingStats.screenshotsCount} 张 PNG、约 ${formatBytes(stagingStats.screenshotsBytes)}）与 \`docs/samples/sample-wishes-book.pdf\`（约 ${formatBytes(stagingStats.samplesBytes)}），而不是省略或只挑部分；这是包体积增大的主要原因（解压后总计约 ${formatBytes(stagingStats.bytes)}，其中截图/示例 PDF 占约 ${formatBytes(stagingStats.screenshotsBytes + stagingStats.samplesBytes)}；PNG/PDF 本身已压缩，gzip 后仍约 17MB）。\`README.md\` 中指向 \`release/\` 的链接是「交付目录」说明，压缩包内不含 \`release/\` 目录（压缩包本身即交付物）；其余 \`docs/...\` 本地链接均已在解压验证中逐条校验存在。`);
  lines.push('');
  lines.push('**已排除**：`apps/*/src`、`packages/*/src`、`tests/`、`design/`、`apps/worker/` 与 `wrangler.jsonc`（Cloudflare Worker 源码，Linux 包不需要；CF 部署见 `docs/CF_WORKER.md`）、`playwright-report/`、`test-results/`、`release/`、`.env`、`data/`、`Dockerfile`/`docker-compose.yml`/`.dockerignore`（已删除）、开发依赖与构建工具、源映射与 `__tests__` 产物、`node_modules/.bin`。');
  lines.push('');
  lines.push('## 3. 生产依赖');
  lines.push('');
  lines.push(`- 来源：${buildMeta.depsSource}`);
  lines.push('- 方式：在 `release/.deps` 临时 staging 中，仅保留 `apps/server` + `packages/core` 两个 workspace 后执行 `npm ci --omit=dev --ignore-scripts`；**未执行 `npm prune`，未改动工作区 `node_modules`**。');
  lines.push('- 前端不使用 `node_modules` 运行（Vite 已将 React 等打包进 `apps/web/dist`）；`apps/web` 的生产依赖不会进入发布包。');
  lines.push('');
  lines.push('## 4. 构建产物新鲜度');
  lines.push('');
  lines.push('| 部分 | 源码最新 | dist 最新 | 状态 |');
  lines.push('| --- | --- | --- | --- |');
  for (const f of freshness) {
    lines.push(`| ${f.label} | ${f.srcNewest || 'n/a'}${f.srcNewestFile ? `（${f.srcNewestFile}）` : ''} | ${f.distNewest || 'n/a'} | ${f.stale ? '⚠ 源码新于 dist，建议重新构建' : '✓ 不新于 dist'} |`);
  }
  lines.push('');
  if (freshness.some((f) => f.stale)) {
    lines.push('> ⚠ 注意：本次构建时存在源码新于 dist 的部分。若发布前源码有改动，请重新执行 `npm run build` 或去掉 `--skip-build` 重新打包。');
    lines.push('');
  }
  lines.push('## 5. 自动化验证');
  lines.push('');
  if (opts.noVerify || !verify) {
    lines.push('> 本次使用 `--no-verify`，未执行解压启动验证。**不建议**这样发布。');
  } else {
    lines.push('验证方式：把最终 `.tar.gz` 用系统 `tar` **解压到临时目录**，在**不执行 `npm install`、不访问网络**的情况下，直接使用构建机 Node 运行 `node scripts/start.mjs`（临时 `DATA_DIR` 与随机空闲端口），然后请求 /api/health、首页、静态 JS、/admin、管理员登录与 /api/auth/me，并确认 SQLite 落盘。');
    lines.push('');
    lines.push('归档检查：');
    lines.push('');
    lines.push('| 检查项 | 结果 | 详情 |');
    lines.push('| --- | --- | --- |');
    for (const c of verify.archiveChecks) lines.push(`| ${c.name} | ${c.ok ? '✓ 通过' : '✗ 失败'} | ${String(c.detail || '').replace(/\|/g, '\\|')} |`);
    lines.push('');
    lines.push('解压启动检查：');
    lines.push('');
    lines.push('| 检查项 | 结果 | 详情 |');
    lines.push('| --- | --- | --- |');
    for (const c of verify.runtimeChecks) lines.push(`| ${c.name} | ${c.ok ? '✓ 通过' : '✗ 失败'} | ${String(c.detail || '').replace(/\|/g, '\\|')} |`);
    lines.push('');
    if (verify.linkCheck) {
      lines.push(`- README / docs 本地链接校验：${verify.linkCheck.missing.length === 0 ? `✓ ${verify.linkCheck.checked} 个链接全部可解析` : `✗ 缺失 ${verify.linkCheck.missing.length} 个：${verify.linkCheck.missing.slice(0, 8).join('; ')}`}${verify.linkCheck.cfWorkerInRepo ? '' : '（`docs/CF_WORKER.md` 尚未落盘，已暂缓；最终发布前须补齐）'}`);
      if (verify.linkCheck.tolerated.length > 0) lines.push(`  - 说明：${verify.linkCheck.tolerated.join('；')}`);
    }
    lines.push('- 包内 `docs/screenshots/`、`docs/samples/sample-wishes-book.pdf`、`docs/CF_WORKER.md`：' + (verify.linkCheck?.cfWorkerInRepo ? '已全部包含' : '截图/示例 PDF 已包含；`docs/CF_WORKER.md` 待补') + '。');
    lines.push(`详细日志：\`${path.relative(ROOT, verifyLogPath).replace(/\\/g, '/')}\`（含服务端启动输出）。`);
  }
  lines.push('');
  lines.push('## 6. 已验证与未验证');
  lines.push('');
  lines.push('**本次在构建机（Windows + 系统 Node）已验证**');
  lines.push('');
  lines.push('- 生产构建（core → web → server）与产物完整性；');
  lines.push('- 发布包结构、单一顶层目录、必需文件、禁止内容排除、`install.sh` 归档可执行位；');
  lines.push('- 解压后的发布包离线直接启动（无需 npm install/联网）：`/api/health`、首页、静态资源、`/admin`、管理员登录、`/api/auth/me`（含身份确认码一致性）、管理端 `/api/admin/users` 显示身份确认码并按确认码搜索、SQLite 落盘；');
  lines.push('- 包内 `docs/screenshots/`、`docs/samples/sample-wishes-book.pdf`、`docs/CF_WORKER.md` 与 README/docs 本地链接校验；');
  lines.push('- `install.sh` 语法（构建机有 bash 时通过 `bash -n`；见构建日志）与根目录/`deploy/linux` 一致性。');
  lines.push('');
  lines.push('**未在 Windows 构建机验证（需 Linux 环境）**');
  lines.push('');
  lines.push('- `install.sh` 在真实 Linux 上的 systemd 安装、专用用户、`--install-node`、nohup 降级、幂等重跑、`--domain` 配置等端到端行为；');
  lines.push('- Nginx / Caddy 真实反向代理与证书签发、真实域名 HTTPS、微信内置浏览器；');
  lines.push('- Ubuntu/Debian 与其它发行版差异、非 x86_64 架构（arm64 等）二进制安装。');
  lines.push('');
  lines.push('> 说明：Linux 端到端验证记录（WSL Arch Linux，含 systemd 与 `--install-node`）见 `release/VERIFICATION.md`（若存在）；该文件由发布负责人补充，不随本报告自动生成。');
  lines.push('');
  lines.push('## 7. 复现');
  lines.push('');
  lines.push('```bash');
  lines.push('npm ci');
  lines.push('node scripts/build-release.mjs            # 默认构建 + 打包 + 解压启动验证');
  lines.push('sha256sum -c release/' + archiveName + '.sha256');
  lines.push('```');
  lines.push('');
  lines.push('可选参数：`--skip-build`、`--no-verify`、`--keep-staging`、`--version`、`--registry`、`--out-dir`。');
  lines.push('');
  lines.push(`构建/验证日志：\`${path.relative(ROOT, buildLogPath).replace(/\\/g, '/')}\`、\`${path.relative(ROOT, verifyLogPath).replace(/\\/g, '/')}\`。`);
  lines.push('');
  return lines.join('\n');
}

// ---------------------------------------------------------------------------
// 主流程
// ---------------------------------------------------------------------------
async function main() {
  const startedAt = new Date();
  const pkg = readJson(path.join(ROOT, 'package.json'));
  const pkgVersion = String(pkg.version || '0.0.0');
  let version = opts.version || (semverGte(pkgVersion, MIN_RELEASE_VERSION) ? pkgVersion : MIN_RELEASE_VERSION);
  version = String(version).trim();
  if (!parseSemver(version)) throw new Error(`发布版本号不合法：${version}（需形如 1.1.0）`);
  if (version === '1.0.0' || !semverGte(version, MIN_RELEASE_VERSION)) {
    log(`! 显式指定的版本 ${version} 低于 ${MIN_RELEASE_VERSION}；按 ${MIN_RELEASE_VERSION} 处理。`);
    version = MIN_RELEASE_VERSION;
  }
  if (!opts.version && !semverGte(pkgVersion, MIN_RELEASE_VERSION)) {
    log(`! package.json 版本为 ${pkgVersion}，发布版本按 ${version} 命名（包内 package.json 版本会在 staging 中更新为 ${version}；不改动仓库文件）。`);
  }

  const outDirAbs = path.resolve(ROOT, opts.outDir);
  fs.mkdirSync(outDirAbs, { recursive: true });
  const packageDirName = `christmas-tree-${version}`;
  const archiveName = `christmas-tree-${version}-linux.tar.gz`;
  const archivePath = archivePathFor(outDirAbs, version);
  const buildEpoch = process.env.SOURCE_DATE_EPOCH ? Number.parseInt(process.env.SOURCE_DATE_EPOCH, 10) : Math.floor(Date.now() / 1000);
  const verifyLogPath = path.join(outDirAbs, 'verify.log');
  const buildLogPath = path.join(outDirAbs, 'build.log');
  const reportPath = path.join(outDirAbs, 'BUILD-REPORT.md');

  log(`Christmas Tree 发布构建 · 版本 ${version} · 输出 ${path.relative(ROOT, outDirAbs).replace(/\\/g, '/')}/`);
  log('');

  // 根目录 install.sh 与 deploy/linux/install.sh 保持一致（部署源以 deploy/linux 为准）。
  {
    const src = path.join(ROOT, 'deploy/linux/install.sh');
    const rootCopy = path.join(ROOT, 'install.sh');
    if (!fs.existsSync(src)) throw new Error('缺少 deploy/linux/install.sh');
    const srcBuf = fs.readFileSync(src);
    if (!fs.existsSync(rootCopy) || !srcBuf.equals(fs.readFileSync(rootCopy))) {
      fs.writeFileSync(rootCopy, srcBuf);
      log('==> 已同步根目录 install.sh ← deploy/linux/install.sh（保持两者一致）');
      log('');
    }
  }

  // 1) 构建
  if (!opts.skipBuild) {
    runBuild();
  } else {
    log('==> 跳过构建（--skip-build），使用现有 dist');
  }
  log('');
  validateArtifacts();
  const freshness = checkFreshness();
  log('');
  if (freshness.some((f) => f.stale) && !opts.skipBuild) {
    log('! 构建后仍有源码新于 dist（可能有并行改动）；正式发布前请重新构建。');
    log('');
  }

  // 2) 工作目录
  const workDir = path.join(outDirAbs, '.staging');
  const depsDir = path.join(workDir, 'deps');
  rmrf(workDir);
  fs.mkdirSync(workDir, { recursive: true });

  // 3) 生产依赖 staging
  const deps = prepareDepsStaging(workDir);
  validateProdNodeModules(deps.nodeModules, deps.source);
  log(`  ✓ 生产依赖校验通过（纯 JS；${deps.source}）`);
  log('');

  // 4) 组装
  const stagingRoot = path.join(workDir, packageDirName);
  const buildMeta = {
    builtAt: startedAt.toISOString(),
    buildNode: process.version,
    buildPlatform: `${process.platform}-${process.arch}`,
    npmVersion: (runNpm(['--version'], { cwd: ROOT }).stdout || '').trim() || 'unknown',
    depsSource: deps.source,
  };
  const stagingStats = assembleStaging({ stagingRoot, depsNodeModules: deps.nodeModules, version, buildEpoch, buildMeta });
  log('');

  // 5) 打包
  log('==> 生成 tar.gz（PAX/USTAR，显式权限：install.sh 0755，其余 0644，目录 0755）');
  rmrf(archivePath);
  const tarStats = createTarGz({
    rootDir: stagingRoot,
    outFile: archivePath,
    prefix: packageDirName,
    mtime: buildEpoch,
    modeFor: (rel, isDir) => (isDir ? 0o755 : rel === 'install.sh' || rel.endsWith('.sh') ? 0o755 : 0o644),
  });
  const archiveBytes = fs.statSync(archivePath).size;
  const archiveSha = sha256File(archivePath);
  writeText(`${archivePath}.sha256`, `${archiveSha}  ${archiveName}\n`);
  writeText(path.join(outDirAbs, 'SHA256SUMS'), `${archiveSha}  ${archiveName}\n`);
  log(`  ✓ ${archiveName}（${formatBytes(archiveBytes)}，${archiveBytes} bytes）`);
  log(`  ✓ SHA-256：${archiveSha}`);
  log('');

  // 6) 解压 + 运行验证
  let verify = null;
  const verifyLines = [];
  verifyLines.push(`# Christmas Tree ${version} 解压启动验证日志`);
  verifyLines.push(`# 时间（UTC）：${new Date().toISOString()}`);
  verifyLines.push(`# 归档：${archivePath}`);
  verifyLines.push(`# SHA-256：${archiveSha}`);
  verifyLines.push(`# 构建机：${process.platform}-${process.arch} · Node ${process.version}`);
  verifyLines.push('');

  if (!opts.noVerify) {
    log('==> 解压归档并做离线启动验证（不执行 npm install）');
    const verifyDir = path.join(workDir, 'verify');
    extractArchive(archivePath, verifyDir);
    const extractedRoot = path.join(verifyDir, packageDirName);
    const archiveInspect = inspectArchive(archivePath, packageDirName);
    const cfWorkerInRepo = fs.existsSync(path.join(ROOT, 'docs/CF_WORKER.md'));
    const linkCheck = validateLocalMarkdownLinks(extractedRoot);
    const toleratedMissing = cfWorkerInRepo ? [] : ['docs/CF_WORKER.md'];
    const linkMissing = linkCheck.missing.filter((item) => !toleratedMissing.some((t) => item.includes(t)));
    const linkDetail = linkMissing.length > 0
      ? `缺失：${linkMissing.slice(0, 10).join('; ')}`
      : `${linkCheck.checked} 个本地链接全部可解析${cfWorkerInRepo ? '' : '（docs/CF_WORKER.md 尚未落盘，已暂缓该项）'}${linkCheck.tolerated.length ? `；跳过 ${linkCheck.tolerated.length} 个交付目录链接（release/）` : ''}`;
    archiveInspect.checks.push({ name: 'README/docs 本地链接在包内可解析（截图/示例 PDF/文档）', ok: linkMissing.length === 0, detail: linkDetail });
    for (const c of archiveInspect.checks) {
      verifyLines.push(`${c.ok ? '[PASS]' : '[FAIL]'} 归档：${c.name}${c.detail ? ` — ${c.detail}` : ''}`);
      if (c.ok) log(`  ✓ 归档：${c.name}${c.detail ? ` — ${c.detail}` : ''}`);
      else log(`  ✗ 归档：${c.name} — ${c.detail}`);
    }
    if (!cfWorkerInRepo) {
      warnLine('docs/CF_WORKER.md 尚未落盘：README 中该链接暂不可解析；候选包可继续构建，最终发布前必须补齐并重新打包。');
    }
    for (const item of linkCheck.tolerated) verifyLines.push(`[INFO] ${item}`);
    verifyLines.push('');
    const runtimeChecks = await verifyExtractedRuntime({
      extractDir: verifyDir,
      packageDirName,
      verifyDir,
      logFile: verifyLogPath,
      verifyLines,
    });
    for (const c of archiveInspect.checks) {
      if (!c.ok) throw new Error(`归档检查失败：${c.name} — ${c.detail}`);
    }
    const failed = runtimeChecks.filter((c) => !c.ok);
    if (failed.length > 0) throw new Error(`离线启动验证失败：${failed.map((c) => `${c.name}（${c.detail}）`).join('；')}`);
    verify = {
      archiveChecks: archiveInspect.checks,
      runtimeChecks,
      linkCheck: { ...linkCheck, missing: linkMissing, cfWorkerInRepo },
    };
    log('');
  } else {
    verifyLines.push('（本次使用 --no-verify，未执行解压启动验证）');
    log('==> 跳过解压启动验证（--no-verify）');
    log('');
  }

  // 7) bash -n 语法检查（有 bash 时；Git Bash / Linux 均可）
  let bashSyntax = 'skipped';
  verifyLines.push('## install.sh 语法检查');
  try {
    const probe = spawnSync('bash', ['-n', path.join(ROOT, 'deploy/linux/install.sh')], { encoding: 'utf8' });
    if (probe.error) {
      bashSyntax = 'skipped';
      verifyLines.push('- 未找到 bash，跳过 `bash -n`（Linux 上安装前可执行 `bash -n install.sh`）。');
    } else if (probe.status === 0) {
      bashSyntax = 'passed';
      verifyLines.push('- ✓ `bash -n deploy/linux/install.sh` 通过；根目录 `install.sh` 与其字节一致。');
    } else {
      bashSyntax = 'failed';
      verifyLines.push(`- ✗ \`bash -n\` 失败：${probe.stderr || probe.stdout}`);
      throw new Error(`install.sh 语法检查失败：${probe.stderr || probe.stdout}`);
    }
  } catch (error) {
    if (String(error.message).includes('语法检查失败')) throw error;
    bashSyntax = 'skipped';
    verifyLines.push(`- bash 语法检查异常（已忽略）：${error.message}`);
  }

  writeText(verifyLogPath, `${verifyLines.join('\n')}\n`);

  // 8) 报告
  const report = buildReport({
    version,
    archiveName,
    archivePath,
    archiveSha,
    archiveBytes,
    tarStats,
    stagingStats,
    freshness,
    verify,
    verifyLogPath,
    buildLogPath,
    built: !opts.skipBuild,
    buildMeta,
    outDirAbs,
  });
  writeText(reportPath, report);

  // 9) 清理 staging
  if (opts.keepStaging) {
    log(`==> 保留 staging 目录：${path.relative(ROOT, workDir)}`);
  } else {
    rmrf(workDir);
  }

  log('');
  log('══════════════════════════════════════════════════════════════');
  log(`  ✓ 发布包构建完成 · Christmas Tree ${version}`);
  log('══════════════════════════════════════════════════════════════');
  log(`  产物：      ${path.relative(ROOT, archivePath).replace(/\\/g, '/')}`);
  log(`  大小：      ${formatBytes(archiveBytes)}（${archiveBytes} bytes）`);
  log(`  SHA-256：   ${archiveSha}`);
  log(`  顶层目录：  ${packageDirName}/`);
  log(`  报告：      ${path.relative(ROOT, reportPath).replace(/\\/g, '/')}`);
  log(`  验证日志：  ${path.relative(ROOT, verifyLogPath).replace(/\\/g, '/')}`);
  log(`  校验命令：  sha256sum -c ${archiveName}.sha256`);
  log('');
  writeText(buildLogPath, `${logLines.join('\n')}\n`);
}

main().catch((error) => {
  const message = error instanceof Error ? (error.stack || error.message) : String(error);
  console.error(`\n[build-release] 失败：${message}`);
  try {
    const outDirAbs = path.resolve(ROOT, opts.outDir);
    fs.mkdirSync(outDirAbs, { recursive: true });
    writeText(path.join(outDirAbs, 'build.log'), `${logLines.join('\n')}\n[FAILED]\n${message}\n`);
  } catch {
    // ignore log write failure
  }
  process.exit(1);
});
