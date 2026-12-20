#!/usr/bin/env bash
# 在 WSL（无需 Node）独立校验最终压缩包：SHA-256、顶层目录、关键文件、禁止内容、权限、大小。
set -u
REL="/mnt/c/Users/wangh/OneDrive/Documents/deepseek-harness/gift-tree/release"
cd "$REL" || exit 1
TB="christmas-tree-1.1.0-linux.tar.gz"
LIST="/tmp/ct-artifact-list.txt"
tar -tzf "$TB" > "$LIST" || exit 1
echo "== 文件 =="
ls -l "$TB" "$TB.sha256" SHA256SUMS BUILD-REPORT.md verify.log
echo
echo "== SHA-256 校验（sha256sum -c） =="
sha256sum -c "$TB.sha256"
sha256sum -c SHA256SUMS 2>/dev/null | sed 's/^/  /' || true
echo
echo "== 归档条目 / 顶层目录 =="
echo "  entries=$(wc -l < "$LIST")"
echo "  top-level=$(sed 's|/.*||' "$LIST" | sort -u | tr '\n' ' ')"
echo
echo "== docs 内容 =="
echo "  markdown=$(grep -cE '^christmas-tree-1\.1\.0/docs/[^/]+\.md$' "$LIST")"
echo "  screenshots_png=$(grep -cE '^christmas-tree-1\.1\.0/docs/screenshots/[^/]+\.png$' "$LIST")"
echo "  samples=$(grep -cE '^christmas-tree-1\.1\.0/docs/samples/' "$LIST")"
echo "  CF_WORKER=$(grep -cE '^christmas-tree-1\.1\.0/docs/CF_WORKER\.md$' "$LIST")"
echo
echo "== 关键运行文件 =="
for f in install.sh deploy/linux/install.sh package.json README.md .env.example .nvmrc BUILD-INFO.json scripts/start.mjs scripts/setup.mjs apps/server/dist/index.js apps/server/dist/cli.js packages/core/dist/index.js node_modules/express/package.json node_modules/@gift-tree/core/dist/index.js licenses/NotoSerifSC-OFL.txt licenses/THIRD-PARTY.md docs/samples/sample-wishes-book.pdf docs/CF_WORKER.md docs/TESTING.md docs/screenshots/landing-desktop.png; do
  if grep -qx "christmas-tree-1.1.0/$f" "$LIST"; then echo "  [OK] $f"; else echo "  [MISSING] $f"; fi
done
echo
echo "== 禁止内容检查（.env/data/tests/design/src/Docker/worker/release） =="
if grep -E '/\.env$|/data/|/tests/|/design/|/apps/(web|server)/src/|/packages/core/src/|Dockerfile|docker-compose|\.dockerignore|apps/worker|wrangler\.jsonc|/release/' "$LIST"; then
  echo "  [FAIL] 发现禁止内容"
else
  echo "  [OK] 未发现禁止内容"
fi
echo
echo "== 可执行位（install.sh） =="
tar -tvzf "$TB" | grep -E '/(install\.sh|deploy/linux/install\.sh)$' | sed 's/^/  /'
echo
echo "== 包内 docs/screenshots 与 samples 体积（解压后） =="
tar -tvzf "$TB" | awk '$6 ~ /docs\/screenshots\// {s+=$3} $6 ~ /docs\/samples\// {p+=$3} END {printf "  screenshots=%d bytes, samples=%d bytes\n", s, p}'
echo
echo "== 包内 README/TESTING 定稿标识 =="
CHECK="/tmp/ct-artifact-extract-check"
rm -rf "$CHECK" && mkdir -p "$CHECK"
tar -xzf "$TB" -C "$CHECK" christmas-tree-1.1.0/README.md christmas-tree-1.1.0/docs/TESTING.md christmas-tree-1.1.0/docs/DEPLOYMENT.md 2>/dev/null
grep -q '真实验证' "$CHECK/christmas-tree-1.1.0/README.md" && echo "  [OK] README 含「真实验证」定稿措辞" || echo "  [WARN] README 未找到「真实验证」"
grep -q '交付与部署验证' "$CHECK/christmas-tree-1.1.0/docs/TESTING.md" && echo "  [OK] TESTING 含 §6 交付与部署验证" || echo "  [WARN] TESTING 未找到交付验证章节"
grep -q 'Linux 一键安装' "$CHECK/christmas-tree-1.1.0/docs/DEPLOYMENT.md" && echo "  [OK] DEPLOYMENT 为新版（无 Docker、Linux 一键安装）" || echo "  [WARN] DEPLOYMENT 内容异常"
rm -rf "$CHECK"
echo
echo "== release 目录状态 =="
ls -A "$REL" | tr '\n' ' '; echo
[[ ! -d "$REL/.staging" && ! -d "$REL/.deps" && ! -d "$REL/.verify" ]] && echo "  [OK] 无 .staging/.deps/.verify 残留" || echo "  [WARN] 存在中间目录"
