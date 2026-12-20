#!/usr/bin/env bash
# ============================================================================
# Christmas Tree · 1.1.0 → 1.1.1 升级脚本
#
# 用法（在解压后的升级包目录内）：
#   sudo ./upgrade.sh                                  # 默认升级 /opt/christmas-tree
#   sudo ./upgrade.sh --clarity-project-id <ID>        # 同时启用 Microsoft Clarity
#   sudo ./upgrade.sh --dir /srv/christmas-tree
#   ./upgrade.sh --no-systemd --dir ~/christmas-tree   # 非 root nohup 安装
#
# 说明：
#   · 升级包只包含运行所需文件（与完整包相同的 apps/*/dist、生产依赖、install.sh…），
#     不含 docs/screenshots、docs/samples、源码、测试。
#   · 复用新版 install.sh 的“再次运行”升级流程：保留已有 .env 与 data/，覆盖应用文件、
#     刷新 systemd 单元并重启服务、执行健康检查。
#   · 额外做两件事：1) 保留/补齐 .env 中的 CLARITY_PROJECT_ID（可选 --clarity-project-id）；
#     2) 自动判断 systemd / nohup 安装方式。
#   · 不会删除 .env、data/、run/、logs/ 或用户自定义文件；升级前建议先备份 data/。
# ============================================================================
set -Eeuo pipefail

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd -P)"
DIR="/opt/christmas-tree"
CLARITY=""
NO_SYSTEMD="0"
SERVICE_NAME="christmas-tree"

if [[ -t 1 && -z "${NO_COLOR:-}" ]]; then
  C_BOLD=$'\033[1m'; C_GREEN=$'\033[32m'; C_YELLOW=$'\033[33m'; C_RED=$'\033[31m'; C_RESET=$'\033[0m'
else
  C_BOLD=''; C_GREEN=''; C_YELLOW=''; C_RED=''; C_RESET=''
fi
info() { printf '%s==>%s %s\n' "${C_BOLD}${C_GREEN}" "${C_RESET}" "$*"; }
ok() { printf '  %s✓%s %s\n' "${C_GREEN}" "${C_RESET}" "$*"; }
warn() { printf '  %s!%s %s\n' "${C_YELLOW}" "${C_RESET}" "$*" >&2; }
die() { printf '\n%s[错误]%s %s\n' "${C_RED}" "${C_RESET}" "$*" >&2; exit 1; }

usage() {
  cat <<'EOF'
Christmas Tree · 1.1.0 → 1.1.1 升级脚本

用法：
  sudo ./upgrade.sh [选项]
  ./upgrade.sh --no-systemd --dir ~/christmas-tree

选项：
  --dir DIR                  已安装的 Christmas Tree 目录（默认 /opt/christmas-tree）
  --clarity-project-id ID    写入/更新 .env 的 CLARITY_PROJECT_ID（Microsoft Clarity 项目 ID）
  --no-systemd               明确按 nohup 方式升级；未检测到 systemd 单元时会自动启用
  --help, -h                 显示本帮助

升级内容（1.1.1）：
  · 新增 Microsoft Clarity 集成（可选；设置 CLARITY_PROJECT_ID 后启用；/admin 不录制，
    确认码/账号设置/拆信/祝福册/导出弹层已屏蔽）。
  · 站点页脚与后台页脚新增开发者联系方式 QQ：3888648198。
  · 保留 1.1.0 的全部功能与数据；不需要数据库迁移。

升级前建议备份：
  cd /opt/christmas-tree && sudo -u christmas-tree -H node apps/server/dist/cli.js backup
  （nohup 安装时直接：cd ~/christmas-tree && node apps/server/dist/cli.js backup）

Clarity 项目 ID 可在 https://clarity.microsoft.com 创建项目后获得；不设置则不会加载任何
Clarity 脚本、也不会向 Microsoft 发送数据。设置后请重启服务生效。
EOF
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --dir) [[ $# -ge 2 ]] || die "--dir 需要参数"; DIR="$2"; shift 2 ;;
    --dir=*) DIR="${1#*=}"; shift ;;
    --clarity-project-id) [[ $# -ge 2 ]] || die "--clarity-project-id 需要参数"; CLARITY="$2"; shift 2 ;;
    --clarity-project-id=*) CLARITY="${1#*=}"; shift ;;
    --no-systemd) NO_SYSTEMD="1"; shift ;;
    --help|-h) usage; exit 0 ;;
    *) die "未知选项：$1（使用 --help 查看用法）" ;;
  esac
done

[[ -n "${DIR}" ]] || die "--dir 不能为空"
DIR="${DIR%/}"
[[ -n "${DIR}" ]] || die "--dir 不能是根目录"
[[ -d "${DIR}" ]] || die "安装目录不存在：${DIR}。全新安装请解压完整包并运行 install.sh。"
[[ -f "${DIR}/.env" ]] || die "${DIR} 下找不到 .env，无法确认这是 Christmas Tree 安装目录。"
[[ -f "${DIR}/apps/server/dist/index.js" ]] || die "${DIR} 下找不到 apps/server/dist/index.js；请确认 --dir 指向正确的安装目录。"

if [[ -n "${CLARITY}" && ! "${CLARITY}" =~ ^[A-Za-z0-9]{4,64}$ ]]; then
  die "--clarity-project-id 格式不正确（应为 4–64 位字母/数字，通常约 10 位）；请到 clarity.microsoft.com 复制项目 ID。"
fi

# ---- 判断安装方式 ----
# 以 systemd 单元里的 WorkingDirectory 是否等于 --dir 为准：机器上可能存在指向
# 其它目录的旧单元（例如测试/另一次安装），不能仅凭单元存在就按 systemd 升级。
unit_path="/etc/systemd/system/${SERVICE_NAME}.service"
unit_dir=""
if [[ -f "${unit_path}" ]]; then
  unit_dir="$(sed -n 's/^WorkingDirectory=//p' "${unit_path}" | head -n 1)"
  unit_dir="${unit_dir%/}"
fi

if [[ "${NO_SYSTEMD}" == "1" ]]; then
  mode_label="nohup（显式 --no-systemd）"
elif [[ -n "${unit_dir}" && "${unit_dir}" == "${DIR}" ]]; then
  [[ "${EUID}" -eq 0 ]] || die "检测到 systemd 服务 ${SERVICE_NAME}.service（WorkingDirectory=${unit_dir}），请使用 sudo ./upgrade.sh 升级。"
  mode_label="systemd (${unit_path})"
else
  if [[ -f "${unit_path}" ]]; then
    warn "发现 ${unit_path}，但其 WorkingDirectory=${unit_dir:-<空>} 与 --dir ${DIR} 不一致；按 nohup 方式升级。"
    warn "如果确实要升级该 systemd 服务，请把 --dir 指向它的 WorkingDirectory（例如 /opt/christmas-tree）。"
  else
    warn "未检测到 ${unit_path}，将按 nohup 方式升级（等同 --no-systemd）。"
  fi
  NO_SYSTEMD="1"
  if [[ "${EUID}" -ne 0 && ! -w "${DIR}" ]]; then
    die "当前用户对 ${DIR} 没有写权限；请使用 sudo ./upgrade.sh 或修正目录权限。"
  fi
  mode_label="nohup"
fi

# ---- CLARITY_PROJECT_ID：保留已有值；缺失时补齐；传入时更新 ----
env_file="${DIR}/.env"
if grep -qE '^[[:space:]]*CLARITY_PROJECT_ID=' "${env_file}"; then
  if [[ -n "${CLARITY}" ]]; then
    # 仅替换该行；值已校验为字母数字，sed 分隔符安全。
    if sed -i -E "s|^[[:space:]]*CLARITY_PROJECT_ID=.*|CLARITY_PROJECT_ID=${CLARITY}|" "${env_file}" 2>/dev/null; then :; else
      # BSD/macOS 风格兜底（Linux 上通常不会走到）。
      sed -i '' -E "s|^[[:space:]]*CLARITY_PROJECT_ID=.*|CLARITY_PROJECT_ID=${CLARITY}|" "${env_file}" || die "更新 .env 的 CLARITY_PROJECT_ID 失败。"
    fi
    ok "CLARITY_PROJECT_ID 已更新（${CLARITY}）"
  else
    existing_clarity="$(grep -E '^[[:space:]]*CLARITY_PROJECT_ID=' "${env_file}" | head -n 1 | cut -d= -f2- | tr -d '[:space:]"')"
    if [[ -n "${existing_clarity}" ]]; then
      ok "保留已有 CLARITY_PROJECT_ID（${existing_clarity}）"
    else
      warn "当前未设置 CLARITY_PROJECT_ID；Clarity 不会加载。可稍后编辑 ${env_file} 或使用 --clarity-project-id 重新执行升级。"
    fi
  fi
else
  {
    printf '\n# Microsoft Clarity 项目 ID（clarity.microsoft.com；留空 = 不加载 Clarity）\n'
    printf 'CLARITY_PROJECT_ID=%s\n' "${CLARITY}"
  } >> "${env_file}"
  chmod 600 "${env_file}" 2>/dev/null || true
  if [[ -n "${CLARITY}" ]]; then
    ok "已向 .env 写入 CLARITY_PROJECT_ID（${CLARITY}）"
  else
    warn "已向 .env 追加空的 CLARITY_PROJECT_ID；Clarity 暂不加载。填入项目 ID 后重启服务即可启用。"
  fi
fi

info "升级 Christmas Tree 1.1.0 → 1.1.1（${mode_label}）"
printf '  安装目录：%s\n' "${DIR}"
printf '  保留内容：.env、data/、run/、logs/ 与用户自定义文件\n'
printf '  更新内容：apps/*/dist、node_modules、scripts、docs 等（由 install.sh 完成）\n'

declare -a INSTALL_ARGS=(--dir "${DIR}")
if [[ "${NO_SYSTEMD}" == "1" ]]; then INSTALL_ARGS+=(--no-systemd); fi

bash "${SCRIPT_DIR}/install.sh" "${INSTALL_ARGS[@]}" || die "升级过程失败；应用文件可能已部分更新，请根据上方错误处理后重新运行 upgrade.sh（幂等）。"

printf '\n'
ok "Christmas Tree 已升级到 1.1.1"
if [[ -n "${CLARITY}" ]]; then
  ok "Microsoft Clarity 已启用（项目 ID：${CLARITY}）；公开页面将加载 Clarity，/admin 不录制，敏感弹层已屏蔽。"
else
  warn "尚未设置 Microsoft Clarity 项目 ID。编辑 ${DIR}/.env，把 CLARITY_PROJECT_ID= 改为你的项目 ID，然后重启服务（systemd: sudo systemctl restart ${SERVICE_NAME}；nohup 见下）。"
fi
printf '  · 查看状态：sudo systemctl status %s   （nohup：查看 %s/run 与 %s/logs）\n' "${SERVICE_NAME}" "${DIR}" "${DIR}"
printf '  · 修改配置后重启：sudo systemctl restart %s\n' "${SERVICE_NAME}"
printf '  · 开发者 QQ：3888648198\n'
