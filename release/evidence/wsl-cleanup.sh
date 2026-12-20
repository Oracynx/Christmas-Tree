#!/usr/bin/env bash
# WSL Arch Linux — 清理本次发布验证产生的全部系统改动（测试服务、用户、目录、--install-node 安装的 Node）。
# 保留仓库 release/evidence/ 里的日志证据。由 root 运行。
set -u
echo "== 停止/禁用测试服务 =="
systemctl disable --now christmas-tree 2>/dev/null || true
rm -f /etc/systemd/system/christmas-tree.service
systemctl daemon-reload 2>/dev/null || true
systemctl reset-failed christmas-tree 2>/dev/null || true

echo "== 停止 nohup 测试进程 =="
if [[ -f /tmp/ct-nohup/run/christmas-tree.pid ]]; then
  kill "$(cat /tmp/ct-nohup/run/christmas-tree.pid)" 2>/dev/null || true
fi

echo "== 删除测试用户与组 =="
if id -u christmas-tree >/dev/null 2>&1; then userdel christmas-tree 2>/dev/null || true; fi
if getent group christmas-tree >/dev/null 2>&1; then groupdel christmas-tree 2>/dev/null || true; fi

echo "== 删除测试目录与临时文件 =="
rm -rf /opt/christmas-tree /opt/christmas-tree-domain /opt/christmas-tree-nohup /opt/ct-release-test /opt/not-a-tree \
  /tmp/ct-nohup /tmp/ct-nohup-* /tmp/ct-sys /tmp/ct-release /tmp/ct-edge /tmp/ct-final \
  /root/ct-logs /root/ct-evidence-* /root/ct-reset-* /root/ct-domain-* /root/ct-nohup-* /root/.npm

echo "== 移除验证期间 --install-node 安装的 Node（恢复 WSL 测试前状态） =="
rm -f /usr/local/bin/node /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack
rm -rf /usr/local/lib/nodejs

echo
echo "== 清理后状态 =="
echo "  systemd unit: $([[ -e /etc/systemd/system/christmas-tree.service ]] && echo EXISTS || echo removed)"
echo "  service active: $(systemctl is-active christmas-tree 2>&1 || true)"
echo "  user: $(id christmas-tree 2>&1 || true)"
echo "  /opt: $(ls -A /opt 2>/dev/null | tr '\n' ' ')"
echo "  node: $(command -v node 2>/dev/null || echo REMOVED)"
echo "  /usr/local/bin node*: $(ls /usr/local/bin 2>/dev/null | grep -E '^(node|npm|npx|corepack)$' | tr '\n' ' ' || true)"
echo "  npm cache: $([[ -d /root/.npm ]] && echo exists || echo removed)"
echo "  repo evidence logs: $(ls /mnt/c/Users/wangh/OneDrive/Documents/deepseek-harness/gift-tree/release/evidence/*.log 2>/dev/null | wc -l) files"
