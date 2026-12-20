#!/usr/bin/env bash
# WSL Arch Linux — 幂等重跑验证：保留已有 .env 与 data/，忽略首次配置参数，重启服务。
set -u
# WSL injects an HTTP proxy; make sure curl talks to 127.0.0.1 directly.
unset http_proxy https_proxy HTTP_PROXY HTTPS_PROXY all_proxy ALL_PROXY
export NO_PROXY=127.0.0.1,localhost no_proxy=127.0.0.1,localhost
DIR="/opt/christmas-tree"
BASE="http://127.0.0.1:18787"
PKG="/opt/ct-release-test/christmas-tree-1.1.0"
LOG="/root/ct-evidence-rerun.log"
PASS=0
FAIL=0
ok() { PASS=$((PASS + 1)); echo "  [PASS] $*"; }
bad() { FAIL=$((FAIL + 1)); echo "  [FAIL] $*"; }
assert_eq() { local name="$1" got="$2" want="$3"; if [[ "$got" == "$want" ]]; then ok "$name（$got）"; else bad "$name：期望 [$want]，实际 [$got]"; fi; }
assert_contains() { local name="$1" hay="$2" needle="$3"; if [[ "$hay" == *"$needle"* ]]; then ok "$name"; else bad "$name：未找到 [$needle]"; fi; }
assert_not_contains() { local name="$1" hay="$2" needle="$3"; if [[ "$hay" != *"$needle"* ]]; then ok "$name"; else bad "$name：不应出现 [$needle]"; fi; }

PW_OLD="$(sed -n 's/^ADMIN_PASSWORD=//p' "$DIR/.env")"
ENV_BEFORE="$(sha256sum "$DIR/.env" | cut -d' ' -f1)"
DB_EXISTS_BEFORE="$([[ -s "$DIR/data/tree.sqlite" ]] && echo yes || echo no)"
PID_BEFORE="$(systemctl show christmas-tree -p MainPID --value)"

echo "== 重跑前 =="
echo "  .env sha256: $ENV_BEFORE"
echo "  tree.sqlite: $DB_EXISTS_BEFORE（$(stat -c '%s bytes' "$DIR/data/tree.sqlite" 2>/dev/null)）"
echo "  MainPID: $PID_BEFORE"

echo
echo "== 执行：./install.sh --port 19999 --admin-password ShouldBeIgnored9 =="
( cd "$PKG" && ./install.sh --port 19999 --admin-password 'ShouldBeIgnored9' ) > "$LOG" 2>&1
rc=$?
echo "  exit=$rc（日志：$LOG）"
assert_eq "重跑退出码" "$rc" "0"

ENV_AFTER="$(sha256sum "$DIR/.env" | cut -d' ' -f1)"
assert_eq ".env 内容保持不变" "$ENV_AFTER" "$ENV_BEFORE"
assert_contains "日志提示保留已有 .env" "$(cat "$LOG")" "保留已有 .env"
assert_contains "日志提示 --port 被忽略" "$(cat "$LOG")" "被忽略： --port"
assert_contains "日志提示 --admin-password 被忽略" "$(cat "$LOG")" "--admin-password"
assert_not_contains "新传入的密码未被写入/打印" "$(cat "$LOG")" "ShouldBeIgnored9"
assert_not_contains "重跑未再次打印既有管理员密码" "$(cat "$LOG")" "$PW_OLD"
assert_contains "沿用现有配置端口 18787" "$(cat "$LOG")" "PORT=18787"
assert_contains "日志提示沿用管理员密码" "$(cat "$LOG")" "管理员密码保持不变"

PID_AFTER="$(systemctl show christmas-tree -p MainPID --value)"
echo "  MainPID after: $PID_AFTER"
if [[ -n "$PID_AFTER" && "$PID_AFTER" != "0" && "$PID_AFTER" != "$PID_BEFORE" ]]; then ok "服务已重启（PID 变化：$PID_BEFORE → $PID_AFTER）"; else bad "服务未重启？PID 前后：$PID_BEFORE → $PID_AFTER"; fi
assert_eq "服务 active" "$(systemctl is-active christmas-tree 2>&1)" "active"
assert_eq "端口仍为 18787（--port 19999 被忽略）" "$(curl -s -o /dev/null -w '%{http_code}' "$BASE/api/health")" "200"
assert_eq "19999 未被监听（--port 被忽略）" "$(ss -ltn 2>/dev/null | grep -c ':19999 ' || true)" "0"
assert_eq "data/tree.sqlite 仍存在" "$([[ -s "$DIR/data/tree.sqlite" ]] && echo yes || echo no)" "yes"
assert_eq "data/ 权限仍为 700" "$(stat -c '%a %U:%G' "$DIR/data")" "700 christmas-tree:christmas-tree"
assert_eq ".env 权限仍为 600" "$(stat -c '%a %U:%G' "$DIR/.env")" "600 christmas-tree:christmas-tree"

# Existing admin password in .env is still the active password (ADMIN_PASSWORD only seeds the first admin).
printf '{"username":"admin","password":"%s"}' "$PW_OLD" > /root/ct-evidence-login2.json
code="$(curl -s -o /root/ct-evidence-login2-resp.json -w '%{http_code}' -c /root/ct-evidence-cookies2.txt \
  -H 'Content-Type: application/json' -H "Origin: $BASE" --data-binary @/root/ct-evidence-login2.json "$BASE/api/auth/login")"
assert_eq "重跑后原管理员密码仍可登录" "$code" "200"
me="$(curl -fsS -b /root/ct-evidence-cookies2.txt "$BASE/api/auth/me" 2>&1)"
assert_contains "重跑后会话正常（admin）" "$me" '"role":"admin"'

echo
echo "== 重跑日志摘录（保留/忽略提示） =="
grep -E "保留已有|沿用现有配置|被忽略|管理员密码保持不变|健康检查通过|服务已启用" "$LOG" | sed 's/^/  /' || true

echo
echo "===== 结果：PASS=$PASS FAIL=$FAIL ====="
[[ "$FAIL" -eq 0 ]]
