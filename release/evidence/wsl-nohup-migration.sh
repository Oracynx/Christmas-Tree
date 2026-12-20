#!/usr/bin/env bash
# WSL Arch Linux — 非 root 用户 nohup 模式（--no-systemd，/tmp/ct-nohup，端口 18887）
#   + 身份确认码旧库迁移（删除 recovery_code 列 → 重启自动回填 + 唯一索引）
# 由普通用户 wangh 运行（模拟非 root 部署）。
set -u
unset http_proxy https_proxy HTTP_PROXY HTTPS_PROXY all_proxy ALL_PROXY
export NO_PROXY=127.0.0.1,localhost no_proxy=127.0.0.1,localhost
PKG="/opt/ct-release-test/christmas-tree-1.1.0"
DIR="/tmp/ct-nohup"
PORT="18887"
BASE="http://127.0.0.1:${PORT}"
NODE="/usr/local/bin/node"
EV="/mnt/c/Users/wangh/OneDrive/Documents/deepseek-harness/gift-tree/release/evidence"
PASS=0
FAIL=0
ok() { PASS=$((PASS + 1)); echo "  [PASS] $*"; }
bad() { FAIL=$((FAIL + 1)); echo "  [FAIL] $*"; }
assert_eq() { local name="$1" got="$2" want="$3"; if [[ "$got" == "$want" ]]; then ok "$name（$got）"; else bad "$name：期望 [$want]，实际 [$got]"; fi; }
assert_contains() { local name="$1" hay="$2" needle="$3"; if [[ "$hay" == *"$needle"* ]]; then ok "$name"; else bad "$name：未找到 [$needle]（实际：${hay:0:200}）"; fi; }
assert_not_contains() { local name="$1" hay="$2" needle="$3"; if [[ "$hay" != *"$needle"* ]]; then ok "$name"; else bad "$name：不应出现 [$needle]"; fi; }

echo "== 1) 非 root nohup 全新安装：./install.sh --no-systemd --dir $DIR --port $PORT =="
( cd "$PKG" && ./install.sh --no-systemd --dir "$DIR" --port "$PORT" ) > /tmp/ct-nohup-install.log 2>&1
install_rc=$?
echo "  install_exit=$install_rc"
assert_eq "安装退出码（非 root）" "$install_rc" "0"
if [[ "$install_rc" -ne 0 ]]; then tail -n 30 /tmp/ct-nohup-install.log; echo "===== 结果：PASS=$PASS FAIL=$FAIL ====="; exit 1; fi
assert_contains "日志：nohup 后台方式" "$(cat /tmp/ct-nohup-install.log)" "nohup 后台方式"
assert_contains "日志：未出现 root 运行警告" "$(grep -c '以 root 身份运行' /tmp/ct-nohup-install.log || true)" "0"
assert_contains "日志：生成 .env 与一次性密码" "$(cat /tmp/ct-nohup-install.log)" "管理员密码"
assert_contains "日志：健康检查通过" "$(cat /tmp/ct-nohup-install.log)" "健康检查通过"

PID_FILE="$DIR/run/christmas-tree.pid"
LOG_FILE="$DIR/logs/christmas-tree.log"
assert_eq "PID 文件存在" "$([[ -s "$PID_FILE" ]] && echo yes || echo no)" "yes"
PID="$(cat "$PID_FILE")"
echo "  pid=$PID"
if kill -0 "$PID" 2>/dev/null; then ok "PID $PID 存活"; else bad "PID $PID 不存在"; fi
assert_contains "nohup 日志含服务启动信息" "$(cat "$LOG_FILE" 2>/dev/null)" "Christmas Tree"
assert_eq ".env 权限/属主" "$(stat -c '%a %U:%G' "$DIR/.env")" "600 wangh:wangh"
assert_eq "data 权限/属主" "$(stat -c '%a %U:%G' "$DIR/data")" "700 wangh:wangh"
assert_eq "tree.sqlite 权限" "$(stat -c '%a' "$DIR/data/tree.sqlite")" "600"
assert_eq "run/ 权限" "$(stat -c '%a' "$DIR/run")" "700"

echo
echo "== 2) 健康检查 / 首页 / 管理员登录 / 身份确认码 =="
assert_contains "GET /api/health" "$(curl -fsS "$BASE/api/health" 2>&1)" '"ok":true'
home="$(curl -fsS -H 'Accept: text/html' "$BASE/" 2>&1)"
assert_contains "GET / 标题" "$home" "Christmas Tree"
asset="$(printf '%s' "$home" | grep -oE 'src="/assets/[^"]+\.js"' | head -1 | sed -E 's/src="([^"]+)"/\1/')"
assert_eq "首页 JS 资源 HTTP" "$(curl -s -o /dev/null -w '%{http_code}' "$BASE$asset")" "200"
assert_eq "GET /admin HTTP" "$(curl -s -o /dev/null -w '%{http_code}' -H 'Accept: text/html' "$BASE/admin")" "200"

ADMIN_PW="$(sed -n 's/^ADMIN_PASSWORD=//p' "$DIR/.env")"
printf '{"username":"admin","password":"%s"}' "$ADMIN_PW" > /tmp/ct-nohup-admin.json
admin_login_code="$(curl -s -o /tmp/ct-nohup-admin-resp.json -w '%{http_code}' -c /tmp/ct-nohup-cookies.txt \
  -H 'Content-Type: application/json' -H "Origin: $BASE" --data-binary @/tmp/ct-nohup-admin.json "$BASE/api/auth/login")"
assert_eq "管理员登录 HTTP" "$admin_login_code" "200"
admin_code="$(sed -n 's/.*"recoveryCode":"\([^"]*\)".*/\1/p' /tmp/ct-nohup-admin-resp.json | head -1)"
echo "  admin recoveryCode=$admin_code"
if [[ "$admin_code" =~ ^[2-9A-HJ-NP-Z]{4}(-[2-9A-HJ-NP-Z]{4}){3}$ ]]; then ok "管理员 identity code 格式合法"; else bad "管理员 identity code 格式异常：$admin_code"; fi
assert_contains "GET /api/auth/me → admin" "$(curl -fsS -b /tmp/ct-nohup-cookies.txt "$BASE/api/auth/me" 2>&1)" '"role":"admin"'

echo
echo "== 3) 注册第二个用户（用于迁移回填多用户验证） =="
printf '{"username":"miguser","password":"MigUserPass2026"}' > /tmp/ct-nohup-reg.json
reg_code="$(curl -s -o /tmp/ct-nohup-reg-resp.json -w '%{http_code}' -H 'Content-Type: application/json' -H "Origin: $BASE" \
  --data-binary @/tmp/ct-nohup-reg.json "$BASE/api/auth/register")"
assert_eq "注册 miguser HTTP（201）" "$reg_code" "201"
mig_code_before="$(sed -n 's/.*"recoveryCode":"\([^"]*\)".*/\1/p' /tmp/ct-nohup-reg-resp.json | head -1)"
echo "  miguser recoveryCode（迁移前）=$mig_code_before"
if [[ "$mig_code_before" =~ ^[2-9A-HJ-NP-Z]{4}(-[2-9A-HJ-NP-Z]{4}){3}$ ]]; then ok "miguser identity code 格式合法"; else bad "miguser identity code 格式异常"; fi

echo
echo "== 4) 模拟旧库：停止服务，删除 recovery_code 列与唯一索引 =="
kill "$PID" 2>/dev/null || true
for _ in $(seq 1 20); do kill -0 "$PID" 2>/dev/null || break; sleep 0.3; done
rm -f "$PID_FILE"
"$NODE" -e '
  const { DatabaseSync } = require("node:sqlite");
  const db = new DatabaseSync(process.argv[1]);
  const cols = db.prepare("PRAGMA table_info(users)").all().map((r) => r.name);
  if (!cols.includes("recovery_code")) { console.log("recovery_code already absent"); db.close(); process.exit(0); }
  db.exec("PRAGMA wal_checkpoint(TRUNCATE)");
  db.exec("DROP INDEX IF EXISTS idx_users_recovery_code");
  db.exec("ALTER TABLE users DROP COLUMN recovery_code");
  const after = db.prepare("PRAGMA table_info(users)").all().map((r) => r.name);
  console.log("users columns after drop: " + after.join(","));
  db.close();
  if (after.includes("recovery_code")) process.exit(1);
' "$DIR/data/tree.sqlite"
drop_rc=$?
assert_eq "旧库模拟（recovery_code 列已删除）" "$drop_rc" "0"

echo
echo "== 5) 重新运行 install.sh --no-systemd（保留 .env/data；启动时自动迁移回填确认码） =="
( cd "$PKG" && ./install.sh --no-systemd --dir "$DIR" --port "$PORT" ) > /tmp/ct-nohup-migrate.log 2>&1
migrate_rc=$?
echo "  reinstall_exit=$migrate_rc"
assert_eq "重跑（迁移）退出码" "$migrate_rc" "0"
if [[ "$migrate_rc" -ne 0 ]]; then tail -n 30 /tmp/ct-nohup-migrate.log; fi
assert_contains "日志：保留已有 .env" "$(cat /tmp/ct-nohup-migrate.log)" "保留已有 .env"
assert_contains "日志：健康检查通过" "$(cat /tmp/ct-nohup-migrate.log)" "健康检查通过"
assert_not_contains "重跑未再次打印管理员密码" "$(cat /tmp/ct-nohup-migrate.log)" "$ADMIN_PW"
assert_contains "GET /api/health（迁移后）" "$(curl -fsS "$BASE/api/health" 2>&1)" '"ok":true'

echo
echo "== 6) 迁移后：管理员登录、两个账号的确认码已回填且唯一、可继续登录 =="
mig_admin_login="$(curl -s -o /tmp/ct-nohup-admin2-resp.json -w '%{http_code}' -c /tmp/ct-nohup-cookies2.txt \
  -H 'Content-Type: application/json' -H "Origin: $BASE" --data-binary @/tmp/ct-nohup-admin.json "$BASE/api/auth/login")"
assert_eq "迁移后管理员登录 HTTP" "$mig_admin_login" "200"
assert_contains "迁移后管理员登录响应含 recoveryCode" "$(cat /tmp/ct-nohup-admin2-resp.json 2>/dev/null)" '"recoveryCode"'

users_json="$(curl -fsS -b /tmp/ct-nohup-cookies2.txt "$BASE/api/admin/users?limit=50" 2>&1)"
echo "$users_json" > /tmp/ct-nohup-users.json
"$NODE" -e '
  const fs = require("node:fs");
  const data = JSON.parse(fs.readFileSync("/tmp/ct-nohup-users.json", "utf8"));
  const users = data.users || [];
  const pattern = /^[2-9A-HJ-NP-Z]{4}(-[2-9A-HJ-NP-Z]{4}){3}$/;
  const admin = users.find((u) => u.username === "admin");
  const mig = users.find((u) => u.username === "miguser");
  if (!admin || !mig) { console.error("missing users"); process.exit(1); }
  if (!pattern.test(admin.recoveryCode) || !pattern.test(mig.recoveryCode)) { console.error("bad format"); process.exit(1); }
  if (admin.recoveryCode === mig.recoveryCode) { console.error("duplicate codes"); process.exit(1); }
  console.log("admin=" + admin.recoveryCode + " miguser=" + mig.recoveryCode);
' > /tmp/ct-nohup-codes.txt
codes_rc=$?
if [[ "$codes_rc" -eq 0 ]]; then ok "管理端用户列表：两个账号确认码均已回填且格式合法、互不相同（$(cat /tmp/ct-nohup-codes.txt)）"; else bad "管理端用户列表确认码回填校验失败"; cat /tmp/ct-nohup-codes.txt; fi

"$NODE" -e '
  const { DatabaseSync } = require("node:sqlite");
  const db = new DatabaseSync(process.argv[1]);
  const cols = db.prepare("PRAGMA table_info(users)").all().map((r) => r.name);
  const rows = db.prepare("SELECT username, recovery_code FROM users ORDER BY username").all();
  const idx = db.prepare("SELECT name FROM sqlite_master WHERE type=\x27index\x27 AND name=\x27idx_users_recovery_code\x27").get();
  const bad = rows.filter((r) => !r.recovery_code);
  const distinct = new Set(rows.map((r) => r.recovery_code));
  console.log("column=" + cols.includes("recovery_code") + " rows=" + rows.length + " nonNull=" + (rows.length - bad.length) + " distinct=" + distinct.size + " index=" + Boolean(idx));
  db.close();
  if (!cols.includes("recovery_code") || bad.length > 0 || distinct.size !== rows.length || !idx) process.exit(1);
' "$DIR/data/tree.sqlite"
db_rc=$?
assert_eq "SQLite：recovery_code 列/回填/唯一/索引" "$db_rc" "0"

printf '{"username":"miguser","password":"MigUserPass2026"}' > /tmp/ct-nohup-miglogin.json
mig_login="$(curl -s -o /tmp/ct-nohup-miglogin-resp.json -w '%{http_code}' -H 'Content-Type: application/json' -H "Origin: $BASE" \
  --data-binary @/tmp/ct-nohup-miglogin.json "$BASE/api/auth/login")"
assert_eq "迁移后 miguser 仍可登录（200）" "$mig_login" "200"
assert_contains "miguser 登录响应含回填的 recoveryCode" "$(cat /tmp/ct-nohup-miglogin-resp.json 2>/dev/null)" '"recoveryCode"'

echo
echo "== 7) 停止 nohup 进程（清理前收尾） =="
if [[ -f "$PID_FILE" ]]; then
  kill "$(cat "$PID_FILE")" 2>/dev/null || true
  sleep 0.6
  rm -f "$PID_FILE"
  ok "已停止 nohup 测试进程"
fi

cp /tmp/ct-nohup-install.log /tmp/ct-nohup-migrate.log "$EV"/ 2>/dev/null || true
echo
echo "===== 结果：PASS=$PASS FAIL=$FAIL ====="
[[ "$FAIL" -eq 0 ]]
