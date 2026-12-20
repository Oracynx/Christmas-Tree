#!/usr/bin/env bash
# ============================================================================
# Christmas Tree · Linux 一键安装脚本
#
# 用法（在解压后的发布包目录内）：
#   sudo ./install.sh --domain tree.example.com
#   sudo ./install.sh                          # 无域名：直接 http://<本机IP>:8787
#   ./install.sh --no-systemd --dir ~/christmas-tree --port 8787
#
# 功能：检查/可选安装 Node（≥22.13 可用，推荐 24 LTS）→ 复制应用文件 →
#       生成/保留 .env（随机强管理员密码）→ 固定 data/ 与 .env 权限 →
#       安装并启动 systemd 服务（无 systemd 或 --no-systemd 时降级 nohup）→
#       健康检查 → 输出访问地址与常用命令。
#
# 幂等：再次运行会更新应用文件、重新生成 systemd 单元并重启服务，但保留已有
#       .env 与 data/（不会覆盖管理员密码、配置和数据库）。
#
# 完整文档：docs/DEPLOYMENT.md
# 不会安装或改写 Nginx / Caddy 等反向代理；HTTPS 反代请按文档手动配置。
# ============================================================================
set -Eeuo pipefail

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd -P)"
DEFAULT_DIR="/opt/christmas-tree"
DEFAULT_PORT="8787"
SERVICE_NAME="christmas-tree"
SERVICE_USER="christmas-tree"
SERVICE_GROUP="christmas-tree"
DEFAULT_NODE_MAJOR="24"
# 运行要求：node:sqlite 自 v22.13.0 / v23.4.0 起不再需要 --experimental-sqlite。
# 安装器按有效下限检查：Node ≥ 22.13（22.13+ / 23.4+ / 24+；推荐 24 LTS）。
NODE_ENGINE_LABEL="≥ 22.13（22.13+ / 23.4+ / 24+；推荐 24 LTS）"

# ---------- 输出样式 ----------
if [[ -t 1 && -z "${NO_COLOR:-}" ]]; then
  C_BOLD=$'\033[1m'
  C_GREEN=$'\033[32m'
  C_YELLOW=$'\033[33m'
  C_RED=$'\033[31m'
  C_DIM=$'\033[2m'
  C_RESET=$'\033[0m'
else
  C_BOLD='' C_GREEN='' C_YELLOW='' C_RED='' C_DIM='' C_RESET=''
fi

info() { printf '%s==>%s %s\n' "${C_BOLD}${C_GREEN}" "${C_RESET}" "$*"; }
ok() { printf '  %s✓%s %s\n' "${C_GREEN}" "${C_RESET}" "$*"; }
warn() { printf '  %s!%s %s\n' "${C_YELLOW}" "${C_RESET}" "$*" >&2; }
die() {
  printf '\n%s[错误]%s %s\n' "${C_RED}" "${C_RESET}" "$*" >&2
  exit 1
}

CURRENT_STEP="初始化"
on_err() {
  local line="${1:-?}" code=$?
  printf '\n%s[错误]%s 安装未完成（步骤：%s；位置：第 %s 行；退出码：%s）。\n' \
    "${C_RED}" "${C_RESET}" "${CURRENT_STEP}" "${line}" "${code}" >&2
  printf '  请根据上方错误信息处理；故障排查见 docs/DEPLOYMENT.md（安装目录内也有 docs/）。\n' >&2
  exit "${code}"
}
step() {
  CURRENT_STEP="$*"
  info "$*"
}

CLEANUP_PATHS=()
cleanup() {
  local p
  for p in ${CLEANUP_PATHS[@]+"${CLEANUP_PATHS[@]}"}; do
    [[ -n "${p}" && -d "${p}" ]] && rm -rf -- "${p}" || true
  done
}
trap 'on_err $LINENO' ERR
trap cleanup EXIT

# ---------- 帮助 ----------
usage() {
  cat <<'EOF'
Christmas Tree · Linux 一键安装脚本

用法：
  sudo ./install.sh [选项]           # 默认安装为 systemd 服务（推荐）
  ./install.sh --no-systemd [选项]   # 不安装 systemd，以当前用户 nohup 后台运行

常用示例：
  sudo ./install.sh --domain tree.example.com
  sudo ./install.sh --public-url https://tree.example.com --admin-username admin
  sudo ./install.sh --port 8787 --dir /opt/christmas-tree
  ./install.sh --no-systemd --dir ~/christmas-tree --port 8787
  sudo ./install.sh --install-node --domain tree.example.com   # 自动安装 Node 24

选项：
  --dir DIR                 安装目录（默认 /opt/christmas-tree）
  --port PORT               服务监听端口（默认 8787；首次安装写入 .env）
  --domain DOMAIN           HTTPS 域名（如 tree.example.com 或 https://tree.example.com）：
                            写入 PUBLIC_BASE_URL=https://<domain>、COOKIE_SECURE=true、
                            TRUST_PROXY=1，HOST=127.0.0.1（配合本机 Nginx/Caddy 反代）
  --public-url URL          显式指定对外地址（http:// 或 https:// 开头，末尾不带 /）：
                            https 时默认 COOKIE_SECURE=true、TRUST_PROXY=1、HOST=127.0.0.1；
                            http 时默认 COOKIE_SECURE=false、TRUST_PROXY=0、HOST=0.0.0.0
  --admin-username NAME     初始管理员用户名（默认 admin）
  --admin-password PASS     初始管理员密码（默认随机生成并打印一次；8–72 位，含字母和数字；
                            支持字符：字母、数字与 ! @ % _ - + = . ?）
  --host HOST               覆盖监听地址（0.0.0.0 / 127.0.0.1 / :: 等）
  --trust-proxy VALUE       覆盖 TRUST_PROXY（0 / 1；仅在可信反代之后才设为 1）
  --cookie-secure VALUE     覆盖 COOKIE_SECURE（true / false / auto）
  --no-systemd              不安装 systemd 服务，改为 nohup 后台运行（写 PID / 日志）
  --install-node            当前没有可用 Node 时，自动下载官方 Node 24 二进制到 /usr/local
                            （需要 root、curl 或 wget、网络；也可用 NODE_MIRROR 指向镜像）
  --node-bin PATH           显式指定 Node 可执行文件（如 nvm 下的 .../bin/node）
  --help, -h                显示本帮助
  --version                 显示安装脚本 / 发布包版本

默认行为（未指定 --domain / --public-url 时）：
  自动探测本机 IP，PUBLIC_BASE_URL=http://<IP>:<PORT>、COOKIE_SECURE=false、TRUST_PROXY=0、
  HOST=0.0.0.0 —— 可直接用 http://<IP>:8787 访问；公网发布建议改用 --domain + HTTPS 反代。

环境变量：
  NODE_BIN                  同 --node-bin（显式指定 Node）
  NODE_MIRROR               --install-node 下载源，默认 https://nodejs.org/dist
                            国内可用 https://npmmirror.com/mirrors/node
  NODE_MAJOR                --install-node 安装的主版本，默认 24
  NODE_INSTALL_DIR          --install-node 安装前缀，默认 /usr/local
  NO_COLOR                  设为非空时禁用彩色输出

说明：
  · 首次安装：生成 .env（随机强管理员密码，仅打印一次）与 data/；.env 权限 600、data/ 权限 700。
  · 再次运行：保留已有 .env 与 data/（--port/--domain/--admin-* 等首次配置参数会被忽略），
    更新应用文件、刷新 systemd 单元并重启服务。修改配置请编辑 <安装目录>/.env 后重启。
  · systemd 模式会创建专用系统用户 christmas-tree；服务名 christmas-tree.service。
  · 无 systemd 或 --no-systemd 时以当前用户 nohup 启动：PID 在 <安装目录>/run/，
    日志在 <安装目录>/logs/。以 root 运行 nohup 模式仅建议用于容器/测试。
  · 本脚本不会安装或修改 Nginx / Caddy；HTTPS 反代请参考 docs/DEPLOYMENT.md、
    deploy/nginx.conf.example、deploy/Caddyfile.example。
EOF
}

# ---------- 参数解析 ----------
DIR=""
PORT=""
DOMAIN=""
PUBLIC_URL=""
ADMIN_USERNAME="admin"
ADMIN_PASSWORD=""
HOST_OVERRIDE=""
TRUST_PROXY_OVERRIDE=""
COOKIE_SECURE_OVERRIDE=""
NO_SYSTEMD=0
INSTALL_NODE=0
NODE_BIN_ARG=""
SET_PORT=0 SET_DOMAIN=0 SET_PUBLIC_URL=0 SET_ADMIN_USERNAME=0 SET_ADMIN_PASSWORD=0
SET_HOST=0 SET_TRUST_PROXY=0 SET_COOKIE_SECURE=0

read_package_version() {
  local file="${1:-}"
  local v=""
  if [[ -n "${file}" && -f "${file}" ]]; then
    v="$(sed -n 's/^[[:space:]]*"version":[[:space:]]*"\([^"]*\)".*/\1/p' "${file}" | head -n 1 || true)"
  fi
  printf '%s' "${v:-1.1.0}"
}

resolve_source_root() {
  local base="${SCRIPT_DIR}" cand
  for cand in "${base}" "${base}/../.." "${base}/.."; do
    if [[ -f "${cand}/apps/server/dist/index.js" && -f "${cand}/scripts/start.mjs" && -d "${cand}/node_modules/express" ]]; then
      (cd -- "${cand}" && pwd -P)
      return 0
    fi
  done
  return 1
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --dir)
      [[ $# -ge 2 ]] || die "--dir 需要一个参数"
      DIR="$2"; shift 2 ;;
    --dir=*) DIR="${1#*=}"; shift ;;
    --port)
      [[ $# -ge 2 ]] || die "--port 需要一个参数"
      PORT="$2"; SET_PORT=1; shift 2 ;;
    --port=*) PORT="${1#*=}"; SET_PORT=1; shift ;;
    --domain)
      [[ $# -ge 2 ]] || die "--domain 需要一个参数"
      DOMAIN="$2"; SET_DOMAIN=1; shift 2 ;;
    --domain=*) DOMAIN="${1#*=}"; SET_DOMAIN=1; shift ;;
    --public-url)
      [[ $# -ge 2 ]] || die "--public-url 需要一个参数"
      PUBLIC_URL="$2"; SET_PUBLIC_URL=1; shift 2 ;;
    --public-url=*) PUBLIC_URL="${1#*=}"; SET_PUBLIC_URL=1; shift ;;
    --admin-username)
      [[ $# -ge 2 ]] || die "--admin-username 需要一个参数"
      ADMIN_USERNAME="$2"; SET_ADMIN_USERNAME=1; shift 2 ;;
    --admin-username=*) ADMIN_USERNAME="${1#*=}"; SET_ADMIN_USERNAME=1; shift ;;
    --admin-password)
      [[ $# -ge 2 ]] || die "--admin-password 需要一个参数"
      ADMIN_PASSWORD="$2"; SET_ADMIN_PASSWORD=1; shift 2 ;;
    --admin-password=*) ADMIN_PASSWORD="${1#*=}"; SET_ADMIN_PASSWORD=1; shift ;;
    --host)
      [[ $# -ge 2 ]] || die "--host 需要一个参数"
      HOST_OVERRIDE="$2"; SET_HOST=1; shift 2 ;;
    --host=*) HOST_OVERRIDE="${1#*=}"; SET_HOST=1; shift ;;
    --trust-proxy)
      [[ $# -ge 2 ]] || die "--trust-proxy 需要一个参数"
      TRUST_PROXY_OVERRIDE="$2"; SET_TRUST_PROXY=1; shift 2 ;;
    --trust-proxy=*) TRUST_PROXY_OVERRIDE="${1#*=}"; SET_TRUST_PROXY=1; shift ;;
    --cookie-secure)
      [[ $# -ge 2 ]] || die "--cookie-secure 需要一个参数"
      COOKIE_SECURE_OVERRIDE="$2"; SET_COOKIE_SECURE=1; shift 2 ;;
    --cookie-secure=*) COOKIE_SECURE_OVERRIDE="${1#*=}"; SET_COOKIE_SECURE=1; shift ;;
    --node-bin)
      [[ $# -ge 2 ]] || die "--node-bin 需要一个参数"
      NODE_BIN_ARG="$2"; shift 2 ;;
    --node-bin=*) NODE_BIN_ARG="${1#*=}"; shift ;;
    --no-systemd) NO_SYSTEMD=1; shift ;;
    --install-node) INSTALL_NODE=1; shift ;;
    --help|-h) usage; exit 0 ;;
    --version)
      SRC_TMP="$(resolve_source_root || true)"
      V="$(read_package_version "${SRC_TMP}/package.json")"
      printf 'Christmas Tree %s · Linux 安装脚本\n' "${V}"
      exit 0 ;;
    --) shift; [[ $# -eq 0 ]] || die "不支持位置参数：$*（使用 --help 查看用法）"; break ;;
    -*) die "未知选项：$1（使用 --help 查看用法）" ;;
    *) die "不支持位置参数：$1（使用 --help 查看用法）" ;;
  esac
done

# ---------- 基础环境检查 ----------
[[ "$(uname -s)" == "Linux" ]] || die "本安装脚本仅支持 Linux（当前系统：$(uname -s)）。Windows 请在 WSL2 或 Linux 服务器上运行；macOS 请参考 docs/DEPLOYMENT.md 的手工部署方式。"

EUID_NOW="$(id -u)"
SRC_ROOT="$(resolve_source_root || true)"
[[ -n "${SRC_ROOT}" ]] || die "找不到发布包内容（需要 apps/server/dist/index.js、scripts/start.mjs 与 node_modules/express）。
  请在已解压的发布包目录内运行本脚本：
    tar -xzf christmas-tree-<版本>-linux.tar.gz
    cd christmas-tree-<版本>
    sudo ./install.sh --help
  如果从源码仓库安装，请先执行 npm ci && npm run build 后再运行。"

# 安装目录规范化
[[ -n "${DIR}" ]] || DIR="${DEFAULT_DIR}"
case "${DIR}" in
  /*) ;;
  *) DIR="$(pwd)/${DIR}" ;;
esac
while [[ "${DIR}" != "/" && "${DIR}" == */ ]]; do DIR="${DIR%/}"; done
[[ "${DIR}" != "/" ]] || die "--dir 不能是根目录 /"
[[ "${DIR}" != *[[:space:]]* ]] || die "--dir 不能包含空白字符：${DIR}"
if command -v realpath >/dev/null 2>&1; then
  DIR="$(realpath -m -- "${DIR}" 2>/dev/null || printf '%s' "${DIR}")"
fi

# 危险目录保护：安装脚本会替换 DIR 下的 apps/ packages/ node_modules/ 等子目录，
# systemd 模式还会 chown -R root:root DIR。绝不能把系统目录、用户主目录或已有无关目录当作安装目录。
case "${DIR}" in
  /|/bin|/boot|/dev|/etc|/home|/lib|/lib32|/lib64|/libx32|/media|/mnt|/opt|/proc|/root|/run|/sbin|/srv|/sys|/tmp|/usr|/var|/var/lib|/var/www|/var/tmp|/usr/local|/usr/local/bin|/etc/systemd|/etc/systemd/system)
    die "--dir 不能是系统目录或用户主目录：${DIR}。请使用独立目录，例如 /opt/christmas-tree 或 /srv/christmas-tree。" ;;
  /etc/*|/usr/*|/bin/*|/sbin/*|/lib/*|/lib32/*|/lib64/*|/libx32/*|/proc/*|/sys/*|/dev/*|/boot/*|/run/*|/root|/root/*)
    die "--dir 不能位于系统目录或 root 主目录内：${DIR}。请使用独立目录，例如 /opt/christmas-tree 或 /srv/christmas-tree。" ;;
esac
if [[ "${DIR}" =~ ^/home/[^/]+$ ]]; then
  die "--dir 不能是用户主目录本身：${DIR}。请使用其下的子目录，例如 ${DIR}/christmas-tree（或 /opt/christmas-tree）。"
fi
if [[ -e "${DIR}" || -L "${DIR}" ]]; then
  [[ -d "${DIR}" ]] || die "--dir 已存在但不是目录：${DIR}。"
  if [[ -n "$(ls -A -- "${DIR}" 2>/dev/null || true)" ]]; then
    has_marker=0
    for marker in apps/server/dist/index.js BUILD-INFO.json install.sh .env data/tree.sqlite; do
      if [[ -e "${DIR}/${marker}" ]]; then has_marker=1; break; fi
    done
    if [[ "${has_marker}" != "1" ]]; then
      die "安装目录 ${DIR} 已存在且非空，但不像 Christmas Tree 安装目录（未找到 apps/server/dist、.env、data/tree.sqlite、install.sh 等标记）。
  为避免误删无关文件已中止。请改用空目录或新路径（例如默认的 /opt/christmas-tree）；如确认要在该目录安装，请先手动清空它。"
    fi
  fi
fi

if [[ "${DIR}" == "${SRC_ROOT}" ]]; then
  IN_PLACE=1
else
  IN_PLACE=0
  if [[ "${DIR}" == "${SRC_ROOT}"/* ]]; then
    die "--dir 不能位于发布包目录内部（发布包：${SRC_ROOT}）。请改用独立目录，例如 /opt/christmas-tree。"
  fi
  if [[ "${SRC_ROOT}" == "${DIR}"/* ]]; then
    die "发布包位于安装目录内部（安装目录：${DIR}）。请先把压缩包解压到 /tmp 或用户目录，再运行 install.sh --dir ${DIR}。"
  fi
fi

# 端口校验
[[ -n "${PORT}" ]] || PORT="${DEFAULT_PORT}"
if ! [[ "${PORT}" =~ ^[0-9]+$ ]]; then
  die "--port 需为 1–65535 的整数：${PORT}"
fi
PORT="$((10#${PORT}))"
(( PORT >= 1 && PORT <= 65535 )) || die "--port 需为 1–65535 的整数：${PORT}"

# 域名 / 对外地址基本校验
if [[ -n "${DOMAIN}" && -n "${PUBLIC_URL}" ]]; then
  die "不能同时指定 --domain 与 --public-url，请二选一。"
fi
DOMAIN_MODE=0
if [[ -n "${DOMAIN}" ]]; then
  raw_domain="${DOMAIN}"
  dom_lc="${DOMAIN,,}"
  if [[ "${dom_lc}" == http://* || "${dom_lc}" == https://* ]]; then
    scheme="${dom_lc%%://*}"
    DOMAIN="${DOMAIN#*://}"
    [[ "${scheme}" == "https" ]] || die "--domain 用于 HTTPS 反代场景；如需 HTTP 地址请使用 --public-url http://...。"
  fi
  [[ "${DOMAIN}" != */* && "${DOMAIN}" != *'?'* && "${DOMAIN}" != *'#'* && "${DOMAIN}" != *'@'* ]] \
    || die "--domain 只接受域名（不要带路径/端口/参数）：${raw_domain}"
  if ! [[ "${DOMAIN}" =~ ^[A-Za-z0-9]([A-Za-z0-9.-]*[A-Za-z0-9])?$ ]] || [[ "${DOMAIN}" == *..* ]]; then
    die "--domain 不是合法域名：${raw_domain}（示例：tree.example.com）"
  fi
  DOMAIN_MODE=1
fi
if [[ -n "${PUBLIC_URL}" ]]; then
  while [[ "${PUBLIC_URL}" == */ ]]; do PUBLIC_URL="${PUBLIC_URL%/}"; done
  [[ "${PUBLIC_URL}" != *[[:space:]]* ]] || die "--public-url 不能包含空白字符：${PUBLIC_URL}"
  [[ "${PUBLIC_URL}" == http://* || "${PUBLIC_URL}" == https://* ]] \
    || die "--public-url 必须以 http:// 或 https:// 开头：${PUBLIC_URL}"
fi
if [[ -n "${HOST_OVERRIDE}" ]]; then
  [[ "${HOST_OVERRIDE}" != *[[:space:]]* ]] || die "--host 不能包含空白字符"
  [[ "${HOST_OVERRIDE}" =~ ^[A-Za-z0-9.:_-]+$ ]] || die "--host 不合法：${HOST_OVERRIDE}"
fi
if [[ -n "${TRUST_PROXY_OVERRIDE}" ]]; then
  TRUST_PROXY_OVERRIDE="${TRUST_PROXY_OVERRIDE,,}"
  [[ "${TRUST_PROXY_OVERRIDE}" =~ ^(0|1|true|false)$ ]] || die "--trust-proxy 只支持 0 / 1 / true / false：${TRUST_PROXY_OVERRIDE}"
fi
if [[ -n "${COOKIE_SECURE_OVERRIDE}" ]]; then
  COOKIE_SECURE_OVERRIDE="${COOKIE_SECURE_OVERRIDE,,}"
  [[ "${COOKIE_SECURE_OVERRIDE}" =~ ^(true|false|auto)$ ]] || die "--cookie-secure 只支持 true / false / auto：${COOKIE_SECURE_OVERRIDE}"
fi

ENV_EXISTS=0
if [[ -f "${DIR}/.env" ]]; then ENV_EXISTS=1; fi

# 运行模式：systemd / nohup
SYSTEMD_AVAILABLE=0
if [[ -d /run/systemd/system ]] && command -v systemctl >/dev/null 2>&1; then
  SYSTEMD_AVAILABLE=1
fi
if [[ "${NO_SYSTEMD}" == "1" ]]; then
  MODE="nohup"
elif [[ "${SYSTEMD_AVAILABLE}" == "1" ]]; then
  MODE="systemd"
else
  MODE="nohup"
fi

if [[ "${MODE}" == "systemd" && "${EUID_NOW}" != "0" ]]; then
  die "安装 systemd 服务需要 root 权限。请使用：
    sudo ./install.sh $*
  或改用当前用户运行（不需要 root，不安装 systemd）：
    ./install.sh --no-systemd --dir ~/christmas-tree"
fi
if [[ "${MODE}" == "nohup" ]]; then
  if [[ "${NO_SYSTEMD}" != "1" && "${SYSTEMD_AVAILABLE}" != "1" ]]; then
    warn "未检测到可用的 systemd（/run/systemd/system 不存在或 systemctl 不可用），将降级为 nohup 后台运行。"
  fi
  if [[ "${EUID_NOW}" == "0" ]]; then
    warn "nohup 模式将以 root 身份运行应用；生产环境建议使用 systemd（默认模式，或去掉 --no-systemd 后重新运行）。"
  else
    if [[ -e "${DIR}" ]]; then
      [[ -d "${DIR}" && -w "${DIR}" ]] || die "当前用户对安装目录 ${DIR} 没有写权限。请改用：--dir ~/christmas-tree，或使用 sudo 安装 systemd 服务。"
    else
      parent_dir="$(dirname -- "${DIR}")"
      [[ -d "${parent_dir}" && -w "${parent_dir}" ]] || die "无法创建安装目录 ${DIR}：父目录 ${parent_dir} 不可写。请改用：--dir ~/christmas-tree，或使用 sudo 安装 systemd 服务。"
    fi
  fi
fi
if [[ "${MODE}" == "systemd" ]]; then
  case "${DIR}" in
    /tmp|/tmp/*|/var/tmp|/var/tmp/*)
      die "systemd 服务启用了 PrivateTmp，安装目录不能位于 /tmp 或 /var/tmp：${DIR}。请使用 /opt/christmas-tree 等持久目录。" ;;
  esac
fi

# ---------- Node 检测 / 安装 ----------
NODE_BIN=""
NODE_VERSION=""
BEST_OLD_NODE=""
NODE_INSTALL_TMP=""
NODE_AUTO_INSTALLED=0

node_effective_ok() {
  local v="${1:-0.0.0}" major=0 minor=0
  local IFS=.
  read -r major minor _ <<< "${v}"
  major="${major:-0}"; minor="${minor:-0}"
  (( major >= 24 || (major == 23 && minor >= 4) || (major == 22 && minor >= 13) ))
}

node_basic_ok() {
  local v="${1:-0.0.0}" major=0 minor=0
  local IFS=.
  read -r major minor _ <<< "${v}"
  major="${major:-0}"; minor="${minor:-0}"
  (( major > 22 || (major == 22 && minor >= 5) ))
}

http_get() {
  local url="$1" out="$2"
  if command -v curl >/dev/null 2>&1; then
    curl -fsSL --retry 2 --connect-timeout 15 --max-time 600 -o "${out}" "${url}"
  elif command -v wget >/dev/null 2>&1; then
    wget -q --timeout=30 --tries=3 -O "${out}" "${url}"
  else
    die "需要 curl 或 wget 才能下载 Node；请先安装其一，或手动安装 Node 24 后重新运行（不要加 --install-node）。"
  fi
}

install_node_binary() {
  [[ "${EUID_NOW}" == "0" ]] || die "--install-node 需要 root 权限（默认安装到 /usr/local）；请使用 sudo，或手动安装 Node 后重新运行。"
  local arch=""
  case "$(uname -m)" in
    x86_64|amd64) arch="x64" ;;
    aarch64|arm64) arch="arm64" ;;
    armv7l) arch="armv7l" ;;
    ppc64le) arch="ppc64le" ;;
    s390x) arch="s390x" ;;
    *) die "不支持的 CPU 架构：$(uname -m)。请手动安装 Node 24 后重新运行（不要加 --install-node）。" ;;
  esac
  local mirror="${NODE_MIRROR:-https://nodejs.org/dist}"
  mirror="${mirror%/}"
  local major="${NODE_MAJOR:-${DEFAULT_NODE_MAJOR}}"
  [[ "${major}" =~ ^[0-9]+$ ]] || die "NODE_MAJOR 不合法：${major}"
  local base="${mirror}/latest-v${major}.x"
  local install_root="${NODE_INSTALL_DIR:-/usr/local}"
  local tmp
  tmp="$(mktemp -d "${TMPDIR:-/tmp}/christmas-tree-node.XXXXXX")"
  CLEANUP_PATHS+=("${tmp}")
  local sums_file="${tmp}/SHASUMS256.txt"

  info "从 ${base} 获取 Node ${major} 版本信息…"
  http_get "${base}/SHASUMS256.txt" "${sums_file}" || die "无法下载 ${base}/SHASUMS256.txt。请检查网络/代理；国内可设置 NODE_MIRROR=https://npmmirror.com/mirrors/node 后重试；或手动安装 Node 24 后重新运行（不要加 --install-node）。"

  local file="" sha=""
  file="$(awk -v suffix="linux-${arch}.tar.gz" '$2 ~ suffix"$" {print $2; exit}' "${sums_file}" || true)"
  sha="$(awk -v suffix="linux-${arch}.tar.gz" '$2 ~ suffix"$" {print $1; exit}' "${sums_file}" || true)"
  [[ -n "${file}" && -n "${sha}" ]] || die "在 ${base} 中未找到 linux-${arch} 的 Node 二进制包；请手动安装 Node ${major} 后重新运行（不要加 --install-node）。"

  info "下载 ${file}（约 50MB，超时 600s）…"
  http_get "${base}/${file}" "${tmp}/${file}" || die "下载失败：${base}/${file}。请检查网络；国内可设置 NODE_MIRROR=https://npmmirror.com/mirrors/node 后重试；或手动安装 Node 24 后重新运行。"

  if command -v sha256sum >/dev/null 2>&1; then
    if ! printf '%s  %s\n' "${sha}" "${tmp}/${file}" | sha256sum -c - >/dev/null 2>&1; then
      die "Node 安装包 SHA-256 校验失败，已中止（下载可能被中断或镜像不一致）。请重试或更换 NODE_MIRROR。"
    fi
    ok "SHA-256 校验通过"
  else
    warn "系统缺少 sha256sum，跳过 Node 安装包完整性校验。"
  fi

  tar -xzf "${tmp}/${file}" -C "${tmp}" || die "解压 Node 安装包失败（需要 gzip/tar）。"
  local dirname="${file%.tar.gz}"
  local target="${install_root}/lib/nodejs/${dirname}"
  mkdir -p "${install_root}/lib/nodejs" "${install_root}/bin" || die "无法创建 ${install_root} 目录。"
  rm -rf -- "${target}"
  mv -- "${tmp}/${dirname}" "${target}" || die "无法安装 Node 到 ${target}。"
  local bin_dir="${target}/bin" name
  for name in node npm npx corepack; do
    [[ -e "${bin_dir}/${name}" || -L "${bin_dir}/${name}" ]] || continue
    if [[ -e "${install_root}/bin/${name}" && ! -L "${install_root}/bin/${name}" ]]; then
      local backup="${install_root}/bin/${name}.bak.$(date +%Y%m%d%H%M%S)"
      warn "备份已有 ${install_root}/bin/${name} → ${backup}"
      mv -- "${install_root}/bin/${name}" "${backup}"
    fi
    ln -sfn "${bin_dir}/${name}" "${install_root}/bin/${name}"
  done
  NODE_BIN="${install_root}/bin/node"
  NODE_VERSION="$("${NODE_BIN}" -p 'process.versions.node' 2>/dev/null || true)"
  NODE_AUTO_INSTALLED=1
  node_effective_ok "${NODE_VERSION}" || die "自动安装的 Node 版本仍不满足要求（${NODE_VERSION:-未知}）；请手动安装 Node 24。"
  ok "Node ${NODE_VERSION} 已安装：${NODE_BIN}（${target}）"
  if [[ ":${PATH}:" != *":${install_root}/bin:"* ]]; then
    warn "${install_root}/bin 不在当前 PATH 中；本脚本与 systemd 会使用绝对路径 ${NODE_BIN}。"
  fi
}

find_node_binary() {
  local candidates=() c ver uh
  if [[ -n "${NODE_BIN_ARG}" ]]; then
    candidates+=("${NODE_BIN_ARG}")
  fi
  if [[ -n "${NODE_BIN:-}" && "${NODE_BIN}" != "${NODE_BIN_ARG}" ]]; then
    candidates+=("${NODE_BIN}")
  fi
  c="$(command -v node 2>/dev/null || true)"
  [[ -n "${c}" ]] && candidates+=("${c}")
  candidates+=(/usr/local/bin/node /usr/bin/node /usr/local/node/bin/node /opt/node/bin/node)
  for c in /opt/node*/bin/node /opt/nodejs*/bin/node; do
    [[ -x "${c}" ]] && candidates+=("${c}")
  done
  for uh in "$(getent passwd "${SUDO_USER:-}" 2>/dev/null | cut -d: -f6 || true)" "${HOME:-}"; do
    [[ -n "${uh}" && -d "${uh}" ]] || continue
    for c in "${uh}"/.nvm/versions/node/*/bin/node "${uh}"/.local/share/fnm/node-versions/*/installation/bin/node; do
      [[ -x "${c}" ]] && candidates+=("${c}")
    done
  done

  local explicit="${NODE_BIN_ARG:-${NODE_BIN:-}}"
  if [[ -n "${explicit}" ]]; then
    [[ -x "${explicit}" ]] || die "--node-bin / NODE_BIN 指定的 Node 不存在或不可执行：${explicit}"
    ver="$("${explicit}" -p 'process.versions.node' 2>/dev/null || true)"
    if ! node_effective_ok "${ver}"; then
      die "--node-bin / NODE_BIN 指定的 Node 版本不可用：${explicit}（${ver:-无法读取版本}）。需要 ${NODE_ENGINE_LABEL}；可改用 --install-node 自动安装。"
    fi
    NODE_BIN="${explicit}"
    NODE_VERSION="${ver}"
    return 0
  fi

  for c in "${candidates[@]}"; do
    [[ -x "${c}" ]] || continue
    ver="$("${c}" -p 'process.versions.node' 2>/dev/null || true)"
    [[ "${ver}" =~ ^[0-9]+\.[0-9]+\.[0-9]+ ]] || continue
    if node_effective_ok "${ver}"; then
      NODE_BIN="${c}"
      NODE_VERSION="${ver}"
      return 0
    fi
    if [[ -z "${BEST_OLD_NODE}" ]] || node_version_gt "${ver}" "${BEST_OLD_NODE#* (}" ; then
      BEST_OLD_NODE="${c} (${ver})"
    fi
  done
  return 1
}

node_version_gt() {
  local a="${1:-0.0.0}" b="${2:-0.0.0}" a1=0 a2=0 a3=0 b1=0 b2=0 b3=0
  IFS=. read -r a1 a2 a3 _ <<< "${a}"
  IFS=. read -r b1 b2 b3 _ <<< "${b}"
  (( 10#${a1:-0} > 10#${b1:-0} )) && return 0
  (( 10#${a1:-0} < 10#${b1:-0} )) && return 1
  (( 10#${a2:-0} > 10#${b2:-0} )) && return 0
  (( 10#${a2:-0} < 10#${b2:-0} )) && return 1
  (( 10#${a3:-0} > 10#${b3:-0} ))
}

if ! find_node_binary; then
  if [[ "${INSTALL_NODE}" == "1" ]]; then
    step "未找到可用 Node，使用 --install-node 自动安装 Node ${NODE_MAJOR:-${DEFAULT_NODE_MAJOR}}（官方二进制）"
    install_node_binary
  else
    if [[ -n "${BEST_OLD_NODE}" ]]; then
      old_ver="${BEST_OLD_NODE#* (}"; old_ver="${old_ver%)}"
      if node_basic_ok "${old_ver}"; then
        reason="检测到 Node ${BEST_OLD_NODE}，但 node:sqlite 在 22.13 / 23.4 之前需要 --experimental-sqlite，无法直接运行本项目"
      else
        reason="检测到的 Node 版本过低：${BEST_OLD_NODE}"
      fi
      printf '\n%s[错误]%s %s。\n' "${C_RED}" "${C_RESET}" "${reason}" >&2
    else
      printf '\n%s[错误]%s 未检测到 Node.js。\n' "${C_RED}" "${C_RESET}" >&2
    fi
    cat >&2 <<EOF

本项目的运行要求：Node ${NODE_ENGINE_LABEL}。
（node:sqlite 在 v22.13.0 / v23.4.0 起才无需 --experimental-sqlite 标志；22.13 之前的旧版本请升级。）

请任选一种方式：
  1) 自动安装（推荐）：重新运行并加 --install-node
       sudo ./install.sh ${SET_DOMAIN:+--domain ${DOMAIN} }--install-node
     脚本会下载官方 Node 24 二进制到 /usr/local（需要 curl/wget 与网络；国内可加：
       NODE_MIRROR=https://npmmirror.com/mirrors/node sudo -E ./install.sh --install-node ...）
  2) 手动安装 Node 24 LTS 后重新运行本脚本（不加 --install-node）：
       · Ubuntu/Debian：使用 NodeSource 24.x 源或官方二进制包；
       · 其他发行版：https://nodejs.org/en/download （linux-x64 / linux-arm64）；
       · nvm 用户：Node 位于用户目录时，systemd 服务（专用用户）无法可靠访问，
         请使用 --install-node 安装系统级 Node，或改用 --no-systemd 以当前用户运行。
  3) 已有其它路径的 Node：加 --node-bin /path/to/node（需 ${NODE_ENGINE_LABEL}）。

安装好 Node 后重新运行本脚本即可；详见 docs/DEPLOYMENT.md。
EOF
    exit 1
  fi
fi
ok "使用 Node ${NODE_VERSION}：${NODE_BIN}"
if [[ "${INSTALL_NODE}" == "1" && "${NODE_AUTO_INSTALLED}" == "0" ]]; then
  ok "已检测到可用 Node，跳过 --install-node 下载"
fi

# systemd 下 Node 的位置限制（ProtectHome / PrivateTmp / 专用用户可访问性）
NODE_REAL="$(readlink -f -- "${NODE_BIN}" 2>/dev/null || printf '%s' "${NODE_BIN}")"
if [[ "${MODE}" == "systemd" ]]; then
  case "${NODE_REAL}" in
    /home/*|/root|/root/*)
      die "检测到 Node 位于用户目录（${NODE_REAL}），systemd 服务以专用用户 ${SERVICE_USER} 运行时无法可靠访问（ProtectHome / 目录权限）。
  请改用 --install-node 安装系统级 Node 24（推荐），或使用 --no-systemd 以当前用户运行。"
      ;;
    /tmp/*|/var/tmp/*)
      die "检测到 Node 位于临时目录（${NODE_REAL}）；systemd 单元启用 PrivateTmp 后服务内不可见。
  请把 Node 安装到 /usr/local 或 /opt（或使用 --install-node），或使用 --no-systemd。"
      ;;
  esac
fi

# ---------- 管理员凭据校验 / 生成 ----------
validate_admin_username() {
  "${NODE_BIN}" -e '
    const raw = process.argv[1] ?? "";
    const u = raw.normalize("NFKC").trim();
    const ok = /^[A-Za-z0-9_\u3400-\u4dbf\u4e00-\u9fff]{2,20}$/.test(u);
    process.exit(ok ? 0 : 1);
  ' "${1}" >/dev/null 2>&1
}

validate_admin_password() {
  "${NODE_BIN}" -e '
    const [pw, user] = process.argv.slice(1);
    const errs = [];
    if (/\s/.test(pw)) errs.push("不能包含空白字符");
    const len = Array.from(pw).length;
    if (len < 8 || len > 72) errs.push("长度需为 8–72 位");
    if (!/[A-Za-z]/.test(pw) || !/\d/.test(pw)) errs.push("需同时包含字母和数字");
    if (pw.toLowerCase() === String(user || "").normalize("NFKC").trim().toLowerCase()) errs.push("不能与用户名相同");
    if (/[^A-Za-z0-9!@%_\-+=.?]/.test(pw)) errs.push("仅支持字母、数字与 ! @ % _ - + = . ? 符号（避免 .env / systemd 解析歧义）");
    if (errs.length) { console.error("    " + errs.join("；")); process.exit(1); }
  ' "${1}" "${2}" >/dev/null 2>&1
}

generate_admin_password() {
  "${NODE_BIN}" -e '
    const crypto = require("node:crypto");
    const letters = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz";
    const digits = "23456789";
    const all = letters + digits;
    const user = String(process.argv[1] || "").toLowerCase();
    for (;;) {
      const bytes = crypto.randomBytes(18);
      let s = "";
      for (let i = 0; i < 18; i += 1) s += all[bytes[i] % all.length];
      if (/[A-Za-z]/.test(s) && /\d/.test(s) && s.toLowerCase() !== user) {
        process.stdout.write(s);
        return;
      }
    }
  ' "${ADMIN_USERNAME}"
}

# ---------- 对外地址 / .env 规划 ----------
detect_ip() {
  local ip="" cand
  if command -v hostname >/dev/null 2>&1; then
    for cand in $(hostname -I 2>/dev/null || true); do
      [[ "${cand}" == *.*.*.* ]] || continue
      case "${cand}" in 127.*|169.254.*) continue ;; esac
      ip="${cand}"; break
    done
  fi
  if [[ -z "${ip}" ]] && command -v ip >/dev/null 2>&1; then
    cand="$(ip -4 route get 1.1.1.1 2>/dev/null | awk '{for (i = 1; i <= NF; i++) if ($i == "src") { print $(i + 1); exit }}' || true)"
    [[ "${cand}" == *.*.*.* ]] && ip="${cand}"
  fi
  if [[ -z "${ip}" ]] && command -v ip >/dev/null 2>&1; then
    cand="$(ip -4 -o addr show scope global 2>/dev/null | awk '{ split($4, a, "/"); print a[1]; exit }' || true)"
    [[ "${cand}" == *.*.*.* ]] && ip="${cand}"
  fi
  printf '%s' "${ip:-127.0.0.1}"
}

read_env_value() {
  local file="$1" key="$2" line=""
  line="$(grep -E "^[[:space:]]*${key}=" "${file}" 2>/dev/null | tail -n 1 || true)"
  [[ -n "${line}" ]] || return 0
  line="${line#*=}"
  line="${line%$'\r'}"
  case "${line}" in
    \"*\") line="${line#\"}"; line="${line%\"}" ;;
    \'*\') line="${line#\'}"; line="${line%\'}" ;;
  esac
  printf '%s' "${line}"
}

EFF_HOST="" EFF_PORT="" EFF_PUBLIC_URL="" EFF_ADMIN_USERNAME="admin"
EFF_COOKIE_SECURE="" EFF_TRUST_PROXY="" EFF_SCHEME="http"
NEW_ENV=0
ENV_GENERATED_AT=""

if [[ "${ENV_EXISTS}" == "1" ]]; then
  EFF_PORT="$(read_env_value "${DIR}/.env" PORT)"; EFF_PORT="${EFF_PORT:-${DEFAULT_PORT}}"
  EFF_HOST="$(read_env_value "${DIR}/.env" HOST)"; EFF_HOST="${EFF_HOST:-0.0.0.0}"
  EFF_PUBLIC_URL="$(read_env_value "${DIR}/.env" PUBLIC_BASE_URL)"
  EFF_ADMIN_USERNAME="$(read_env_value "${DIR}/.env" ADMIN_USERNAME)"; EFF_ADMIN_USERNAME="${EFF_ADMIN_USERNAME:-admin}"
  EFF_COOKIE_SECURE="$(read_env_value "${DIR}/.env" COOKIE_SECURE)"
  EFF_TRUST_PROXY="$(read_env_value "${DIR}/.env" TRUST_PROXY)"
  [[ "${EFF_PUBLIC_URL}" == https://* ]] && EFF_SCHEME="https"
  if ! [[ "${EFF_PORT}" =~ ^[0-9]+$ ]] || (( 10#${EFF_PORT} < 1 || 10#${EFF_PORT} > 65535 )); then
    die "现有 ${DIR}/.env 中的 PORT 不合法：${EFF_PORT}。请编辑 .env 后重试。"
  fi
  EFF_PORT="$((10#${EFF_PORT}))"
  # 保留旧配置时，校验新传入的 --domain / --public-url 冲突（上面已校验）；其余首次配置参数不生效。
  ignored=""
  [[ "${SET_PORT}" == "1" ]] && ignored+=" --port"
  [[ "${SET_DOMAIN}" == "1" ]] && ignored+=" --domain"
  [[ "${SET_PUBLIC_URL}" == "1" ]] && ignored+=" --public-url"
  [[ "${SET_ADMIN_USERNAME}" == "1" ]] && ignored+=" --admin-username"
  [[ "${SET_ADMIN_PASSWORD}" == "1" ]] && ignored+=" --admin-password"
  [[ "${SET_HOST}" == "1" ]] && ignored+=" --host"
  [[ "${SET_TRUST_PROXY}" == "1" ]] && ignored+=" --trust-proxy"
  [[ "${SET_COOKIE_SECURE}" == "1" ]] && ignored+=" --cookie-secure"
  if [[ -n "${ignored}" ]]; then
    warn "已有 ${DIR}/.env，将保留现有配置；以下首次配置参数本次被忽略：${ignored}"
    warn "如需修改配置，请编辑 ${DIR}/.env（修改 PORT / PUBLIC_BASE_URL / COOKIE_SECURE / TRUST_PROXY 等）后重启服务。"
  fi
else
  NEW_ENV=1
  # 管理员凭据
  [[ -n "${ADMIN_USERNAME}" ]] || die "--admin-username 不能为空"
  validate_admin_username "${ADMIN_USERNAME}" || die "--admin-username 不合法：需为 2–20 位中英文、数字或下划线（不能含空格）。"
  if [[ -n "${ADMIN_PASSWORD}" ]]; then
    validate_admin_password "${ADMIN_PASSWORD}" "${ADMIN_USERNAME}" || die "--admin-password 不符合要求（见 docs/DEPLOYMENT.md：8–72 位、同时含字母和数字、不能与用户名相同、仅支持字母数字与 ! @ % _ - + = . ?）。"
  else
    ADMIN_PASSWORD="$(generate_admin_password)"
    validate_admin_password "${ADMIN_PASSWORD}" "${ADMIN_USERNAME}" || die "内部错误：生成的管理员密码未通过校验，请重试。"
  fi

  # 对外地址与安全选项
  if [[ "${DOMAIN_MODE}" == "1" ]]; then
    PUBLIC_URL="https://${DOMAIN}"
    default_host="127.0.0.1"; default_trust="1"; default_cookie="true"
    EFF_SCHEME="https"
  elif [[ -n "${PUBLIC_URL}" ]]; then
    "${NODE_BIN}" -e '
      const raw = process.argv[1];
      try {
        const u = new URL(raw);
        if (!["http:", "https:"].includes(u.protocol)) process.exit(1);
        if (u.username || u.password || u.search || u.hash) process.exit(1);
      } catch { process.exit(1); }
    ' "${PUBLIC_URL}" >/dev/null 2>&1 || die "--public-url 不合法：${PUBLIC_URL}（需为 http(s):// 开头的绝对地址，不能包含查询串/锚点/账号信息；示例：https://tree.example.com）"
    if [[ "${PUBLIC_URL,,}" == https://* ]]; then
      default_host="127.0.0.1"; default_trust="1"; default_cookie="true"; EFF_SCHEME="https"
    else
      default_host="0.0.0.0"; default_trust="0"; default_cookie="false"; EFF_SCHEME="http"
    fi
  else
    detected_ip="$(detect_ip)"
    PUBLIC_URL="http://${detected_ip}:${PORT}"
    default_host="0.0.0.0"; default_trust="0"; default_cookie="false"; EFF_SCHEME="http"
    if [[ "${detected_ip}" == "127.0.0.1" ]]; then
      warn "未能自动探测本机对外 IP，PUBLIC_BASE_URL 暂设为 http://127.0.0.1:${PORT}；请用 --public-url 指定，或上线前编辑 .env 修正。"
    fi
  fi
  EFF_HOST="${HOST_OVERRIDE:-${default_host}}"
  EFF_TRUST_PROXY="${TRUST_PROXY_OVERRIDE:-${default_trust}}"
  if [[ "${COOKIE_SECURE_OVERRIDE}" == "auto" || -z "${COOKIE_SECURE_OVERRIDE}" ]]; then
    EFF_COOKIE_SECURE="${default_cookie}"
  else
    EFF_COOKIE_SECURE="${COOKIE_SECURE_OVERRIDE}"
  fi
  EFF_PORT="${PORT}"
  EFF_PUBLIC_URL="${PUBLIC_URL}"
  EFF_ADMIN_USERNAME="${ADMIN_USERNAME}"
fi

# 健康检查 / 本地访问地址
health_host() {
  local h="${EFF_HOST}"
  case "${h}" in
    ""|0.0.0.0|::|"[::]"|127.0.0.1|localhost) printf '127.0.0.1' ;;
    *:*) printf '[%s]' "${h}" ;;
    *) printf '%s' "${h}" ;;
  esac
}
HEALTH_HOST="$(health_host)"
HEALTH_URL="http://${HEALTH_HOST}:${EFF_PORT}/api/health"

# ---------- 停止旧实例（升级 / 重复运行） ----------
stop_nohup_instance() {
  local pidfile="${DIR}/run/${SERVICE_NAME}.pid" pid=""
  [[ -f "${pidfile}" ]] || return 0
  pid="$(cat "${pidfile}" 2>/dev/null || true)"
  if [[ "${pid}" =~ ^[0-9]+$ ]] && kill -0 "${pid}" 2>/dev/null; then
    info "停止旧的 nohup 进程（PID ${pid}）…"
    kill "${pid}" 2>/dev/null || true
    local i
    for i in $(seq 1 20); do
      kill -0 "${pid}" 2>/dev/null || break
      sleep 0.5
    done
    if kill -0 "${pid}" 2>/dev/null; then
      warn "进程 ${pid} 未在 10 秒内退出，发送 SIGKILL"
      kill -9 "${pid}" 2>/dev/null || true
      sleep 0.3
    fi
  fi
  rm -f -- "${pidfile}"
}

port_in_use() {
  "${NODE_BIN}" -e '
    const net = require("node:net");
    const s = net.connect({ host: "127.0.0.1", port: Number(process.argv[1]) });
    s.setTimeout(1200);
    s.on("connect", () => { s.destroy(); process.exit(0); });
    s.on("timeout", () => { s.destroy(); process.exit(1); });
    s.on("error", () => process.exit(1));
  ' "${EFF_PORT}" >/dev/null 2>&1
}

if [[ "${MODE}" == "systemd" ]]; then
  if [[ -f "/etc/systemd/system/${SERVICE_NAME}.service" ]] && systemctl is-active --quiet "${SERVICE_NAME}" 2>/dev/null; then
    step "停止旧服务 ${SERVICE_NAME}（升级/重复安装）"
    systemctl stop "${SERVICE_NAME}" || true
  fi
else
  stop_nohup_instance
  if [[ "${EUID_NOW}" == "0" ]] && command -v systemctl >/dev/null 2>&1 && [[ -f "/etc/systemd/system/${SERVICE_NAME}.service" ]]; then
    if systemctl is-active --quiet "${SERVICE_NAME}" 2>/dev/null; then
      info "检测到旧的 systemd 服务 ${SERVICE_NAME} 正在运行；本次使用 nohup 模式，先停止并禁用它…"
      systemctl disable --now "${SERVICE_NAME}" >/dev/null 2>&1 || systemctl stop "${SERVICE_NAME}" 2>/dev/null || true
    fi
  fi
  if rest_pid="$(cat "${DIR}/run/${SERVICE_NAME}.pid" 2>/dev/null || true)"; then :; fi
  if port_in_use; then
    die "端口 ${EFF_PORT} 已被其它进程占用（不是本安装目录记录的 nohup 进程）。请停止占用进程，或使用 --port 指定其它端口后重新运行。
  排查：ss -ltnp | grep ':${EFF_PORT}' 或 lsof -i :${EFF_PORT}"
  fi
fi

# ---------- 复制应用文件 ----------
copy_app_files() {
  if [[ "${IN_PLACE}" == "1" ]]; then
    info "安装目录与发布包目录相同（${DIR}），跳过文件复制。"
    return 0
  fi
  info "复制应用文件到 ${DIR} …"
  mkdir -p -- "${DIR}" || die "无法创建安装目录 ${DIR}。请检查权限（systemd 模式请用 sudo；或以 --dir 指定可写目录）。"
  # 升级时清理旧的应用文件目录，确保不残留旧依赖/旧构建；保留 .env、data/、run/、logs/ 及用户自定义文件。
  rm -rf -- "${DIR}/apps" "${DIR}/packages" "${DIR}/node_modules" "${DIR}/scripts" "${DIR}/deploy" "${DIR}/docs" "${DIR}/licenses"
  local -a excludes=(
    --exclude='./.env'
    --exclude='./data'
    --exclude='./release'
    --exclude='./logs'
    --exclude='./run'
    --exclude='./.git'
    --exclude='./tests'
    --exclude='./design'
    --exclude='./playwright-report'
    --exclude='./test-results'
    --exclude='./coverage'
    --exclude='./docs/screenshots'
    --exclude='./.vscode'
    --exclude='./.idea'
    --exclude='./npm-install.log'
    --exclude='./*.log'
    --exclude='./apps/web/src'
    --exclude='./apps/server/src'
    --exclude='./packages/core/src'
    --exclude='./apps/*/tsconfig.json'
    --exclude='./packages/*/tsconfig.json'
    --exclude='./tsconfig.base.json'
    --exclude='./vitest.config.ts'
    --exclude='./playwright.config.ts'
    --exclude='./scripts/smoke.mjs'
    --exclude='./scripts/subset-fonts.py'
    --exclude='./scripts/build-release.mjs'
    --exclude='./scripts/release-tar.mjs'
  )
  tar -C "${SRC_ROOT}" "${excludes[@]}" -cf - . | tar -C "${DIR}" -xf - || die "复制应用文件失败（请检查 ${DIR} 的磁盘空间与权限）。"
  ok "文件已复制（保留已有 .env 与 data/）"
}

# ---------- 创建服务用户（systemd 模式） ----------
ensure_service_user() {
  local nologin="" s
  nologin="$(command -v nologin 2>/dev/null || true)"
  if [[ -z "${nologin}" ]]; then
    for s in /usr/sbin/nologin /sbin/nologin /usr/bin/nologin /bin/false; do
      if [[ -x "${s}" ]]; then nologin="${s}"; break; fi
    done
  fi
  [[ -n "${nologin}" ]] || nologin="/bin/false"
  if id -u "${SERVICE_USER}" >/dev/null 2>&1; then
    SERVICE_GROUP="$(id -gn "${SERVICE_USER}")"
    ok "复用已有服务用户：${SERVICE_USER}:${SERVICE_GROUP}"
    return 0
  fi
  command -v useradd >/dev/null 2>&1 || die "未找到 useradd 命令，无法创建专用服务用户 ${SERVICE_USER}。请安装 shadow/useradd（Debian/Ubuntu: apt-get install -y passwd），或改用 --no-systemd --dir ~/christmas-tree。"
  if getent group "${SERVICE_GROUP}" >/dev/null 2>&1; then
    useradd --system --no-create-home --gid "${SERVICE_GROUP}" --home-dir "${DIR}" --shell "${nologin}" --comment "Christmas Tree service" "${SERVICE_USER}" \
      || die "创建服务用户 ${SERVICE_USER} 失败。"
  else
    useradd --system --no-create-home --user-group --home-dir "${DIR}" --shell "${nologin}" --comment "Christmas Tree service" "${SERVICE_USER}" \
      || die "创建服务用户 ${SERVICE_USER} 失败。"
  fi
  SERVICE_GROUP="$(id -gn "${SERVICE_USER}")"
  ok "已创建专用服务用户：${SERVICE_USER}:${SERVICE_GROUP}（shell: ${nologin}）"
}

run_as_service() {
  if command -v runuser >/dev/null 2>&1; then
    runuser -u "${SERVICE_USER}" -- "$@"
  else
    local cmd=""
    printf -v cmd '%q ' "$@"
    su -s /bin/sh -c "${cmd}" "${SERVICE_USER}"
  fi
}

# ---------- 权限 ----------
secure_permissions() {
  if [[ "${MODE}" == "systemd" ]]; then
    chown -R root:root -- "${DIR}" || die "chown ${DIR} 失败。"
    chmod -R u+rwX,go+rX -- "${DIR}" || die "chmod ${DIR} 失败。"
    chown -R "${SERVICE_USER}:${SERVICE_GROUP}" -- "${DIR}/data" "${DIR}/.env" || die "设置 data/.env 属主失败。"
  fi
  chmod 700 -- "${DIR}/data" 2>/dev/null || true
  find "${DIR}/data" -mindepth 1 -type d -exec chmod 700 {} + 2>/dev/null || true
  find "${DIR}/data" -type f -exec chmod 600 {} + 2>/dev/null || true
  chmod 600 -- "${DIR}/.env" 2>/dev/null || true
  if [[ "${MODE}" == "nohup" ]]; then
    chmod 700 -- "${DIR}/run" "${DIR}/logs" 2>/dev/null || true
  fi
}

# ---------- 生成 .env ----------
write_env_file() {
  local tmp="${DIR}/.env.tmp.$$"
  ENV_GENERATED_AT="$(date -u +%Y-%m-%dT%H:%M:%SZ)"
  (
    umask 077
    cat > "${tmp}" <<EOF
# Christmas Tree 运行配置（由 install.sh 于 ${ENV_GENERATED_AT} 生成）
# 请勿把本文件提交到版本库或分享给他人；修改后重启服务生效。
# 完整说明见 docs/DEPLOYMENT.md。

NODE_ENV=production

# 监听地址：直接对外用 0.0.0.0；位于本机 Nginx/Caddy 反代之后用 127.0.0.1。
HOST=${EFF_HOST}

# 服务端口（Node 直接监听；反代时转发到本端口）。
PORT=${EFF_PORT}

# 对外访问地址（含协议，末尾不加 /）。用于分享链接 / OG 预览；上线后请确认是最终 HTTPS 域名。
PUBLIC_BASE_URL=${EFF_PUBLIC_URL}

# SQLite 数据目录（相对安装目录或绝对路径）。请定期备份；已有数据不会被覆盖。
DATA_DIR=./data

# 首次启动时创建的管理员；已有管理员后不会覆盖密码。忘记密码见 docs/DEPLOYMENT.md「重置管理员」。
ADMIN_USERNAME=${EFF_ADMIN_USERNAME}
ADMIN_PASSWORD=${ADMIN_PASSWORD}

# 仅通过 HTTPS 发送会话 Cookie。HTTPS 反代 / 域名模式保持 true；直接 http://IP:端口 访问用 false。
COOKIE_SECURE=${EFF_COOKIE_SECURE}

# 位于可信反向代理之后时设为 1（识别真实客户端 IP 与协议）；直接暴露 Node 端口时保持 0。
TRUST_PROXY=${EFF_TRUST_PROXY}

# 可选：追加本地内容过滤词（逗号分隔）。留空即可。
BLOCKED_WORDS=

# 可选：Microsoft Clarity 项目 ID（clarity.microsoft.com；通常 10 位字母数字）。
# 留空 = 不加载 Clarity、不向 Microsoft 发送数据；设置后 /admin 不录制，
# 身份确认码/账号设置/拆信/祝福册/导出弹层已屏蔽。修改后重启服务生效。
CLARITY_PROJECT_ID=${CLARITY_PROJECT_ID:-}
EOF
  )
  mv -f -- "${tmp}" "${DIR}/.env" || die "写入 ${DIR}/.env 失败。"
  chmod 600 -- "${DIR}/.env" 2>/dev/null || true
}

# ---------- systemd 单元 ----------
write_systemd_unit() {
  local unit="/etc/systemd/system/${SERVICE_NAME}.service"
  local protect_home="true"
  case "${DIR}" in
    /home/*|/root|/root/*) protect_home="false" ;;
  esac
  cat > "${unit}" <<EOF
# 由 install.sh 生成；重新运行 install.sh 会更新本文件。
# 手动修改请在重跑 install.sh 后同步（或参考 deploy/christmas-tree.service.example）。
[Unit]
Description=Christmas Tree web service
Documentation=file://${DIR}/docs/DEPLOYMENT.md
# 应用启动只需本机回环与 SQLite，不依赖外网；用 network.target 即可。
# 不用 network-online.target：在某些环境（如 WSL/慢 DHCP）下 wait-online 会长时间阻塞开机自启。
After=network.target

[Service]
Type=simple
User=${SERVICE_USER}
Group=${SERVICE_GROUP}
WorkingDirectory=${DIR}
EnvironmentFile=${DIR}/.env
Environment=NODE_ENV=production
Environment=NODE_OPTIONS=--max-old-space-size=384
ExecStart=${NODE_BIN} apps/server/dist/index.js
Restart=on-failure
RestartSec=3
TimeoutStopSec=15
KillSignal=SIGTERM
LimitNOFILE=4096
MemoryMax=512M
UMask=0077
NoNewPrivileges=true
PrivateTmp=true
ProtectSystem=full
ProtectHome=${protect_home}
ReadWritePaths=${DIR}/data

[Install]
WantedBy=multi-user.target
EOF
  chmod 644 -- "${unit}" || die "写入 ${unit} 失败。"
  if [[ "${protect_home}" == "false" ]]; then
    warn "安装目录位于用户目录下，systemd 单元已将 ProtectHome 设为 false（加固程度降低）；生产建议使用 /opt/christmas-tree。"
  fi
  ok "已写入 systemd 单元：${unit}"
}

# ---------- 健康检查 ----------
wait_for_health() {
  local tries="${1:-30}" i
  for ((i = 1; i <= tries; i++)); do
    if "${NODE_BIN}" -e '
      fetch(process.argv[1], { signal: AbortSignal.timeout(1500) })
        .then((r) => process.exit(r.ok ? 0 : 1))
        .catch(() => process.exit(1));
    ' "${HEALTH_URL}" >/dev/null 2>&1; then
      return 0
    fi
    sleep 1
  done
  return 1
}

# ---------- 启动：systemd ----------
start_systemd() {
  step "启动 systemd 服务 ${SERVICE_NAME}"
  systemctl daemon-reload || die "systemctl daemon-reload 失败。"
  systemctl enable "${SERVICE_NAME}" >/dev/null 2>&1 || warn "systemctl enable ${SERVICE_NAME} 返回非零（可稍后手动执行 sudo systemctl enable ${SERVICE_NAME}）"
  if ! systemctl restart "${SERVICE_NAME}"; then
    warn "systemctl restart ${SERVICE_NAME} 失败；最近日志："
    journalctl -u "${SERVICE_NAME}" -n 40 --no-pager 2>/dev/null || true
    die "服务启动失败。请查看：sudo systemctl status ${SERVICE_NAME} 与 sudo journalctl -u ${SERVICE_NAME} -n 100 --no-pager"
  fi
  if wait_for_health 30; then
    ok "健康检查通过：${HEALTH_URL}"
  else
    warn "服务未在 30 秒内通过健康检查（${HEALTH_URL}）。最近日志："
    journalctl -u "${SERVICE_NAME}" -n 60 --no-pager 2>/dev/null || true
    printf '\n' >&2
    printf '  排查方向：\n' >&2
    printf '   · 端口 %s 是否被占用：sudo ss -ltnp | grep %s\n' "${EFF_PORT}" "${EFF_PORT}" >&2
    printf '   · 服务状态：sudo systemctl status %s --no-pager\n' "${SERVICE_NAME}" >&2
    printf '   · 完整日志：sudo journalctl -u %s -n 100 --no-pager\n' "${SERVICE_NAME}" >&2
    printf '   · 配置文件：%s/.env（HOST/PORT/ADMIN_* 等）\n' "${DIR}" >&2
    exit 1
  fi
  if systemctl is-active --quiet "${SERVICE_NAME}"; then
    ok "服务已启用并运行：${SERVICE_NAME}.service"
  else
    die "健康检查通过但 systemctl is-active 显示服务未运行；请查看 sudo systemctl status ${SERVICE_NAME}。"
  fi
}

# ---------- 启动：nohup ----------
PID_FILE=""
LOG_FILE=""
start_nohup() {
  step "以 nohup 后台方式启动"
  mkdir -p -- "${DIR}/run" "${DIR}/logs" || die "无法创建 ${DIR}/run 或 ${DIR}/logs。"
  chmod 700 -- "${DIR}/run" "${DIR}/logs" 2>/dev/null || true
  PID_FILE="${DIR}/run/${SERVICE_NAME}.pid"
  LOG_FILE="${DIR}/logs/${SERVICE_NAME}.log"
  {
    printf '\n===== [%s] install.sh 启动 =====\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)"
  } >> "${LOG_FILE}" 2>/dev/null || true
  (
    cd -- "${DIR}" || exit 1
    export NODE_ENV=production
    export NODE_OPTIONS="${NODE_OPTIONS:---max-old-space-size=384}"
    if command -v nohup >/dev/null 2>&1; then
      nohup "${NODE_BIN}" apps/server/dist/index.js >> "${LOG_FILE}" 2>&1 &
    else
      "${NODE_BIN}" apps/server/dist/index.js >> "${LOG_FILE}" 2>&1 &
    fi
    printf '%s\n' "$!" > "${PID_FILE}"
  )
  local pid=""
  pid="$(cat "${PID_FILE}" 2>/dev/null || true)"
  if ! [[ "${pid}" =~ ^[0-9]+$ ]]; then
    die "未能启动后台进程（PID 文件 ${PID_FILE} 无效）。请查看日志：${LOG_FILE}"
  fi
  sleep 1
  if ! kill -0 "${pid}" 2>/dev/null; then
    warn "后台进程已退出；日志末尾："
    tail -n 40 -- "${LOG_FILE}" 2>/dev/null || true
    die "启动失败。请根据日志排查；常见原因：端口占用、.env 配置错误、数据目录权限。"
  fi
  if wait_for_health 30; then
    ok "健康检查通过：${HEALTH_URL}"
    ok "后台进程运行中（PID ${pid}）"
  else
    warn "进程未在 30 秒内通过健康检查（${HEALTH_URL}）；日志末尾："
    tail -n 60 -- "${LOG_FILE}" 2>/dev/null || true
    kill "${pid}" 2>/dev/null || true
    rm -f -- "${PID_FILE}" || true
    printf '\n' >&2
    printf '  排查方向：检查端口 %s 是否被占用、%s/.env 配置、%s/data 权限。\n' "${EFF_PORT}" "${DIR}" "${DIR}" >&2
    exit 1
  fi
}

# ============================================================================
# 主流程
# ============================================================================
printf '\n%sChristmas Tree · Linux 一键安装%s\n' "${C_BOLD}" "${C_RESET}"
printf '%s发布包：%s%s\n' "${C_DIM}" "${SRC_ROOT}" "${C_RESET}"
printf '%s安装目录：%s · 模式：%s%s\n\n' "${C_DIM}" "${DIR}" "$( [[ "${MODE}" == "systemd" ]] && printf 'systemd' || printf 'nohup' )" "${C_RESET}"

# 1) systemd 模式：准备服务用户并验证其可执行 Node
if [[ "${MODE}" == "systemd" ]]; then
  step "准备专用服务用户 ${SERVICE_USER}"
  ensure_service_user
  if ! run_as_service "${NODE_BIN}" --version >/dev/null 2>&1; then
    die "服务用户 ${SERVICE_USER} 无法执行 Node：${NODE_BIN}。
  常见原因：Node 位于 /home 或 /root 下的 nvm 目录、或上级目录对 ${SERVICE_USER} 无执行权限。
  请改用 --install-node 安装系统级 Node 24（推荐），或使用 --no-systemd 以当前用户运行。"
  fi
  ok "服务用户 ${SERVICE_USER} 可执行 Node"
fi

# 2) 复制/更新应用文件
step "安装应用文件"
copy_app_files

# 3) 首次安装：生成 .env（随机强密码仅打印一次）；否则保留
if [[ "${NEW_ENV}" == "1" ]]; then
  step "生成 .env（随机管理员密码，仅显示一次；请立即保存）"
  write_env_file
  printf '\n'
  printf '  %s────────────────────────────────────────────────────────────%s\n' "${C_BOLD}" "${C_RESET}"
  printf '  %s  管理员用户名：%s%s\n' "${C_BOLD}" "${EFF_ADMIN_USERNAME}" "${C_RESET}"
  printf '  %s  管理员密码：  %s%s\n' "${C_BOLD}" "${ADMIN_PASSWORD}" "${C_RESET}"
  printf '  %s────────────────────────────────────────────────────────────%s\n' "${C_BOLD}" "${C_RESET}"
  printf '  以上管理员密码只在本次安装输出中显示一次，同时写入 %s/.env（权限 600）。\n' "${DIR}"
  printf '  请立即妥善保存；首次登录后建议在「账号设置」中修改密码。\n\n'
  ok "已生成 ${DIR}/.env（${EFF_HOST}:${EFF_PORT}，PUBLIC_BASE_URL=${EFF_PUBLIC_URL}）"
else
  step "保留已有 .env 与 data/"
  ok "沿用现有配置：HOST=${EFF_HOST}，PORT=${EFF_PORT}，PUBLIC_BASE_URL=${EFF_PUBLIC_URL:-（未设置）}，管理员=${EFF_ADMIN_USERNAME}"
  if [[ ! -f "${DIR}/data/tree.sqlite" ]]; then
    warn "尚未发现 ${DIR}/data/tree.sqlite（可能还未完成首次启动）；如尚未登录过，管理员密码见 ${DIR}/.env 中的 ADMIN_PASSWORD。"
  else
    info "管理员密码保持不变（见 ${DIR}/.env；不会再次明文打印）。"
  fi
fi

# 4) 权限：data 700、文件 600；systemd 模式属主为服务用户
step "收紧数据与配置权限（.env 600，data/ 700）"
mkdir -p -- "${DIR}/data" || die "无法创建数据目录 ${DIR}/data。"
secure_permissions
ok "权限已设置"

# 5) 启动
if [[ "${MODE}" == "systemd" ]]; then
  step "安装 systemd 服务"
  write_systemd_unit
  start_systemd
else
  start_nohup
fi

# 6) 输出摘要
VER_FOR_OUTPUT="$(read_package_version "${SRC_ROOT}/package.json")"
LOCAL_URL="http://${HEALTH_HOST}:${EFF_PORT}"
if [[ "${EFF_SCHEME}" == "https" ]]; then
  DISPLAY_URL="${EFF_PUBLIC_URL}"
else
  DISPLAY_URL="${EFF_PUBLIC_URL:-${LOCAL_URL}}"
fi

printf '\n%s══════════════════════════════════════════════════════════════%s\n' "${C_GREEN}" "${C_RESET}"
printf '%s  ✓ Christmas Tree %s 安装完成%s\n' "${C_BOLD}${C_GREEN}" "${VER_FOR_OUTPUT}" "${C_RESET}"
printf '%s══════════════════════════════════════════════════════════════%s\n\n' "${C_GREEN}" "${C_RESET}"
printf '  对外地址：      %s\n' "${DISPLAY_URL}"
printf '  本机访问/健康： %s  （健康检查：%s）\n' "${LOCAL_URL}" "${HEALTH_URL}"
printf '  安装目录：      %s\n' "${DIR}"
printf '  管理员用户名：  %s\n' "${EFF_ADMIN_USERNAME}"
if [[ "${NEW_ENV}" == "1" ]]; then
  printf '  管理员密码：    见上方一次性显示（已保存到 %s/.env）\n' "${DIR}"
else
  printf '  管理员密码：    保持不变（见 %s/.env）\n' "${DIR}"
fi
if [[ "${MODE}" == "systemd" ]]; then
  printf '  运行方式：      systemd 服务 %s.service（已 enable；专用用户 %s）\n' "${SERVICE_NAME}" "${SERVICE_USER}"
  printf '  管理后台：      %s/admin\n' "${DISPLAY_URL}"
  printf '\n  %s常用命令：%s\n' "${C_BOLD}" "${C_RESET}"
  printf '    状态：      sudo systemctl status %s --no-pager\n' "${SERVICE_NAME}"
  printf '    日志：      sudo journalctl -u %s -f\n' "${SERVICE_NAME}"
  printf '    重启：      sudo systemctl restart %s\n' "${SERVICE_NAME}"
  printf '    停止：      sudo systemctl stop %s\n' "${SERVICE_NAME}"
  printf '    升级：      解压新版本包后，在新包目录执行 sudo ./install.sh（保留 .env 与 data/）\n'
  printf '    备份：      cd %s && sudo -u %s -H %s apps/server/dist/cli.js backup\n' "${DIR}" "${SERVICE_USER}" "${NODE_BIN}"
  printf '    重置管理员：cd %s && sudo -u %s -H %s apps/server/dist/cli.js reset-admin --username %s --password-stdin\n' "${DIR}" "${SERVICE_USER}" "${NODE_BIN}" "${EFF_ADMIN_USERNAME}"
  printf '                （建议交互输入新密码；完整示例见 docs/DEPLOYMENT.md）\n'
else
  printf '  运行方式：      nohup 后台进程（PID 文件 %s/run/%s.pid）\n' "${DIR}" "${SERVICE_NAME}"
  printf '  管理后台：      %s/admin\n' "${DISPLAY_URL}"
  printf '\n  %s常用命令：%s\n' "${C_BOLD}" "${C_RESET}"
  printf '    状态：      cat %s/run/%s.pid && kill -0 "$(cat %s/run/%s.pid)" && echo RUNNING\n' "${DIR}" "${SERVICE_NAME}" "${DIR}" "${SERVICE_NAME}"
  printf '    日志：      tail -f %s/logs/%s.log\n' "${DIR}" "${SERVICE_NAME}"
  printf '    重启：      重新运行 ./install.sh（会先停止旧 PID 再启动），或 kill "$(cat %s/run/%s.pid)" 后重新运行\n' "${DIR}" "${SERVICE_NAME}"
  printf '    停止：      kill "$(cat %s/run/%s.pid)"\n' "${DIR}" "${SERVICE_NAME}"
  printf '    升级：      解压新版本包后，在新包目录执行 ./install.sh --no-systemd --dir %s（保留 .env 与 data/）\n' "${DIR}"
  printf '    备份：      cd %s && %s apps/server/dist/cli.js backup\n' "${DIR}" "${NODE_BIN}"
  printf '    重置管理员：cd %s && %s apps/server/dist/cli.js reset-admin --username %s --password-stdin\n' "${DIR}" "${NODE_BIN}" "${EFF_ADMIN_USERNAME}"
fi
printf '\n  %s下一步：%s\n' "${C_BOLD}" "${C_RESET}"
if [[ "${EFF_SCHEME}" == "https" ]]; then
  printf '    · 当前按 HTTPS 反代模式配置（HOST=%s, TRUST_PROXY=%s, COOKIE_SECURE=%s）。\n' "${EFF_HOST}" "${EFF_TRUST_PROXY}" "${EFF_COOKIE_SECURE}"
  printf '    · 请配置 Nginx 或 Caddy 将 https://%s 反代到 127.0.0.1:%s，参考 docs/DEPLOYMENT.md 与 deploy/nginx.conf.example / deploy/Caddyfile.example。\n' "${EFF_PUBLIC_URL#https://}" "${EFF_PORT}"
  printf '    · 反代配置完成前，只能通过本机 %s 访问；配置后用 %s 验证。\n' "${LOCAL_URL}" "${DISPLAY_URL}"
  printf '    · 防火墙仅开放 80/443（以及 SSH）；不要对公网开放 %s。\n' "${EFF_PORT}"
else
  printf '    · 当前为 HTTP 直连模式（PUBLIC_BASE_URL=%s）。若服务器有公网 IP，请在云安全组/防火墙放行 TCP %s。\n' "${EFF_PUBLIC_URL}" "${EFF_PORT}"
  printf '    · 公网发布建议改用 HTTPS：准备域名后重新安装（先用 sudo ./install.sh --domain 你的域名），或参考 docs/DEPLOYMENT.md 配置 Nginx/Caddy 并改用更新 .env。\n'
fi
printf '    · 首次登录后请立即修改管理员密码；详细运维（备份/恢复/升级/故障排查/合规）见 %s/docs/DEPLOYMENT.md。\n' "${DIR}"
printf '\n'
