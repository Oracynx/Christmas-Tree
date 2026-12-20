#!/usr/bin/env bash
# WSL Arch Linux — 验证 systemd 安装结果（默认 IP 模式，/opt/christmas-tree，端口 18787）
# 由 root 运行；输出直接作为证据日志。
set -u
# WSL injects an HTTP proxy; make sure curl talks to 127.0.0.1 directly.
unset http_proxy https_proxy HTTP_PROXY HTTPS_PROXY all_proxy ALL_PROXY
export NO_PROXY=127.0.0.1,localhost no_proxy=127.0.0.1,localhost
BASE="http://127.0.0.1:18787"
DIR="/opt/christmas-tree"
NODE="$(command -v node)"
PASS=0
FAIL=0
ok() { PASS=$((PASS + 1)); echo "  [PASS] $*"; }
bad() { FAIL=$((FAIL + 1)); echo "  [FAIL] $*"; }
section() { echo; echo "== $* =="; }
assert_eq() {
  local name="$1" got="$2" want="$3"
  if [[ "$got" == "$want" ]]; then ok "$name（$got）"; else bad "$name：期望 [$want]，实际 [$got]"; fi
}
assert_contains() {
  local name="$1" hay="$2" needle="$3"
  if [[ "$hay" == *"$needle"* ]]; then ok "$name"; else bad "$name：未找到 [$needle]（实际：${hay:0:160}）"; fi
}

section "服务状态与 systemd 单元"
# WSL 刚启动时 network-online.target 可能仍在等待，给服务最多 30 秒进入 active。
for _ in $(seq 1 30); do
  systemctl is-active --quiet christmas-tree 2>/dev/null && break
  sleep 1
done
assert_eq "systemctl is-active" "$(systemctl is-active christmas-tree 2>&1)" "active"
assert_eq "systemctl is-enabled" "$(systemctl is-enabled christmas-tree 2>&1)" "enabled"
assert_eq "User" "$(systemctl show christmas-tree -p User --value)" "christmas-tree"
assert_eq "Group" "$(systemctl show christmas-tree -p Group --value)" "christmas-tree"
assert_eq "WorkingDirectory" "$(systemctl show christmas-tree -p WorkingDirectory --value)" "$DIR"
assert_eq "UMask" "$(systemctl show christmas-tree -p UMask --value)" "0077"
assert_eq "MemoryMax" "$(systemctl show christmas-tree -p MemoryMax --value)" "536870912"
assert_contains "ExecStart 使用绝对 Node 路径" "$(systemctl show christmas-tree -p ExecStart --value)" "path=/usr/local/bin/node"
unit_file="$(systemctl show christmas-tree -p FragmentPath --value)"
assert_eq "unit 文件路径" "$unit_file" "/etc/systemd/system/christmas-tree.service"
assert_contains "unit 含 Restart=on-failure" "$(cat "$unit_file")" "Restart=on-failure"
assert_contains "unit 含 ProtectSystem=full" "$(cat "$unit_file")" "ProtectSystem=full"
assert_contains "unit 含 ReadWritePaths=data" "$(cat "$unit_file")" "ReadWritePaths=$DIR/data"

proc_line="$(ps -eo user:20,pid,args | grep -E '[a]pps/server/dist/index.js' | head -1)"
echo "  进程：$proc_line"
assert_contains "进程以 christmas-tree 用户运行" "$proc_line" "christmas-tree"

section "权限（.env 600 / data 700 / SQLite 600）"
assert_eq "安装目录" "$(stat -c '%a %U:%G' "$DIR")" "755 root:root"
assert_eq ".env" "$(stat -c '%a %U:%G' "$DIR/.env")" "600 christmas-tree:christmas-tree"
assert_eq "data/" "$(stat -c '%a %U:%G' "$DIR/data")" "700 christmas-tree:christmas-tree"
assert_eq "tree.sqlite" "$(stat -c '%a %U:%G' "$DIR/data/tree.sqlite")" "600 christmas-tree:christmas-tree"
assert_eq "应用文件（server dist）" "$(stat -c '%a %U:%G' "$DIR/apps/server/dist/index.js")" "644 root:root"

section "HTTP 服务（127.0.0.1:18787）"
health="$(curl -fsS "$BASE/api/health" 2>&1)"
assert_contains "GET /api/health" "$health" '"ok":true'
home="$(curl -fsS -H 'Accept: text/html' "$BASE/" 2>&1)"
assert_contains "GET / 含品牌标题" "$home" "Christmas Tree"
assert_contains "GET / 含 SPA 挂载点" "$home" 'id="root"'
asset="$(printf '%s' "$home" | grep -oE 'src="/assets/[^"]+\.js"' | head -1 | sed -E 's/src="([^"]+)"/\1/')"
assert_eq "首页引用的 JS 资源（$asset）HTTP" "$(curl -s -o /dev/null -w '%{http_code}' "$BASE$asset")" "200"
assert_eq "GET /admin HTTP" "$(curl -s -o /dev/null -w '%{http_code}' -H 'Accept: text/html' "$BASE/admin")" "200"

section "管理员登录与会话"
PW="$(sed -n 's/^ADMIN_PASSWORD=//p' "$DIR/.env")"
printf '{"username":"admin","password":"%s"}' "$PW" > /root/ct-evidence-login.json
login_code="$(curl -s -o /root/ct-evidence-login-resp.json -w '%{http_code}' -c /root/ct-evidence-cookies.txt \
  -H 'Content-Type: application/json' -H "Origin: $BASE" \
  --data-binary @/root/ct-evidence-login.json "$BASE/api/auth/login")"
assert_eq "POST /api/auth/login HTTP" "$login_code" "200"
assert_contains "登录响应 user.role=admin" "$(cat /root/ct-evidence-login-resp.json 2>/dev/null)" '"role":"admin"'
me="$(curl -fsS -b /root/ct-evidence-cookies.txt "$BASE/api/auth/me" 2>&1)"
assert_contains "GET /api/auth/me 带 Cookie → admin" "$me" '"role":"admin"'
assert_contains "会话 Cookie 已落盘到 curl cookie jar" "$(cat /root/ct-evidence-cookies.txt 2>/dev/null)" "127.0.0.1"

section "数据文件与在线备份（CLI，服务用户身份）"
assert_eq "data/tree.sqlite 存在且非空" "$([[ -s "$DIR/data/tree.sqlite" ]] && echo yes || echo no)" "yes"
backup_out="$(cd "$DIR" && runuser -u christmas-tree -- "$NODE" apps/server/dist/cli.js backup 2>&1)"
backup_rc=$?
assert_eq "备份命令退出码" "$backup_rc" "0"
assert_contains "备份输出" "$backup_out" "备份完成"
backup_file="$(ls -t "$DIR"/data/backups/*.sqlite 2>/dev/null | head -1)"
assert_contains "备份文件位于 data/backups" "$backup_file" "$DIR/data/backups/"
assert_eq "备份文件权限" "$(stat -c '%a %U:%G' "$backup_file" 2>/dev/null)" "600 christmas-tree:christmas-tree"
assert_eq "备份文件为 SQLite 格式" "$(head -c 15 "$backup_file" 2>/dev/null)" "SQLite format 3"
assert_eq "data/backups 目录权限" "$(stat -c '%a %U:%G' "$DIR/data/backups" 2>/dev/null)" "700 christmas-tree:christmas-tree"

echo
echo "===== 结果：PASS=$PASS FAIL=$FAIL ====="
[[ "$FAIL" -eq 0 ]]
