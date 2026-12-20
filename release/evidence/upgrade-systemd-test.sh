#!/usr/bin/env bash
set -euo pipefail
REPO=/mnt/c/Users/wangh/OneDrive/Documents/deepseek-harness/gift-tree
BASE=/tmp/ct-upgrade-sys
rm -rf "$BASE"; mkdir -p "$BASE/old" "$BASE/upg"
echo "== extract old 1.1.0 + upgrade =="
tar -xzf "$REPO/release/christmas-tree-1.1.0-linux.tar.gz" -C "$BASE/old"
tar -xzf "$REPO/release/christmas-tree-1.1.1-upgrade-from-1.1.0.tar.gz" -C "$BASE/upg"
echo "== install 1.1.0 systemd to /opt/christmas-tree =="
cd "$BASE/old/christmas-tree-1.1.0"
bash ./install.sh --dir /opt/christmas-tree --port 18789 --admin-username admin --admin-password UpgradeSys2026 > "$BASE/install-110.log" 2>&1 || { tail -40 "$BASE/install-110.log"; exit 1; }
tail -3 "$BASE/install-110.log"
echo "== pre-upgrade systemd + health =="
systemctl is-active christmas-tree
curl -fsS http://127.0.0.1:18789/api/health; echo
echo "== pre-upgrade user/tree =="
U="presys_$(date +%s)"
C="$BASE/u.cookies"
curl -fsS -c "$C" -H 'Content-Type: application/json' -d "{\"username\":\"$U\",\"password\":\"PreSys2026\"}" http://127.0.0.1:18789/api/auth/register > "$BASE/reg.json"
UNLOCK=$(node -e 'console.log(new Date(Date.now()+600000).toISOString())')
curl -fsS -b "$C" -H 'Content-Type: application/json' -d "{\"title\":\"systemd 升级前的树\",\"unlockAt\":\"$UNLOCK\"}" http://127.0.0.1:18789/api/trees > "$BASE/tree.json"
SHARE=$(node -e 'const j=require("fs").readFileSync(process.argv[1],"utf8"); console.log(JSON.parse(j).tree.shareCode)' "$BASE/tree.json")
echo "share=$SHARE"
echo "== upgrade.sh (systemd) =="
cd "$BASE/upg/christmas-tree-1.1.1-upgrade"
bash ./upgrade.sh --dir /opt/christmas-tree --clarity-project-id claritysys123 > "$BASE/upgrade.log" 2>&1 || { tail -50 "$BASE/upgrade.log"; exit 1; }
tail -8 "$BASE/upgrade.log"
echo "== post checks =="
systemctl is-active christmas-tree
curl -fsS http://127.0.0.1:18789/api/health; echo
grep '^CLARITY_PROJECT_ID=' /opt/christmas-tree/.env
curl -fsS http://127.0.0.1:18789/ | grep -o 'name="clarity-project-id"[^>]*'
curl -fsS http://127.0.0.1:18789/api/trees/$SHARE | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{const j=JSON.parse(s); console.log("tree="+j.tree.title+" owner="+j.tree.ownerUsername);})'
echo "== cleanup systemd changes =="
systemctl stop christmas-tree || true
systemctl disable christmas-tree || true
rm -f /etc/systemd/system/christmas-tree.service
systemctl daemon-reload
userdel christmas-tree 2>/dev/null || true
groupdel christmas-tree 2>/dev/null || true
rm -rf /opt/christmas-tree "$BASE"
echo "cleanup done: unit=$(ls /etc/systemd/system/christmas-tree.service 2>/dev/null || echo removed) port=$(ss -ltn 2>/dev/null | grep 18789 || echo free)"
