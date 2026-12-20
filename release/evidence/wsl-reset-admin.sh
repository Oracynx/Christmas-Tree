#!/usr/bin/env bash
# WSL Arch Linux — 验证 CLI reset-admin（--password-stdin）与旧密码失效、新密码可登录。
set -u
unset http_proxy https_proxy HTTP_PROXY HTTPS_PROXY all_proxy ALL_PROXY
export NO_PROXY=127.0.0.1,localhost no_proxy=127.0.0.1,localhost
DIR="/opt/christmas-tree"
BASE="http://127.0.0.1:18787"
NODE="$(command -v node)"
PASS=0
FAIL=0
ok() { PASS=$((PASS + 1)); echo "  [PASS] $*"; }
bad() { FAIL=$((FAIL + 1)); echo "  [FAIL] $*"; }
assert_eq() { local name="$1" got="$2" want="$3"; if [[ "$got" == "$want" ]]; then ok "$name（$got）"; else bad "$name：期望 [$want]，实际 [$got]"; fi; }
assert_contains() { local name="$1" hay="$2" needle="$3"; if [[ "$hay" == *"$needle"* ]]; then ok "$name"; else bad "$name：未找到 [$needle]"; fi; }

OLD_PW="$(sed -n 's/^ADMIN_PASSWORD=//p' "$DIR/.env")"
NEW_PW="ResetPass2026x"

echo "== 重置前：旧密码登录 =="
printf '{"username":"admin","password":"%s"}' "$OLD_PW" > /root/ct-reset-old.json
old_code_before="$(curl -s -o /dev/null -w '%{http_code}' -H 'Content-Type: application/json' -H "Origin: $BASE" \
  --data-binary @/root/ct-reset-old.json "$BASE/api/auth/login")"
assert_eq "重置前旧密码可登录" "$old_code_before" "200"

echo
echo "== 执行 CLI：reset-admin --username admin --password-stdin（服务用户身份） =="
reset_out="$(cd "$DIR" && printf '%s\n' "$NEW_PW" | runuser -u christmas-tree -- "$NODE" apps/server/dist/cli.js reset-admin --username admin --password-stdin 2>&1)"
reset_rc=$?
echo "$reset_out" | sed 's/^/  /'
assert_eq "reset-admin 退出码" "$reset_rc" "0"
assert_contains "输出提示已重置" "$reset_out" "已重置管理员"

echo
echo "== 重置后：旧密码应失败、新密码应成功 =="
old_code="$(curl -s -o /root/ct-reset-old-resp.json -w '%{http_code}' -H 'Content-Type: application/json' -H "Origin: $BASE" \
  --data-binary @/root/ct-reset-old.json "$BASE/api/auth/login")"
assert_eq "旧密码登录被拒绝（401）" "$old_code" "401"
assert_contains "旧密码返回 INVALID_CREDENTIALS" "$(cat /root/ct-reset-old-resp.json 2>/dev/null)" "INVALID_CREDENTIALS"

printf '{"username":"admin","password":"%s"}' "$NEW_PW" > /root/ct-reset-new.json
new_code="$(curl -s -o /root/ct-reset-new-resp.json -w '%{http_code}' -c /root/ct-reset-cookies.txt \
  -H 'Content-Type: application/json' -H "Origin: $BASE" --data-binary @/root/ct-reset-new.json "$BASE/api/auth/login")"
assert_eq "新密码登录成功（200）" "$new_code" "200"
assert_contains "新密码登录响应 role=admin" "$(cat /root/ct-reset-new-resp.json 2>/dev/null)" '"role":"admin"'
assert_contains "身份确认码仍在" "$(cat /root/ct-reset-new-resp.json 2>/dev/null)" '"recoveryCode"'

# 说明：.env 中 ADMIN_PASSWORD 仍是初始值（仅首次初始化使用），不会被 CLI 改写；这是预期行为。
env_pw="$(sed -n 's/^ADMIN_PASSWORD=//p' "$DIR/.env")"
assert_eq ".env 中 ADMIN_PASSWORD 保持初始值（不随重置改写）" "$([ "$env_pw" = "$OLD_PW" ] && echo yes || echo no)" "yes"
assert_contains "重置后服务仍 active" "$(systemctl is-active christmas-tree)" "active"

# 后续测试脚本（domain/nohup）使用独立的目录与密码，不依赖此管理员；记录新密码到临时文件供参考。
printf '%s\n' "$NEW_PW" > /root/ct-reset-newpw.txt
chmod 600 /root/ct-reset-newpw.txt

echo
echo "===== 结果：PASS=$PASS FAIL=$FAIL ====="
[[ "$FAIL" -eq 0 ]]
