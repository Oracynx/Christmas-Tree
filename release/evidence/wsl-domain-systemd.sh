#!/usr/bin/env bash
# WSL Arch Linux — --domain 模式（systemd，独立目录 /opt/christmas-tree-domain，端口 18788）
# 验证：.env 反代安全项、仅监听 127.0.0.1、健康检查、首页 meta 使用 https 域名、
#       Cookie 带 Secure、管理员登录、身份确认码。由 root 运行。
set -u
unset http_proxy https_proxy HTTP_PROXY HTTPS_PROXY all_proxy ALL_PROXY
export NO_PROXY=127.0.0.1,localhost no_proxy=127.0.0.1,localhost
PKG="/opt/ct-release-test/christmas-tree-1.1.0"
DIR="/opt/christmas-tree-domain"
PORT="18788"
DOMAIN="tree.example.test"
BASE="http://127.0.0.1:${PORT}"
PW='DomainPass2026x'
LOG="/root/ct-logs/wsl-09-domain-systemd.log"
mkdir -p /root/ct-logs
PASS=0
FAIL=0
ok() { PASS=$((PASS + 1)); echo "  [PASS] $*"; }
bad() { FAIL=$((FAIL + 1)); echo "  [FAIL] $*"; }
assert_eq() { local name="$1" got="$2" want="$3"; if [[ "$got" == "$want" ]]; then ok "$name（$got）"; else bad "$name：期望 [$want]，实际 [$got]"; fi; }
assert_contains() { local name="$1" hay="$2" needle="$3"; if [[ "$hay" == *"$needle"* ]]; then ok "$name"; else bad "$name：未找到 [$needle]"; fi; }

echo "== 执行：./install.sh --dir $DIR --port $PORT --domain $DOMAIN --admin-password <已指定> =="
( cd "$PKG" && ./install.sh --dir "$DIR" --port "$PORT" --domain "$DOMAIN" --admin-password "$PW" ) > "$LOG" 2>&1
install_rc=$?
echo "  install_exit=$install_rc（日志：$LOG）"
assert_eq "安装退出码" "$install_rc" "0"
if [[ "$install_rc" -ne 0 ]]; then tail -n 30 "$LOG"; echo "===== 结果：PASS=$PASS FAIL=$FAIL ====="; exit 1; fi

echo
echo "== systemd 单元 =="
assert_eq "服务 active" "$(systemctl is-active christmas-tree 2>&1)" "active"
assert_eq "WorkingDirectory" "$(systemctl show christmas-tree -p WorkingDirectory --value)" "$DIR"
assert_contains "ExecStart 使用绝对 Node 路径" "$(systemctl show christmas-tree -p ExecStart --value)" "path=/usr/local/bin/node"
assert_contains "日志含 HTTPS 反代下一步提示" "$(cat "$LOG")" "HTTPS 反代模式"

echo
echo "== .env（--domain 自动配置） =="
env_file="$DIR/.env"
assert_eq "HOST" "$(sed -n 's/^HOST=//p' "$env_file")" "127.0.0.1"
assert_eq "PORT" "$(sed -n 's/^PORT=//p' "$env_file")" "$PORT"
assert_eq "PUBLIC_BASE_URL" "$(sed -n 's/^PUBLIC_BASE_URL=//p' "$env_file")" "https://${DOMAIN}"
assert_eq "COOKIE_SECURE" "$(sed -n 's/^COOKIE_SECURE=//p' "$env_file")" "true"
assert_eq "TRUST_PROXY" "$(sed -n 's/^TRUST_PROXY=//p' "$env_file")" "1"
assert_eq "ADMIN_USERNAME" "$(sed -n 's/^ADMIN_USERNAME=//p' "$env_file")" "admin"
assert_eq "ADMIN_PASSWORD（本次指定）" "$(sed -n 's/^ADMIN_PASSWORD=//p' "$env_file")" "$PW"
assert_eq ".env 权限/属主" "$(stat -c '%a %U:%G' "$env_file")" "600 christmas-tree:christmas-tree"
assert_eq "data 权限/属主" "$(stat -c '%a %U:%G' "$DIR/data")" "700 christmas-tree:christmas-tree"

echo
echo "== 仅监听本机回环（反代模式不应暴露 0.0.0.0） =="
listen="$(ss -ltn 2>/dev/null | grep ":${PORT} " || true)"
echo "  $listen"
assert_contains "监听 127.0.0.1:${PORT}" "$listen" "127.0.0.1:${PORT}"
if [[ "$listen" == *"0.0.0.0:${PORT}"* || "$listen" == *"*:${PORT}"* || "$listen" == *"[::]:${PORT}"* ]]; then
  bad "不应监听所有地址/公网：$listen"
else
  ok "未监听 0.0.0.0 / * / [::]"
fi

echo
echo "== HTTP 本机健康检查与首页 meta（PUBLIC_BASE_URL 生效） =="
health="$(curl -fsS "$BASE/api/health" 2>&1)"
assert_contains "GET /api/health" "$health" '"ok":true'
home="$(curl -fsS -H 'Accept: text/html' "$BASE/" 2>&1)"
assert_contains "首页标题" "$home" "Christmas Tree"
assert_contains "首页 meta 使用 https://${DOMAIN}" "$home" "https://${DOMAIN}"
assert_eq "GET /admin HTTP" "$(curl -s -o /dev/null -w '%{http_code}' -H 'Accept: text/html' "$BASE/admin")" "200"

echo
echo "== 管理员登录（Origin: https://${DOMAIN}）与 Secure Cookie =="
rm -f /root/ct-domain-headers.txt /root/ct-domain-body.json
printf '{"username":"admin","password":"%s"}' "$PW" > /root/ct-domain-login.json
login_code="$(curl -s -D /root/ct-domain-headers.txt -o /root/ct-domain-body.json -w '%{http_code}' \
  -H 'Content-Type: application/json' -H "Origin: https://${DOMAIN}" \
  --data-binary @/root/ct-domain-login.json "$BASE/api/auth/login")"
assert_eq "POST /api/auth/login HTTP（Origin=https 域名）" "$login_code" "200"
assert_contains "登录响应 role=admin" "$(cat /root/ct-domain-body.json 2>/dev/null)" '"role":"admin"'
assert_contains "登录响应含 recoveryCode" "$(cat /root/ct-domain-body.json 2>/dev/null)" '"recoveryCode"'
headers="$(cat /root/ct-domain-headers.txt)"
assert_contains "Set-Cookie 带 Secure" "$headers" "Secure"
assert_contains "Set-Cookie 带 HttpOnly" "$headers" "HttpOnly"
# 手动提取会话 cookie（curl 在 http 下不会自动回发 Secure cookie）
cookie_pair="$(printf '%s' "$headers" | tr -d '\r' | grep -i '^set-cookie: gt_session=' | head -1 | sed -E 's/^[Ss]et-[Cc]ookie:[[:space:]]*([^;]+).*/\1/')"
echo "  cookie name：${cookie_pair%%=*}"
me="$(curl -fsS -H "Cookie: ${cookie_pair}" "$BASE/api/auth/me" 2>&1)"
assert_contains "GET /api/auth/me（携带会话 Cookie）→ admin" "$me" '"role":"admin"'
assert_contains "/api/auth/me 含 recoveryCode" "$me" '"recoveryCode"'

echo
echo "== install 日志 / 下一步提示摘录 =="
grep -E 'HOST=|PUBLIC_BASE_URL=|COOKIE_SECURE=|TRUST_PROXY=|保留已有|已生成 .env|健康检查通过|HTTPS 反代模式|下一步|反代到' "$LOG" | sed 's/^/  /' | head -14 || true

echo
echo "===== 结果：PASS=$PASS FAIL=$FAIL ====="
[[ "$FAIL" -eq 0 ]]
