#!/usr/bin/env bash
set -euo pipefail
REPO=/mnt/c/Users/wangh/OneDrive/Documents/deepseek-harness/gift-tree
BASE=/tmp/ct-upgrade-e2e
rm -rf "$BASE"; mkdir -p "$BASE/old" "$BASE/upg"
echo "== node =="; node -v
echo "== extract old 1.1.0 + upgrade package =="
tar -xzf "$REPO/release/christmas-tree-1.1.0-linux.tar.gz" -C "$BASE/old"
tar -xzf "$REPO/release/christmas-tree-1.1.1-upgrade-from-1.1.0.tar.gz" -C "$BASE/upg"
echo "== install 1.1.0 (nohup, port 18888) =="
cd "$BASE/old/christmas-tree-1.1.0"
bash ./install.sh --no-systemd --dir "$BASE/app" --port 18888 --admin-username admin --admin-password UpgradeTest2026 > "$BASE/install-110.log" 2>&1 || { tail -40 "$BASE/install-110.log"; exit 1; }
tail -5 "$BASE/install-110.log"
echo "== pre-upgrade health =="
curl -fsS http://127.0.0.1:18888/api/health; echo
echo "== create pre-upgrade tree =="
U="preup_$(date +%s)"
COOKIE="$BASE/user.cookies"
curl -fsS -c "$COOKIE" -H 'Content-Type: application/json' -d "{\"username\":\"$U\",\"password\":\"PreUpgrade2026\"}" http://127.0.0.1:18888/api/auth/register > "$BASE/reg.json"
CODE=$(node -e 'const j=require("fs").readFileSync(process.argv[1],"utf8"); console.log(JSON.parse(j).user.recoveryCode)' "$BASE/reg.json")
echo "user=$U recoveryCode=$CODE"
UNLOCK=$(node -e 'console.log(new Date(Date.now()+600000).toISOString())')
curl -fsS -b "$COOKIE" -H 'Content-Type: application/json' -d "{\"title\":\"升级前种下的树\",\"unlockAt\":\"$UNLOCK\"}" http://127.0.0.1:18888/api/trees > "$BASE/tree.json"
SHARE=$(node -e 'const j=require("fs").readFileSync(process.argv[1],"utf8"); console.log(JSON.parse(j).tree.shareCode)' "$BASE/tree.json")
echo "shareCode=$SHARE"
echo "== run upgrade.sh --clarity-project-id =="
cd "$BASE/upg/christmas-tree-1.1.1-upgrade"
bash ./upgrade.sh --no-systemd --dir "$BASE/app" --clarity-project-id claritytest123 > "$BASE/upgrade.log" 2>&1 || { tail -60 "$BASE/upgrade.log"; exit 1; }
tail -16 "$BASE/upgrade.log"
echo "== post-upgrade health =="
curl -fsS http://127.0.0.1:18888/api/health; echo
echo "== env clarity =="
grep -E '^CLARITY_PROJECT_ID=' "$BASE/app/.env"
echo "== html clarity meta / csp =="
curl -fsS http://127.0.0.1:18888/ > "$BASE/home.html"
grep -o 'name="clarity-project-id"[^>]*' "$BASE/home.html" || true
curl -fsSI http://127.0.0.1:18888/ | grep -i '^content-security-policy' | grep -o 'clarity.ms' | head -1 || true
echo "== pre-upgrade tree survives =="
curl -fsS http://127.0.0.1:18888/api/trees/$SHARE | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{const j=JSON.parse(s); console.log("tree="+j.tree.title+" owner="+j.tree.ownerUsername);})'
echo "== pre-upgrade user can login =="
curl -fsS -c "$BASE/user2.cookies" -H 'Content-Type: application/json' -d "{\"username\":\"$U\",\"password\":\"PreUpgrade2026\"}" http://127.0.0.1:18888/api/auth/login | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{const j=JSON.parse(s); console.log("login="+j.user.username+" code="+j.user.recoveryCode);})'
echo "== bundle contains developer QQ =="
grep -Rl '3888648198' "$BASE/app/apps/web/dist/assets" | head -2
echo "== admin login and footer marker (js) =="
curl -fsS -c "$BASE/admin.cookies" -H 'Content-Type: application/json' -d '{"username":"admin","password":"UpgradeTest2026"}' http://127.0.0.1:18888/api/auth/login | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{const j=JSON.parse(s); console.log("admin="+j.user.username+" role="+j.user.role);})'
echo "== cleanup =="
ls -la "$BASE/app/run" 2>/dev/null || true
PID=$(cat "$BASE/app/run/christmas-tree.pid" 2>/dev/null || true)
if [ -n "${PID:-}" ]; then kill "$PID" 2>/dev/null || true; sleep 1; fi
pkill -f "$BASE/app/apps/server/dist/index.js" 2>/dev/null || true
sleep 1
(ss -ltn 2>/dev/null | grep 18888) || echo "port 18888 free"
rm -rf "$BASE"
echo "DONE"
