#!/usr/bin/env bash

# Unified installer for Nowhere nodes (OpenCtrl + Nowhere) and NowhereDash.

set -Eeuo pipefail
umask 027

if [[ "${DEBUG:-0}" == "1" ]]; then
    set -x
fi

RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
BLUE='\033[0;34m'
NC='\033[0m'

DASH_REPO="${NOWHEREDASH_REPO:-NodePassProject/NowhereDash}"
OPENCTRL_REPO="${OPENCTRL_REPO:-NodePassProject/OpenCtrl}"
NOWHERE_REPO="${NOWHERE_REPO:-NodePassProject/Nowhere}"
INSTALLER_URL="${NOWHEREDASH_INSTALLER_URL:-https://raw.githubusercontent.com/NodePassProject/NowhereDash/main/scripts/install.sh}"

DASH_INSTALL_DIR="${NOWHEREDASH_INSTALL_DIR:-/opt/nowheredash}"
DASH_BINARY="$DASH_INSTALL_DIR/bin/nowheredash"
DASH_CONFIG="$DASH_INSTALL_DIR/config.env"
DASH_SERVICE="${NOWHEREDASH_SERVICE:-nowheredash}"
DASH_UNIT="/etc/systemd/system/$DASH_SERVICE.service"
DASH_USER="nowhere"
DASH_CTL="${NOWHEREDASH_CTL:-/usr/local/bin/nowheredash-ctl}"
DASH_USER_MARKER="$DASH_INSTALL_DIR/.installer-created-user"

NODE_INSTALL_DIR="${NOWHERE_NODE_INSTALL_DIR:-/opt/openctrl}"
NODE_BIN_DIR="$NODE_INSTALL_DIR/bin"
NODE_STATE_DIR="$NODE_BIN_DIR/gob"
OPENCTRL_BINARY="$NODE_BIN_DIR/openctrl"
NOWHERE_BINARY="$NODE_BIN_DIR/nowhere"
NOWHERE_EXISTING_BINARY="${NOWHERE_EXISTING_BINARY:-}"
NOWHERE_REUSE_MANAGED=0
NODE_CONFIG_DIR="${OPENCTRL_CONFIG_DIR:-/etc/openctrl}"
NODE_ENV_FILE="$NODE_CONFIG_DIR/openctrl.env"
NODE_INSTALL_CONFIG="$NODE_CONFIG_DIR/install.conf"
NODE_API_KEY_FILE="$NODE_CONFIG_DIR/api-key"
NODE_ENDPOINT_FILE="$NODE_CONFIG_DIR/endpoint.env"
NODE_CERT_DIR="$NODE_CONFIG_DIR/certs"
NOWHERE_CERT_DIR="${NOWHERE_CERT_DIR:-/etc/nowhere/certs}"
NODE_SERVICE="${NOWHERE_NODE_SERVICE:-openctrl}"
NODE_UNIT="/etc/systemd/system/$NODE_SERVICE.service"
NODE_USER="openctrl"
NODE_CTL="${NOWHERE_NODE_CTL:-/usr/local/bin/nowhere-ctl}"
BIN_LINK_DIR="${NOWHERE_BIN_LINK_DIR:-/usr/local/bin}"
NODE_USER_MARKER="$NODE_INSTALL_DIR/.installer-created-user"

ACTION="menu"
TARGET=""
ASSUME_YES=0
PURGE=0
NO_FIREWALL=0
GITHUB_PROXY="${NOWHEREDASH_GITHUB_PROXY:-}"
GITHUB_PROXY_SET=0
REGISTER_URL=""
REGISTER_TOKEN=""
NODE_REGISTERED=0
CONNECTION_MODE="direct"
MANAGEMENT_MODE="fleet"
MANAGEMENT_MODE_SET=0
CERTIFICATE_PROVIDER="manual"
ACME_EMAIL=""
CERTIFICATE_DOMAIN=""
AGENT_CONFIG_DIR="${NOWHERE_AGENT_CONFIG_DIR:-/etc/nowhere-agent}"
AGENT_INSTALL_DIR="${NOWHERE_AGENT_INSTALL_DIR:-/opt/nowhere-agent}"
AGENT_STATE_DIR="${NOWHERE_AGENT_STATE_DIR:-/var/lib/nowhere-agent}"
AGENT_SERVICE="${NOWHERE_AGENT_SERVICE:-nowhere-agent}"
AGENT_CERT_ROOT="${NOWHERE_AGENT_CERT_ROOT:-/etc/nowhere/agent-tls}"
AGENT_BINARY="$AGENT_INSTALL_DIR/nowheredash-agent"
AGENT_UNIT="/etc/systemd/system/$AGENT_SERVICE.service"
WORK_DIR=""
OS_ID=""
PLATFORM=""
MACHINE=""
GO_ARCH=""
DASH_ARCH=""
RUST_ARCH=""
ADMIN_GROUP="root"
NODE_STDOUT_LOG=""
NODE_STDERR_LOG=""

DASH_PORT="4000"
DASH_LISTEN_HOST="${NOWHEREDASH_LISTEN_HOST:-}"
DASH_LISTEN_SET=0
LOCAL_PUBLIC_HOST="${NOWHEREDASH_LOCAL_PUBLIC_HOST:-}"
DASH_CHANNEL="stable"
DASH_REQUESTED_VERSION=""
DASH_ENABLE_HTTPS="false"
DASH_CERT_PATH=""
DASH_KEY_PATH=""
DASH_PORT_SET=0
DASH_CHANNEL_SET=0
DASH_VERSION_SET=0
DASH_HTTPS_SET=0
DASH_CERT_SET=0
DASH_KEY_SET=0
DASH_DOMAIN=""
DASH_ACME_EMAIL=""
DASH_DOMAIN_SET=0
DASH_ACME_EMAIL_SET=0
ACME_AGREE_TOS=0

NODE_LISTEN_HOST="0.0.0.0"
NODE_PUBLIC_HOST=""
NODE_PORT="10101"
NODE_PREFIX="api"
NODE_TLS="1"
NODE_CERT_PATH=""
NODE_KEY_PATH=""
OPENCTRL_REQUESTED_VERSION=""
NOWHERE_REQUESTED_VERSION=""
NODE_LISTEN_SET=0
NODE_PUBLIC_SET=0
NODE_PORT_SET=0
NODE_PREFIX_SET=0
NODE_TLS_SET=0
NODE_CERT_SET=0
NODE_KEY_SET=0
OPENCTRL_VERSION_SET=0
NOWHERE_VERSION_SET=0
NODE_UPDATE_PENDING=0
NODE_WAS_ACTIVE=0
NODE_ROLLBACK_FILES=()

RELEASE_VERSION=""
RELEASE_ASSET=""
RELEASE_BINARY=""

if [[ -n "$GITHUB_PROXY" ]]; then
    GITHUB_PROXY_SET=1
fi

log_info() {
    printf '%b[INFO]%b %s\n' "$BLUE" "$NC" "$*"
}

log_success() {
    printf '%b[SUCCESS]%b %s\n' "$GREEN" "$NC" "$*"
}

log_warning() {
    printf '%b[WARNING]%b %s\n' "$YELLOW" "$NC" "$*" >&2
}

log_error() {
    printf '%b[ERROR]%b %s\n' "$RED" "$NC" "$*" >&2
}

die() {
    log_error "$*"
    exit 1
}

cleanup() {
    if [[ "$NODE_UPDATE_PENDING" -eq 1 ]]; then
        rollback_node_update
    fi
    if [[ -n "$WORK_DIR" && -d "$WORK_DIR" ]]; then
        rm -rf -- "$WORK_DIR"
    fi
}

on_error() {
    local code=$?
    local line="$1"
    trap - ERR
    log_error "操作在第 $line 行失败，请查看上方日志。"
    exit "$code"
}

trap cleanup EXIT
trap 'on_error "$LINENO"' ERR

show_help() {
    cat <<EOF
Nowhere / NowhereDash 统一安装脚本

平台支持:
  Linux                 Dash 与节点（systemd；Nowhere 使用静态 musl 包）
  macOS Apple Silicon   节点（launchd）
  Windows x86_64        请使用 scripts/install.ps1

用法:
  $0
  $0 install [dash|nowhere|openctrl|all] [选项]
  $0 update [dash|nowhere|openctrl|all] [选项]
  $0 uninstall [dash|nowhere|openctrl|all] [--purge] [--yes]
  $0 status [dash|nowhere|openctrl|all]
  $0 switch [dash]

兼容旧用法:
  $0 install --port 4000
  $0 uninstall

通用选项:
  --yes, --non-interactive     使用默认值，不显示配置向导
  --purge                      卸载 Dash 时同时删除配置、状态和数据
  --no-firewall                不自动添加防火墙规则
  --github-proxy URL           GitHub 下载代理前缀，例如 https://ghfast.top

NowhereDash 选项:
  --management-mode MODE      fleet=集中管理（默认），local=本机面板与本地节点
  --port, --dash-port PORT     Dash 监听端口，默认 4000
  --dash-listen HOST           Dash 监听地址（默认全部接口）
  --local-public-host HOST     本机实例导出给客户端使用的域名或 IP
  --beta                       安装最新预发布版本
  --stable                     安装最新正式版本
  --version VERSION            指定 Dash Release
  --https                      使用已有 PEM 证书启用 HTTPS
  --http                       禁用 Dash 内置 HTTPS
  --cert PATH                  Dash 证书路径
  --key PATH                   Dash 私钥路径
  --dash-domain DOMAIN         自动签发 Dash HTTPS 证书（默认端口 443）
  --dash-acme-email EMAIL      Dash 证书联系邮箱，自动安装 Certbot 与续期服务
  --agree-acme-tos             明确同意 Let's Encrypt 服务条款（自动签发必需）

Nowhere 节点选项（自动安装 OpenCtrl）:
  --openctrl-listen HOST       OpenCtrl 监听地址，默认 0.0.0.0
  --openctrl-public-host HOST  提供给 Dash 连接的域名或 IP
  --openctrl-port PORT         OpenCtrl 端口，默认 10101
  --openctrl-prefix PATH       API 前缀，默认 api
  --openctrl-tls 0|1|2        0=HTTP，1=自签 TLS，2=已有 PEM
  --openctrl-cert PATH         OpenCtrl TLS 证书路径
  --openctrl-key PATH          OpenCtrl TLS 私钥路径
  --openctrl-version VERSION   指定 OpenCtrl Release
  --nowhere-version VERSION    指定 Nowhere Release
  --nowhere-binary PATH        复用已有 Nowhere（二进制须支持 3.x）
  --register-url URL           NowhereDash 自动注册接口
  --register-token TOKEN       NowhereDash 签发的一次性注册令牌
  --connection-mode MODE       direct=Dash 主动连接，agent=Agent 主动连接（Linux）
  --certificate-provider NAME  manual、certd 或 certbot（certbot 需要 Agent）
  --certificate-domain DOMAIN  Certbot 的业务 TLS 域名（HTTP-01 需解析到本机）
  --acme-email EMAIL           Certbot 的 ACME 联系邮箱

示例:
  $0 install nowhere
  $0 install openctrl
  $0 install dash --port 4000
  $0 install all
  $0 install nowhere --openctrl-public-host node.example.com \\
      --openctrl-tls 2 --openctrl-cert /path/fullchain.pem \\
      --openctrl-key /path/privkey.pem
  $0 install nowhere --yes \\
      --register-url https://dash.example.com/api/endpoints/register \\
      --register-token TOKEN
EOF
}

require_value() {
    [[ "$2" -ge 2 ]] || die "选项 $1 缺少参数。"
}

parse_args() {
    if [[ $# -eq 0 ]]; then
        ACTION="menu"
        return
    fi

    case "$1" in
        install|update|uninstall|status|switch)
            ACTION="$1"
            shift
            ;;
        dash)
            ACTION="install"
            TARGET="dash"
            shift
            ;;
        nowhere|node|openctrl)
            ACTION="install"
            TARGET="nowhere"
            shift
            ;;
        all)
            ACTION="install"
            TARGET="all"
            shift
            ;;
        --help|-h|help)
            ACTION="help"
            shift
            ;;
        *)
            ACTION="install"
            ;;
    esac

    while [[ $# -gt 0 ]]; do
        case "$1" in
            dash)
                TARGET="dash"
                shift
                ;;
            nowhere|node|openctrl)
                TARGET="nowhere"
                shift
                ;;
            all)
                TARGET="all"
                shift
                ;;
            --yes|--non-interactive|-y)
                ASSUME_YES=1
                shift
                ;;
            --purge)
                PURGE=1
                shift
                ;;
            --no-firewall)
                NO_FIREWALL=1
                shift
                ;;
            --github-proxy)
                require_value "$1" "$#"
                GITHUB_PROXY="$2"
                GITHUB_PROXY_SET=1
                shift 2
                ;;
            --port|--dash-port)
                require_value "$1" "$#"
                DASH_PORT="$2"
                DASH_PORT_SET=1
                shift 2
                ;;
            --beta)
                DASH_CHANNEL="beta"
                DASH_CHANNEL_SET=1
                shift
                ;;
            --stable)
                DASH_CHANNEL="stable"
                DASH_CHANNEL_SET=1
                shift
                ;;
            --version|--dash-version)
                require_value "$1" "$#"
                DASH_REQUESTED_VERSION="$2"
                DASH_VERSION_SET=1
                shift 2
                ;;
            --https)
                DASH_ENABLE_HTTPS="true"
                DASH_HTTPS_SET=1
                shift
                ;;
            --dash-domain)
                require_value "$1" "$#"; DASH_DOMAIN="$2"; DASH_DOMAIN_SET=1; shift 2 ;;
            --dash-acme-email)
                require_value "$1" "$#"; DASH_ACME_EMAIL="$2"; DASH_ACME_EMAIL_SET=1; shift 2 ;;
            --agree-acme-tos)
                ACME_AGREE_TOS=1; shift ;;
            --http)
                DASH_ENABLE_HTTPS="false"
                DASH_HTTPS_SET=1
                shift
                ;;
            --cert|--dash-cert)
                require_value "$1" "$#"
                DASH_CERT_PATH="$2"
                DASH_CERT_SET=1
                shift 2
                ;;
            --key|--dash-key)
                require_value "$1" "$#"
                DASH_KEY_PATH="$2"
                DASH_KEY_SET=1
                shift 2
                ;;
            --openctrl-listen)
                require_value "$1" "$#"
                NODE_LISTEN_HOST="$2"
                NODE_LISTEN_SET=1
                shift 2
                ;;
            --openctrl-public-host)
                require_value "$1" "$#"
                NODE_PUBLIC_HOST="$2"
                NODE_PUBLIC_SET=1
                shift 2
                ;;
            --openctrl-port)
                require_value "$1" "$#"
                NODE_PORT="$2"
                NODE_PORT_SET=1
                shift 2
                ;;
            --openctrl-prefix)
                require_value "$1" "$#"
                NODE_PREFIX="$2"
                NODE_PREFIX_SET=1
                shift 2
                ;;
            --openctrl-tls)
                require_value "$1" "$#"
                NODE_TLS="$2"
                NODE_TLS_SET=1
                shift 2
                ;;
            --openctrl-cert)
                require_value "$1" "$#"
                NODE_CERT_PATH="$2"
                NODE_CERT_SET=1
                shift 2
                ;;
            --openctrl-key)
                require_value "$1" "$#"
                NODE_KEY_PATH="$2"
                NODE_KEY_SET=1
                shift 2
                ;;
            --openctrl-version)
                require_value "$1" "$#"
                OPENCTRL_REQUESTED_VERSION="$2"
                OPENCTRL_VERSION_SET=1
                shift 2
                ;;
            --nowhere-version)
                require_value "$1" "$#"
                NOWHERE_REQUESTED_VERSION="$2"
                NOWHERE_VERSION_SET=1
                shift 2
                ;;
            --nowhere-binary)
                require_value "$1" "$#"
                NOWHERE_EXISTING_BINARY="$2"
                shift 2
                ;;
            --register-url)
                require_value "$1" "$#"
                REGISTER_URL="$2"
                shift 2
                ;;
            --register-token)
                require_value "$1" "$#"
                REGISTER_TOKEN="$2"
                shift 2
                ;;
            --connection-mode)
                require_value "$1" "$#"; CONNECTION_MODE="$2"; shift 2 ;;
            --management-mode)
                require_value "$1" "$#"; MANAGEMENT_MODE="$2"; MANAGEMENT_MODE_SET=1; shift 2 ;;
            --dash-listen)
                require_value "$1" "$#"; DASH_LISTEN_HOST="$2"; DASH_LISTEN_SET=1; shift 2 ;;
            --local-public-host)
                require_value "$1" "$#"; LOCAL_PUBLIC_HOST="$2"; shift 2 ;;
            --certificate-provider)
                require_value "$1" "$#"; CERTIFICATE_PROVIDER="$2"; shift 2 ;;
            --certificate-domain)
                require_value "$1" "$#"; CERTIFICATE_DOMAIN="$2"; shift 2 ;;
            --acme-email)
                require_value "$1" "$#"; ACME_EMAIL="$2"; shift 2 ;;
            --help|-h)
                ACTION="help"
                shift
                ;;
            *)
                die "未知参数: $1"
                ;;
        esac
    done

    if [[ -z "$TARGET" ]]; then
        TARGET="dash"
    fi
    if [[ "$DASH_DOMAIN_SET" -eq 1 ]]; then
        [[ "$TARGET" != "nowhere" ]] || die "--dash-domain 仅适用于 Dash。"
        [[ "$DASH_HTTPS_SET" -eq 0 || "$DASH_ENABLE_HTTPS" == "true" ]] || die "--http 不能与 --dash-domain 同时使用。"
        [[ "$DASH_CERT_SET" -eq 0 && "$DASH_KEY_SET" -eq 0 ]] || die "自动签发不能同时指定已有 PEM。"
        DASH_ENABLE_HTTPS=true; DASH_HTTPS_SET=1
        if [[ "$DASH_PORT_SET" -eq 0 ]]; then DASH_PORT=443; DASH_PORT_SET=1; fi
    fi
    if [[ "$DASH_CERT_SET" -eq 1 || "$DASH_KEY_SET" -eq 1 ]]; then
        if [[ "$DASH_HTTPS_SET" -eq 0 ]]; then
            DASH_ENABLE_HTTPS="true"
            DASH_HTTPS_SET=1
        elif [[ "$DASH_ENABLE_HTTPS" != "true" ]]; then
            die "--http 不能与 Dash 证书参数同时使用。"
        fi
    fi
    if [[ -n "$REGISTER_URL" || -n "$REGISTER_TOKEN" ]]; then
        [[ -n "$REGISTER_URL" && -n "$REGISTER_TOKEN" ]] ||
            die "--register-url 与 --register-token 必须同时使用。"
        [[ "$TARGET" == "nowhere" || "$TARGET" == "all" ]] ||
            die "自动注册参数仅适用于 Nowhere 节点安装。"
        [[ "$ACTION" == "install" ]] ||
            die "自动注册参数仅适用于首次安装。"
    fi
    [[ "$CONNECTION_MODE" == "direct" || "$CONNECTION_MODE" == "agent" ]] || die "无效连接模式。"
    [[ "$MANAGEMENT_MODE" == "fleet" || "$MANAGEMENT_MODE" == "local" ]] || die "无效面板管理模式。"
    if [[ "$MANAGEMENT_MODE" == "local" ]]; then
        [[ "$CONNECTION_MODE" == "direct" && -z "$REGISTER_URL" ]] || die "本机模式不注册远程端点，也不使用反向 Agent 管理通道。"
        [[ "$TARGET" != "nowhere" ]] || die "本机模式需安装 Dash；请使用 install all --management-mode local。"
        if [[ "$ACTION" == "install" ]]; then
            TARGET="all"
            NODE_LISTEN_HOST="127.0.0.1"; NODE_LISTEN_SET=1
            NODE_PUBLIC_HOST="127.0.0.1"; NODE_PUBLIC_SET=1
            NODE_TLS="0"; NODE_TLS_SET=1
        fi
    fi
    [[ "$CERTIFICATE_PROVIDER" == "manual" || "$CERTIFICATE_PROVIDER" == "certd" || "$CERTIFICATE_PROVIDER" == "certbot" ]] || die "无效证书来源。"
    if [[ "$CONNECTION_MODE" == "agent" ]]; then
        [[ "$ACTION" == "install" && -n "$REGISTER_URL" ]] || die "Agent 安装需要自动注册参数。"
        case "$REGISTER_URL" in
            https://*|http://127.0.0.1:*|http://localhost:*|http://\[::1\]:*) ;;
            *) die "Agent 的 Dash 地址需要 HTTPS；HTTP 仅用于本地 SSH 回环转发。" ;;
        esac
        [[ "$NODE_LISTEN_SET" -eq 0 || "$NODE_LISTEN_HOST" == "127.0.0.1" ]] || die "Agent 模式的 OpenCtrl 必须只监听 127.0.0.1。"
        [[ "$NODE_TLS_SET" -eq 0 || "$NODE_TLS" == "0" ]] || die "Agent 模式本地 OpenCtrl 使用 HTTP；Portal 业务 TLS 单独配置。"
        NODE_LISTEN_HOST="127.0.0.1"; NODE_LISTEN_SET=1
        NODE_PUBLIC_HOST="127.0.0.1"; NODE_PUBLIC_SET=1
        NODE_TLS="0"; NODE_TLS_SET=1
    fi
    if [[ "$CERTIFICATE_PROVIDER" == "certbot" ]]; then
        [[ "$CONNECTION_MODE" == "agent" ]] || die "Certbot 需要 Agent 模式。"
        validate_acme_settings "$CERTIFICATE_DOMAIN" "$ACME_EMAIL"
        [[ "$ACME_AGREE_TOS" -eq 1 ]] || die "Certbot 自动签发需 --agree-acme-tos 确认 Let's Encrypt 服务条款。"
    fi
}

read_answer() {
    local prompt="$1"
    local answer=""
    if [[ -r /dev/tty ]]; then
        IFS= read -r -p "$prompt" answer </dev/tty || return 1
    else
        IFS= read -r -p "$prompt" answer || return 1
    fi
    printf '%s' "$answer"
}

prompt_value() {
    local prompt="$1"
    local default="$2"
    local answer
    if [[ -n "$default" ]]; then
        answer=$(read_answer "$prompt [$default]: ") || die "无法读取交互输入，请使用 --non-interactive。"
        printf '%s' "${answer:-$default}"
    else
        answer=$(read_answer "$prompt: ") || die "无法读取交互输入，请使用 --non-interactive。"
        printf '%s' "$answer"
    fi
}

confirm() {
    local prompt="$1"
    local answer
    if [[ "$ASSUME_YES" -eq 1 ]]; then
        return 0
    fi
    answer=$(read_answer "$prompt [Y/n]: ") || return 1
    [[ -z "$answer" || "$answer" =~ ^[Yy]([Ee][Ss])?$ ]]
}

interactive_menu() {
    local choice
    cat <<'EOF'

==========================================
 Nowhere / NowhereDash 安装管理
==========================================
 1) 安装或更新 Nowhere 节点（OpenCtrl + Nowhere）
 2) 安装或更新 NowhereDash
 3) 同时安装节点和 Dash
 4) 查看服务状态
 5) 卸载组件
 6) 安装本机管理面板（自动接入本机实例）
 0) 退出
EOF
    choice=$(read_answer "请选择: ") || exit 0
    case "$choice" in
        1) ACTION="install"; TARGET="nowhere" ;;
        2) ACTION="install"; TARGET="dash" ;;
        3) ACTION="install"; TARGET="all" ;;
        6) ACTION="install"; TARGET="all"; MANAGEMENT_MODE="local"; MANAGEMENT_MODE_SET=1
           NODE_LISTEN_HOST="127.0.0.1"; NODE_LISTEN_SET=1
           NODE_PUBLIC_HOST="127.0.0.1"; NODE_PUBLIC_SET=1
           NODE_TLS="0"; NODE_TLS_SET=1 ;;
        4) ACTION="status"; TARGET="all" ;;
        5)
            ACTION="uninstall"
            choice=$(read_answer "卸载 [1=Nowhere 节点, 2=Dash, 3=全部]: ") || exit 0
            case "$choice" in
                1) TARGET="nowhere" ;;
                2) TARGET="dash" ;;
                3) TARGET="all" ;;
                *) die "无效选择。" ;;
            esac
            ;;
        0) exit 0 ;;
        *) die "无效选择。" ;;
    esac
}

validate_port() {
    [[ "$1" =~ ^[0-9]+$ ]] && (( 10#$1 >= 1 && 10#$1 <= 65535 ))
}

validate_host() {
    local host="${1#[}"
    host="${host%]}"
    [[ -n "$host" && "$host" =~ ^[A-Za-z0-9._:-]+$ ]]
}

validate_prefix() {
    [[ "$1" =~ ^[A-Za-z0-9_-]+(/[A-Za-z0-9_-]+)*$ ]]
}

validate_version() {
    [[ "$1" =~ ^v?[0-9]+(\.[0-9]+){1,3}([.-][A-Za-z0-9._-]+)?$ ]]
}

validate_http_url() {
    [[ "$1" =~ ^https?://[^[:space:]]+$ ]] &&
        [[ "$1" != *$'\n'* && "$1" != *$'\r'* ]]
}

validate_github_proxy() {
    [[ -z "$1" ]] && return 0
    validate_http_url "$1" || return 1
    [[ "$1" != *'"'* && "$1" != *"'"* && "$1" != *'`'* && "$1" != *'\'* ]]
}

github_url() {
    local url="$1"
    if [[ -z "$GITHUB_PROXY" ]]; then
        printf '%s' "$url"
    else
        printf '%s/%s' "${GITHUB_PROXY%/}" "$url"
    fi
}

format_url_host() {
    local host="$1"
    if [[ "$host" == \[*\] ]]; then
        printf '%s' "$host"
    elif [[ "$host" == *:* ]]; then
        printf '[%s]' "$host"
    else
        printf '%s' "$host"
    fi
}

urlencode() {
    local LC_ALL=C
    local value="$1"
    local output=""
    local char encoded
    local i
    for ((i = 0; i < ${#value}; i++)); do
        char="${value:i:1}"
        case "$char" in
            [A-Za-z0-9._~-])
                output+="$char"
                ;;
            *)
                printf -v encoded '%%%02X' "'$char"
                output+="$encoded"
                ;;
        esac
    done
    printf '%s' "$output"
}

base64_string() {
    printf '%s' "$1" | base64 | tr -d '\r\n'
}

build_import_uri() {
    local api_url="$1"
    local api_key="$2"
    printf 'np://master?url=%s&key=%s' "$(base64_string "$api_url")" "$(base64_string "$api_key")"
}

json_escape() {
    local value="$1"
    value=${value//\\/\\\\}
    value=${value//\"/\\\"}
    value=${value//$'\n'/\\n}
    value=${value//$'\r'/\\r}
    value=${value//$'\t'/\\t}
    printf '%s' "$value"
}

xml_escape() {
    local value="$1"
    value=${value//&/&amp;}
    value=${value//</&lt;}
    value=${value//>/&gt;}
    value=${value//\"/&quot;}
    value=${value//\'/&apos;}
    printf '%s' "$value"
}

config_get() {
    local file="$1"
    local key="$2"
    [[ -f "$file" ]] || return 0
    awk -v wanted="$key" '
        index($0, wanted "=") == 1 {
            sub(/^[^=]*=/, "")
            sub(/\r$/, "")
            print
            exit
        }
    ' "$file"
}

detect_public_host() {
    local detected=""
    detected=$(curl -4fsS --connect-timeout 3 --max-time 5 https://api.ipify.org 2>/dev/null || true)
    if ! validate_host "$detected"; then
        detected=$(hostname -I 2>/dev/null | awk '{print $1}' || true)
    fi
    if validate_host "$detected"; then
        printf '%s' "$detected"
    else
        printf '127.0.0.1'
    fi
}

reported_node_host() {
    local host="${NODE_PUBLIC_HOST:-}"
    case "$host" in ""|localhost|127.*|::1|'[::1]'|0.0.0.0|::|'[::]') host=$(detect_public_host) ;; esac
    case "$host" in ""|localhost|127.*|::1|'[::1]'|0.0.0.0|::|'[::]') printf '' ;; *) if validate_host "$host"; then printf '%s' "$host"; fi ;; esac
}

require_root() {
    [[ "$(id -u)" -eq 0 ]] || die "此操作需要 root 权限，请使用 sudo。"
}

detect_system() {
    PLATFORM=$(uname -s)
    MACHINE=$(uname -m)

    case "$PLATFORM" in
        Linux)
            OS_ID=$(awk -F= '$1 == "ID" {gsub(/"/, "", $2); print $2; exit}' /etc/os-release 2>/dev/null || true)
            OS_ID="${OS_ID:-linux}"
            case "$MACHINE" in
                x86_64|amd64)
                    GO_ARCH="amd64"
                    DASH_ARCH="x86_64"
                    RUST_ARCH="x86_64"
                    ;;
                aarch64|arm64)
                    GO_ARCH="arm64"
                    DASH_ARCH="arm64"
                    RUST_ARCH="aarch64"
                    ;;
                armv7l)
                    GO_ARCH="arm"
                    DASH_ARCH="armv7hf"
                    RUST_ARCH=""
                    ;;
                armv6l)
                    GO_ARCH="arm"
                    DASH_ARCH="armv6hf"
                    RUST_ARCH=""
                    ;;
                *) die "不支持的 Linux 架构: $MACHINE" ;;
            esac
            # The musl build is static and avoids the host glibc version entirely.
            command -v systemctl >/dev/null 2>&1 || die "未找到 systemctl，本脚本在 Linux 上需要 systemd。"
            [[ -d /run/systemd/system ]] || die "systemd 当前未运行。"
            ;;
        Darwin)
            OS_ID="macos"
            ADMIN_GROUP="wheel"
            NODE_USER="nobody"
            NODE_SERVICE="com.nodepass.openctrl"
            NODE_UNIT="/Library/LaunchDaemons/$NODE_SERVICE.plist"
            NODE_STDOUT_LOG="$NODE_INSTALL_DIR/logs/openctrl.log"
            NODE_STDERR_LOG="$NODE_INSTALL_DIR/logs/openctrl-error.log"
            case "$MACHINE" in
                arm64|aarch64)
                    GO_ARCH="arm64"
                    RUST_ARCH="aarch64"
                    ;;
                x86_64|amd64)
                    GO_ARCH="amd64"
                    RUST_ARCH=""
                    ;;
                *) die "不支持的 macOS 架构: $MACHINE" ;;
            esac
            command -v launchctl >/dev/null 2>&1 || die "未找到 launchctl。"
            ;;
        MINGW*|MSYS*|CYGWIN*)
            die "Windows 请在管理员 PowerShell 中运行 scripts/install.ps1。"
            ;;
        *)
            die "不支持的操作系统: $PLATFORM"
            ;;
    esac

    if [[ "$PLATFORM" == "Linux" ]]; then
        log_info "系统: $OS_ID, 架构: $MACHINE, Nowhere 资产: musl"
    else
        log_info "系统: $OS_ID, 架构: $MACHINE"
    fi
}

install_dependencies() {
    local missing=()
    local command
    for command in curl tar awk sed grep find install base64 tr jq; do
        command -v "$command" >/dev/null 2>&1 || missing+=("$command")
    done
    if ! command -v sha256sum >/dev/null 2>&1 &&
        ! command -v shasum >/dev/null 2>&1 &&
        ! command -v openssl >/dev/null 2>&1; then
        missing+=("SHA-256")
    fi
    if [[ ${#missing[@]} -eq 0 ]]; then
        return
    fi

    if [[ "$PLATFORM" == "Darwin" ]]; then
        die "缺少基础命令: ${missing[*]}。请安装 Xcode Command Line Tools；jq 可使用 brew install jq 安装。"
    fi

    log_info "安装基础依赖: ${missing[*]}"
    if command -v apt-get >/dev/null 2>&1; then
        apt-get update
        DEBIAN_FRONTEND=noninteractive apt-get install -y curl ca-certificates tar coreutils findutils gawk jq
    elif command -v dnf >/dev/null 2>&1; then
        dnf install -y curl ca-certificates tar coreutils findutils gawk jq
    elif command -v yum >/dev/null 2>&1; then
        yum install -y curl ca-certificates tar coreutils findutils gawk jq
    elif command -v pacman >/dev/null 2>&1; then
        pacman -Sy --noconfirm curl ca-certificates tar coreutils findutils gawk jq
    elif command -v apk >/dev/null 2>&1; then
        apk add --no-cache bash curl ca-certificates tar coreutils findutils gawk shadow jq
    else
        die "无法自动安装依赖，请先安装 curl、tar、coreutils、findutils、awk 和 jq。"
    fi
}

make_work_dir() {
    if [[ -z "$WORK_DIR" ]]; then
        WORK_DIR=$(mktemp -d "${TMPDIR:-/tmp}/nowheredash-install.XXXXXX")
    fi
}

github_get() {
    local url="$1"
    local output="$2"
    local args=(--fail --silent --show-error --location --retry 3 --connect-timeout 10)
    if [[ -n "${GITHUB_TOKEN:-}" ]]; then
        args+=(-H "Authorization: Bearer $GITHUB_TOKEN")
    fi
    args+=(-H "Accept: application/vnd.github+json")
    curl "${args[@]}" --output "$output" "$(github_url "$url")"
}

download_file() {
    local url="$1"
    local output="$2"
    curl --fail --silent --show-error --location --retry 3 --connect-timeout 10 \
        --output "$output" "$(github_url "$url")"
}

json_first_string() {
    local key="$1"
    local file="$2"
    sed -nE "s/.*\"$key\":[[:space:]]*\"([^\"]+)\".*/\1/p" "$file" | head -n 1
}

latest_prerelease_tag() {
    awk '
        /"tag_name"[[:space:]]*:/ {
            line = $0
            sub(/^.*"tag_name":[[:space:]]*"/, "", line)
            sub(/".*$/, "", line)
            tag = line
        }
        /"prerelease"[[:space:]]*:[[:space:]]*true/ && tag != "" {
            print tag
            exit
        }
    ' "$1"
}

fetch_release_json() {
    local repo="$1"
    local requested="$2"
    local channel="$3"
    local output="$4"
    local endpoint tag list_file

    if [[ -n "$requested" ]]; then
        validate_version "$requested" || die "无效版本号: $requested"
        [[ "$requested" == v* ]] || requested="v$requested"
        endpoint="https://api.github.com/repos/$repo/releases/tags/$requested"
    elif [[ "$channel" == "beta" ]]; then
        list_file="$WORK_DIR/releases-$RANDOM.json"
        if ! github_get "https://api.github.com/repos/$repo/releases?per_page=30" "$list_file"; then
            die "无法获取 $repo 的 Release 列表。"
        fi
        tag=$(latest_prerelease_tag "$list_file")
        [[ -n "$tag" ]] || die "$repo 当前没有可用的预发布版本。"
        endpoint="https://api.github.com/repos/$repo/releases/tags/$tag"
    else
        endpoint="https://api.github.com/repos/$repo/releases/latest"
    fi

    if ! github_get "$endpoint" "$output"; then
        die "无法获取 $repo Release，请检查仓库、版本和网络。"
    fi
    RELEASE_VERSION=$(json_first_string tag_name "$output")
    [[ -n "$RELEASE_VERSION" ]] || die "无法解析 $repo Release 版本。"
}

release_asset_url() {
    local file="$1"
    local pattern="$2"
    local url name lower
    while IFS= read -r url; do
        name="${url##*/}"
        lower=$(printf '%s' "$name" | tr '[:upper:]' '[:lower:]')
        if [[ "$lower" =~ $pattern ]]; then
            printf '%s' "$url"
            return 0
        fi
    done < <(sed -nE 's/.*"browser_download_url":[[:space:]]*"([^"]+)".*/\1/p' "$file")
    return 1
}

release_asset_digest() {
    local file="$1"
    local asset="$2"
    awk -v wanted="$asset" '
        /"name":[[:space:]]*"/ {
            line = $0
            sub(/^.*"name":[[:space:]]*"/, "", line)
            sub(/".*$/, "", line)
            active = (line == wanted)
        }
        active && /"digest":[[:space:]]*"sha256:/ {
            line = $0
            sub(/^.*"digest":[[:space:]]*"sha256:/, "", line)
            sub(/".*$/, "", line)
            print line
            exit
        }
    ' "$file"
}

release_checksum_url() {
    local file="$1"
    local url name lower
    while IFS= read -r url; do
        name="${url##*/}"
        lower=$(printf '%s' "$name" | tr '[:upper:]' '[:lower:]')
        if [[ "$lower" =~ (checksums|checksum|sha256).*\.txt$ ]]; then
            printf '%s' "$url"
            return 0
        fi
    done < <(sed -nE 's/.*"browser_download_url":[[:space:]]*"([^"]+)".*/\1/p' "$file")
    return 1
}

sha256_file() {
    if command -v sha256sum >/dev/null 2>&1; then
        sha256sum "$1" | awk '{print $1}'
    elif command -v shasum >/dev/null 2>&1; then
        shasum -a 256 "$1" | awk '{print $1}'
    elif command -v openssl >/dev/null 2>&1; then
        openssl dgst -sha256 "$1" | awk '{print $NF}'
    else
        return 1
    fi
}

verify_sha256() {
    local file="$1"
    local expected="$2"
    local actual
    actual=$(sha256_file "$file") || {
        die "系统没有 SHA-256 工具，无法校验下载产物。"
    }
    [[ "$actual" == "$expected" ]] || die "SHA-256 校验失败: $(basename "$file")"
    log_success "SHA-256 校验通过: $(basename "$file")"
}

download_release_binary() {
    local label="$1"
    local repo="$2"
    local requested="$3"
    local channel="$4"
    local asset_pattern="$5"
    local binary_name="$6"
    local output_binary="$7"
    local release_json archive listing extract_dir url asset digest checksum_url checksum_file expected binary

    make_work_dir
    release_json="$WORK_DIR/$label-release.json"
    archive="$WORK_DIR/$label.tar.gz"
    listing="$WORK_DIR/$label-contents.txt"
    extract_dir="$WORK_DIR/$label-extract"

    fetch_release_json "$repo" "$requested" "$channel" "$release_json"
    url=$(release_asset_url "$release_json" "$asset_pattern") ||
        die "在 $repo $RELEASE_VERSION 中找不到当前架构资产。"
    asset="${url##*/}"

    log_info "下载 $repo $RELEASE_VERSION: $asset"
    download_file "$url" "$archive"
    [[ -s "$archive" ]] || die "下载文件为空: $asset"

    digest=$(release_asset_digest "$release_json" "$asset")
    if [[ -n "$digest" ]]; then
        verify_sha256 "$archive" "$digest"
    else
        checksum_url=$(release_checksum_url "$release_json" || true)
        if [[ -n "$checksum_url" ]]; then
            checksum_file="$WORK_DIR/$label-checksums.txt"
            download_file "$checksum_url" "$checksum_file"
            expected=$(awk -v wanted="$asset" '
                {
                    name = $NF
                    sub(/^\*/, "", name)
                    if (name == wanted) {
                        print $1
                        exit
                    }
                }
            ' "$checksum_file")
            if [[ -n "$expected" ]]; then
                verify_sha256 "$archive" "$expected"
            else
                [[ "$label" != "agent" ]] || die "$asset 缺少 SHA-256 校验值。"
                log_warning "$asset 未出现在 Release checksum 文件中。"
            fi
        else
            [[ "$label" != "agent" ]] || die "Agent Release 缺少 SHA-256 校验文件。"
            log_warning "$repo $RELEASE_VERSION 没有提供可用的 SHA-256 digest。"
        fi
    fi

    if ! tar -tzf "$archive" >"$listing"; then
        die "无法读取 Release 压缩包: $asset"
    fi
    if grep -Eq '(^/|(^|/)\.\.(/|$))' "$listing"; then
        die "Release 压缩包包含不安全路径: $asset"
    fi
    mkdir -p "$extract_dir"
    tar -xzf "$archive" -C "$extract_dir"
    binary=$(find "$extract_dir" -type f -name "$binary_name" -print -quit)
    [[ -n "$binary" ]] || die "压缩包中未找到 $binary_name。"
    install -m 0755 "$binary" "$output_binary"

    RELEASE_ASSET="$asset"
    RELEASE_BINARY="$output_binary"
}

system_group_exists() {
    local group="$1"
    if command -v getent >/dev/null 2>&1; then
        getent group "$group" >/dev/null 2>&1
    else
        awk -F: -v wanted="$group" '$1 == wanted { found = 1 } END { exit !found }' /etc/group
    fi
}

ensure_system_group() {
    local group="$1"
    system_group_exists "$group" && return 0
    if command -v groupadd >/dev/null 2>&1; then
        groupadd --system "$group"
    elif command -v addgroup >/dev/null 2>&1; then
        addgroup -S "$group"
    else
        die "无法创建系统组 $group。"
    fi
}

ensure_system_user() {
    local user="$1"
    local home="$2"
    local shell="/bin/false"
    [[ -x /usr/sbin/nologin ]] && shell="/usr/sbin/nologin"
    ensure_system_group "$user"
    if id "$user" >/dev/null 2>&1; then
        return
    fi
    if command -v useradd >/dev/null 2>&1; then
        useradd --system --gid "$user" --home-dir "$home" --no-create-home --shell "$shell" "$user"
    elif command -v adduser >/dev/null 2>&1; then
        adduser -S -H -G "$user" -h "$home" -s "$shell" "$user"
    else
        die "无法创建系统用户 $user。"
    fi
}

install_binary_atomic() {
    local source="$1"
    local destination="$2"
    local owner="$3"
    local group="$4"
    mkdir -p "$(dirname "$destination")"
    if [[ -f "$destination" ]]; then
        cp -p "$destination" "$destination.previous"
    fi
    install -m 0755 -o "$owner" -g "$group" "$source" "$destination.new"
    mv -f "$destination.new" "$destination"
}

rollback_binary() {
    local destination="$1"
    if [[ -f "$destination.previous" ]]; then
        log_warning "恢复上一版本: $destination"
        mv -f "$destination.previous" "$destination"
    fi
}

node_service_is_active() {
    if [[ "$PLATFORM" == "Darwin" ]]; then
        launchctl print "system/$NODE_SERVICE" 2>/dev/null | grep -q 'state = running'
    else
        systemctl is-active --quiet "$NODE_SERVICE"
    fi
}

stop_node_service() {
    if [[ "$PLATFORM" == "Darwin" ]]; then
        launchctl bootout system "$NODE_UNIT" >/dev/null 2>&1 || true
    else
        systemctl stop "$NODE_SERVICE"
    fi
}

start_node_service() {
    if [[ "$PLATFORM" == "Darwin" ]]; then
        launchctl bootout system "$NODE_UNIT" >/dev/null 2>&1 || true
        launchctl bootstrap system "$NODE_UNIT"
        launchctl enable "system/$NODE_SERVICE"
        launchctl kickstart -k "system/$NODE_SERVICE"
    else
        systemctl daemon-reload
        systemctl enable "$NODE_SERVICE" >/dev/null
        systemctl restart "$NODE_SERVICE"
    fi
}

restart_node_service() {
    if [[ "$PLATFORM" == "Darwin" ]]; then
        launchctl kickstart -k "system/$NODE_SERVICE"
    else
        systemctl restart "$NODE_SERVICE"
    fi
}

disable_node_service() {
    if [[ "$PLATFORM" == "Darwin" ]]; then
        launchctl bootout system "$NODE_UNIT" >/dev/null 2>&1 || true
        launchctl disable "system/$NODE_SERVICE" >/dev/null 2>&1 || true
    else
        systemctl disable --now "$NODE_SERVICE" >/dev/null 2>&1 || true
    fi
}

wait_service_active() {
    local service="$1"
    local attempts="${2:-20}"
    local i
    for ((i = 0; i < attempts; i++)); do
        if [[ "$service" == "$NODE_SERVICE" ]] && node_service_is_active; then
            return 0
        fi
        if [[ "$service" != "$NODE_SERVICE" ]] && systemctl is-active --quiet "$service"; then
            return 0
        fi
        sleep 1
    done
    return 1
}

open_firewall_port() {
    local port="$1"
    [[ "$NO_FIREWALL" -eq 0 ]] || return 0
    if [[ "$PLATFORM" == "Darwin" ]]; then
        log_warning "macOS 防火墙未自动修改；请确认 TCP/$port 可访问。"
        return 0
    fi
    if command -v ufw >/dev/null 2>&1 && ufw status 2>/dev/null | grep -q 'Status: active'; then
        ufw allow "$port/tcp" >/dev/null
        log_success "已添加 UFW TCP/$port 规则。"
    elif command -v firewall-cmd >/dev/null 2>&1 && systemctl is-active --quiet firewalld; then
        firewall-cmd --permanent --add-port="$port/tcp" >/dev/null
        firewall-cmd --reload >/dev/null
        log_success "已添加 firewalld TCP/$port 规则。"
    else
        log_warning "未自动修改防火墙；请确认 TCP/$port 可访问。"
    fi
}

remove_firewall_port() {
    local port="$1"
    validate_port "$port" || return 0
    [[ "$PLATFORM" != "Darwin" ]] || return 0
    if command -v ufw >/dev/null 2>&1; then
        ufw delete allow "$port/tcp" >/dev/null 2>&1 || true
    fi
    if command -v firewall-cmd >/dev/null 2>&1 && systemctl is-active --quiet firewalld; then
        firewall-cmd --permanent --remove-port="$port/tcp" >/dev/null 2>&1 || true
        firewall-cmd --reload >/dev/null 2>&1 || true
    fi
}

load_dash_config() {
    if [[ "$MANAGEMENT_MODE_SET" -eq 0 ]]; then
        local saved_management
        saved_management=$(config_get "$DASH_CONFIG" MANAGEMENT_MODE)
        [[ -z "$saved_management" ]] || MANAGEMENT_MODE="$saved_management"
    fi
    local value https_value=""
    [[ -f "$DASH_CONFIG" ]] || return 0
    if [[ "$DASH_DOMAIN_SET" -eq 0 && "$DASH_HTTPS_SET" -eq 0 && "$DASH_CERT_SET" -eq 0 && "$DASH_KEY_SET" -eq 0 ]]; then
        DASH_DOMAIN=$(config_get "$DASH_CONFIG" ACME_DOMAIN)
    fi
    if [[ "$DASH_ACME_EMAIL_SET" -eq 0 ]]; then
        DASH_ACME_EMAIL=$(config_get "$DASH_CONFIG" ACME_EMAIL)
    fi
    if [[ -n "$DASH_DOMAIN" && "$(config_get "$DASH_CONFIG" ACME_AGREE_TOS)" == "true" ]]; then
        ACME_AGREE_TOS=1
    fi
    if [[ "$DASH_LISTEN_SET" -eq 0 ]]; then
        value=$(config_get "$DASH_CONFIG" LISTEN_HOST)
        [[ -z "$value" ]] || DASH_LISTEN_HOST="$value"
    fi
    if [[ "$DASH_PORT_SET" -eq 0 ]]; then
        value=$(config_get "$DASH_CONFIG" PORT)
        [[ -n "$value" ]] && DASH_PORT="$value"
    fi
    if [[ "$DASH_CHANNEL_SET" -eq 0 ]]; then
        value=$(config_get "$DASH_CONFIG" VERSION_TYPE)
        [[ "$value" == "stable" || "$value" == "beta" ]] && DASH_CHANNEL="$value"
    fi
    if [[ "$DASH_HTTPS_SET" -eq 0 ]]; then
        https_value=$(config_get "$DASH_CONFIG" ENABLE_HTTPS)
        case "$https_value" in
            true) DASH_ENABLE_HTTPS="true" ;;
            false) DASH_ENABLE_HTTPS="false" ;;
        esac
    fi
    if [[ "$DASH_CERT_SET" -eq 0 ]]; then
        value=$(config_get "$DASH_CONFIG" TLS_CERT)
        [[ -z "$value" ]] && value=$(config_get "$DASH_CONFIG" CERT_PATH)
        [[ -n "$value" ]] && DASH_CERT_PATH="$value"
    fi
    if [[ "$DASH_KEY_SET" -eq 0 ]]; then
        value=$(config_get "$DASH_CONFIG" TLS_KEY)
        [[ -z "$value" ]] && value=$(config_get "$DASH_CONFIG" KEY_PATH)
        [[ -n "$value" ]] && DASH_KEY_PATH="$value"
    fi
    if [[ "$GITHUB_PROXY_SET" -eq 0 ]]; then
        value=$(config_get "$DASH_CONFIG" GITHUB_PROXY)
        [[ -n "$value" ]] && GITHUB_PROXY="$value"
    fi
    if [[ "$DASH_HTTPS_SET" -eq 0 && -z "$https_value" && -n "$DASH_CERT_PATH" && -n "$DASH_KEY_PATH" ]]; then
        DASH_ENABLE_HTTPS="true"
    fi
    return 0
}

configure_dash_interactive() {
    local choice https_default="N"
    choice=$(prompt_value "Dash 版本 [1=正式版, 2=Beta]" "$([[ "$DASH_CHANNEL" == "beta" ]] && printf 2 || printf 1)")
    [[ "$choice" == "2" ]] && DASH_CHANNEL="beta" || DASH_CHANNEL="stable"
    DASH_PORT=$(prompt_value "Dash 监听端口" "$DASH_PORT")

    [[ "$DASH_ENABLE_HTTPS" == "true" ]] && https_default="Y"
    choice=$(prompt_value "Dash 是否直接启用 HTTPS [y/N]" "$https_default")
    if [[ "$choice" =~ ^[Yy] ]]; then
        DASH_ENABLE_HTTPS="true"
        choice=$(prompt_value "证书来源 [1=已有 PEM, 2=Certbot 自动签发/续期]" "$([[ -n "$DASH_DOMAIN" ]] && printf 2 || printf 1)")
        if [[ "$choice" == "2" ]]; then
            DASH_DOMAIN=$(prompt_value "Dash 域名（DNS 指向本机，公网 80 可达）" "$DASH_DOMAIN")
            DASH_ACME_EMAIL=$(prompt_value "ACME 联系邮箱" "$DASH_ACME_EMAIL")
            confirm "同意 Let's Encrypt 服务条款 https://letsencrypt.org/repository/ 吗？" || exit 0
            ACME_AGREE_TOS=1
        else
            DASH_DOMAIN=""
            DASH_CERT_PATH=$(prompt_value "Dash 证书路径" "$DASH_CERT_PATH")
            DASH_KEY_PATH=$(prompt_value "Dash 私钥路径" "$DASH_KEY_PATH")
        fi
    else
        DASH_ENABLE_HTTPS="false"
        DASH_DOMAIN=""
    fi

    printf '\nDash 配置:\n'
    printf '  Channel: %s\n  Port: %s\n  HTTPS: %s\n' "$DASH_CHANNEL" "$DASH_PORT" "$DASH_ENABLE_HTTPS"
    confirm "应用以上 Dash 配置吗？" || exit 0
}

validate_dash_config() {
    [[ -z "$DASH_LISTEN_HOST" ]] || validate_host "$DASH_LISTEN_HOST" || die "无效 Dash 监听地址。"
    validate_port "$DASH_PORT" || die "无效 Dash 端口: $DASH_PORT"
    [[ "$DASH_CHANNEL" == "stable" || "$DASH_CHANNEL" == "beta" ]] || die "无效 Dash channel。"
    validate_github_proxy "$GITHUB_PROXY" || die "无效 GitHub 代理地址: $GITHUB_PROXY"
    if [[ -n "$DASH_REQUESTED_VERSION" ]]; then
        validate_version "$DASH_REQUESTED_VERSION" || die "无效 Dash 版本: $DASH_REQUESTED_VERSION"
    fi
    if [[ "$DASH_ENABLE_HTTPS" == "true" ]]; then
        if [[ -n "$DASH_DOMAIN" ]]; then
            [[ "$PLATFORM" == "Linux" ]] || die "Dash Certbot 需要 Linux systemd。"
            validate_acme_settings "$DASH_DOMAIN" "$DASH_ACME_EMAIL"
            [[ "$ACME_AGREE_TOS" -eq 1 ]] || die "自动签发需 --agree-acme-tos 确认 Let's Encrypt 服务条款。"
            return
        fi
        [[ "$DASH_CERT_PATH" != *$'\n'* && "$DASH_CERT_PATH" != *$'\r'* ]] || die "Dash 证书路径包含非法字符。"
        [[ "$DASH_KEY_PATH" != *$'\n'* && "$DASH_KEY_PATH" != *$'\r'* ]] || die "Dash 私钥路径包含非法字符。"
        [[ -f "$DASH_CERT_PATH" ]] || die "Dash 证书不存在: $DASH_CERT_PATH"
        [[ -f "$DASH_KEY_PATH" ]] || die "Dash 私钥不存在: $DASH_KEY_PATH"
    fi
}

setup_dash_directories() {
    local user_existed=0
    id "$DASH_USER" >/dev/null 2>&1 && user_existed=1
    ensure_system_user "$DASH_USER" "$DASH_INSTALL_DIR"
    mkdir -p "$DASH_INSTALL_DIR/bin" "$DASH_INSTALL_DIR/db" "$DASH_INSTALL_DIR/logs" \
        "$DASH_INSTALL_DIR/backups" "$DASH_INSTALL_DIR/certs"
    chown root:root "$DASH_INSTALL_DIR" "$DASH_INSTALL_DIR/bin"
    chmod 0755 "$DASH_INSTALL_DIR" "$DASH_INSTALL_DIR/bin"
    chown -R "$DASH_USER:$DASH_USER" "$DASH_INSTALL_DIR/db" "$DASH_INSTALL_DIR/logs" \
        "$DASH_INSTALL_DIR/backups"
    chmod 0750 "$DASH_INSTALL_DIR/db" "$DASH_INSTALL_DIR/logs" "$DASH_INSTALL_DIR/backups"
    chown root:"$DASH_USER" "$DASH_INSTALL_DIR/certs"
    chmod 0750 "$DASH_INSTALL_DIR/certs"
    [[ ! -L "$DASH_INSTALL_DIR/.env" ]] || die "拒绝使用符号链接作为 Dash .env。"
    if [[ ! -e "$DASH_INSTALL_DIR/.env" ]]; then
        install -m 0600 -o "$DASH_USER" -g "$DASH_USER" /dev/null "$DASH_INSTALL_DIR/.env"
    else
        chown "$DASH_USER:$DASH_USER" "$DASH_INSTALL_DIR/.env"
        chmod 0600 "$DASH_INSTALL_DIR/.env"
    fi
    if [[ "$user_existed" -eq 0 ]]; then
        install -m 0600 -o root -g root /dev/null "$DASH_USER_MARKER"
    fi
}

install_dash_certificates() {
    if [[ "$DASH_ENABLE_HTTPS" != "true" ]]; then
        return
    fi
    if [[ "$DASH_CERT_PATH" != "$DASH_INSTALL_DIR/certs/server.crt" ]]; then
        install -m 0644 -o root -g "$DASH_USER" "$DASH_CERT_PATH" "$DASH_INSTALL_DIR/certs/server.crt"
    fi
    if [[ "$DASH_KEY_PATH" != "$DASH_INSTALL_DIR/certs/server.key" ]]; then
        install -m 0640 -o root -g "$DASH_USER" "$DASH_KEY_PATH" "$DASH_INSTALL_DIR/certs/server.key"
    fi
    DASH_CERT_PATH="$DASH_INSTALL_DIR/certs/server.crt"
    DASH_KEY_PATH="$DASH_INSTALL_DIR/certs/server.key"
}

write_dash_config() {
    local version="$1"
    local temp="$WORK_DIR/dash-config.env"
    cat >"$temp" <<EOF
# Managed by NowhereDash installer
VERSION=$version
VERSION_TYPE=$DASH_CHANNEL
PORT=$DASH_PORT
LISTEN_HOST=$DASH_LISTEN_HOST
DB_PATH=$DASH_INSTALL_DIR/db/database.db
ENABLE_HTTPS=$DASH_ENABLE_HTTPS
TLS_CERT=$([[ "$DASH_ENABLE_HTTPS" == "true" ]] && printf '%s' "$DASH_CERT_PATH")
TLS_KEY=$([[ "$DASH_ENABLE_HTTPS" == "true" ]] && printf '%s' "$DASH_KEY_PATH")
ACME_DOMAIN=$DASH_DOMAIN
ACME_EMAIL=$DASH_ACME_EMAIL
ACME_AGREE_TOS=$([[ "$ACME_AGREE_TOS" -eq 1 ]] && printf true || printf false)
GITHUB_PROXY=$GITHUB_PROXY
MANAGEMENT_MODE=$MANAGEMENT_MODE
EOF
    if [[ "$MANAGEMENT_MODE" == "local" ]]; then
        load_node_config
        [[ -r "$NODE_API_KEY_FILE" ]] || die "本机 OpenCtrl 的 API Key 不存在，请先安装本地节点。"
        printf 'DB_DRIVER=sqlite\nLOCAL_OPENCTRL_URL=http://127.0.0.1:%s\nLOCAL_OPENCTRL_API_PATH=/%s/v2\nLOCAL_OPENCTRL_API_KEY=%s\n' \
            "$NODE_PORT" "$NODE_PREFIX" "$(cat "$NODE_API_KEY_FILE")" >>"$temp"
        if [[ -z "$LOCAL_PUBLIC_HOST" ]]; then
            LOCAL_PUBLIC_HOST=$(config_get "$DASH_CONFIG" LOCAL_PUBLIC_HOST)
            [[ -n "$LOCAL_PUBLIC_HOST" ]] || LOCAL_PUBLIC_HOST=$(detect_public_host)
        fi
        validate_host "$LOCAL_PUBLIC_HOST" || die "无效本机实例公网地址。"
        printf 'LOCAL_PUBLIC_HOST=%s\n' "$LOCAL_PUBLIC_HOST" >>"$temp"
    fi
    install -m 0640 -o root -g "$DASH_USER" "$temp" "$DASH_CONFIG"
}

write_dash_service() {
    cat >"$DASH_UNIT" <<EOF
[Unit]
Description=NowhereDash
Documentation=https://github.com/$DASH_REPO
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
User=$DASH_USER
Group=$DASH_USER
WorkingDirectory=$DASH_INSTALL_DIR
Environment=HOME=$DASH_INSTALL_DIR
EnvironmentFile=$DASH_CONFIG
ExecStart="$DASH_BINARY"
Restart=always
RestartSec=3
TimeoutStopSec=30
LimitNOFILE=65536
NoNewPrivileges=true
PrivateTmp=true
ProtectSystem=strict
ProtectHome=true
UMask=0027
ReadWritePaths=$DASH_INSTALL_DIR/.env $DASH_INSTALL_DIR/db $DASH_INSTALL_DIR/logs $DASH_INSTALL_DIR/backups
CapabilityBoundingSet=CAP_NET_BIND_SERVICE
AmbientCapabilities=CAP_NET_BIND_SERVICE

[Install]
WantedBy=multi-user.target
EOF
    chmod 0644 "$DASH_UNIT"
}

ctl_install_environment() {
    # Preserve deployment ownership when ctl is run without the original env.
    # Values are shell-quoted data, not interpreted configuration fragments.
    printf 'export NOWHEREDASH_INSTALL_DIR=%q\n' "$DASH_INSTALL_DIR"
    printf 'export NOWHEREDASH_SERVICE=%q\n' "$DASH_SERVICE"
    printf 'export NOWHEREDASH_CTL=%q\n' "$DASH_CTL"
    printf 'export NOWHERE_NODE_INSTALL_DIR=%q\n' "$NODE_INSTALL_DIR"
    printf 'export OPENCTRL_CONFIG_DIR=%q\n' "$NODE_CONFIG_DIR"
    printf 'export NOWHERE_NODE_SERVICE=%q\n' "$NODE_SERVICE"
    printf 'export NOWHERE_NODE_CTL=%q\n' "$NODE_CTL"
    printf 'export NOWHERE_BIN_LINK_DIR=%q\n' "$BIN_LINK_DIR"
    printf 'export NOWHERE_CERT_DIR=%q\n' "$NOWHERE_CERT_DIR"
    printf 'export NOWHERE_AGENT_CONFIG_DIR=%q\n' "$AGENT_CONFIG_DIR"
    printf 'export NOWHERE_AGENT_INSTALL_DIR=%q\n' "$AGENT_INSTALL_DIR"
    printf 'export NOWHERE_AGENT_STATE_DIR=%q\n' "$AGENT_STATE_DIR"
    printf 'export NOWHERE_AGENT_SERVICE=%q\n' "$AGENT_SERVICE"
}

write_dash_ctl() {
    local proxy_quoted
    printf -v proxy_quoted '%q' "$GITHUB_PROXY"
    cat >"$DASH_CTL" <<EOF
#!/usr/bin/env bash
set -euo pipefail
SERVICE="$DASH_SERVICE"
BINARY="$DASH_BINARY"
INSTALL_DIR="$DASH_INSTALL_DIR"
CONFIG="$DASH_CONFIG"
INSTALLER_URL="$INSTALLER_URL"
GITHUB_PROXY=$proxy_quoted
$(ctl_install_environment)

need_root() {
    [[ "\$(id -u)" -eq 0 ]] || { echo "请使用 sudo 运行。" >&2; exit 1; }
}

github_url() {
    local url="\$1"
    if [[ -z "\$GITHUB_PROXY" ]]; then
        printf '%s' "\$url"
    else
        printf '%s/%s' "\${GITHUB_PROXY%/}" "\$url"
    fi
}

run_installer() {
    need_root
    local temp
    temp=\$(mktemp /tmp/nowheredash-installer.XXXXXX)
    trap "rm -f -- '\$temp'" EXIT
    curl -fsSL -o "\$temp" "\$(github_url "\$INSTALLER_URL")"
    NOWHEREDASH_GITHUB_PROXY="\$GITHUB_PROXY" bash "\$temp" "\$@"
}

case "\${1:-}" in
    start|stop|restart)
        need_root
        systemctl "\$1" "\$SERVICE"
        ;;
    status)
        systemctl status "\$SERVICE" --no-pager
        ;;
    logs)
        journalctl -u "\$SERVICE" -f -n 100
        ;;
    reset-password)
        need_root
        systemctl stop "\$SERVICE"
        trap 'systemctl start "\$SERVICE"' EXIT
        if command -v runuser >/dev/null 2>&1; then
            (cd "\$INSTALL_DIR" && runuser -u "$DASH_USER" -- "\$BINARY" --resetpwd)
        else
            (cd "\$INSTALL_DIR" && su -s /bin/sh "$DASH_USER" -c "\"\$BINARY\" --resetpwd")
        fi
        systemctl start "\$SERVICE"
        trap - EXIT
        ;;
    config)
        need_root
        cat "\$CONFIG"
        ;;
    update)
        shift
        run_installer update dash --non-interactive "\$@"
        ;;
    switch-version)
        shift
        run_installer switch dash "\$@"
        ;;
    uninstall)
        shift
        run_installer uninstall dash "\$@"
        ;;
    *)
        echo "用法: nowheredash-ctl {start|stop|restart|status|logs|reset-password|config|update|switch-version|uninstall}"
        exit 1
        ;;
esac
EOF
    chmod 0755 "$DASH_CTL"
}

probe_dash() {
    local scheme="http"
    local i
    [[ "$DASH_ENABLE_HTTPS" == "true" ]] && scheme="https"
    for ((i = 0; i < 20; i++)); do
        if [[ -n "$DASH_DOMAIN" ]]; then
            if curl --noproxy '*' -fsS --max-time 3 --resolve "$DASH_DOMAIN:$DASH_PORT:127.0.0.1" "https://$DASH_DOMAIN:$DASH_PORT/" >/dev/null 2>&1; then return 0; fi
        elif curl --noproxy '*' -kfsS --max-time 3 "$scheme://127.0.0.1:$DASH_PORT/" >/dev/null 2>&1; then
            return 0
        fi
        sleep 1
    done
    return 1
}

show_dash_result() {
    local scheme="http"
    local host
    [[ "$DASH_ENABLE_HTTPS" == "true" ]] && scheme="https"
    host="${DASH_DOMAIN:-$(detect_public_host)}"
    host=$(format_url_host "$host")
    cat <<EOF

==========================================
NowhereDash 安装完成
访问地址: $scheme://$host:$DASH_PORT
初始化: 首次访问后按页面向导创建数据库和管理员
管理命令: nowheredash-ctl status|logs|update
数据目录: $DASH_INSTALL_DIR
==========================================
EOF
}

prepare_dash_config() {
    load_dash_config
    if [[ "$ACTION" == "install" && "$ASSUME_YES" -eq 0 ]]; then
        configure_dash_interactive
    fi
    validate_dash_config
}

install_dash() {
    local config_prepared="${1:-0}"
    local staged="$WORK_DIR/nowheredash"
    local resolved
    local had_old=0

    if [[ "$config_prepared" -eq 0 ]]; then
        prepare_dash_config
    fi
    validate_dash_config

    if [[ -n "${NOWHEREDASH_BINARY_SOURCE:-}" ]]; then
        [[ -f "$NOWHEREDASH_BINARY_SOURCE" ]] || die "Dash 本地构建文件不存在。"
        cp "$NOWHEREDASH_BINARY_SOURCE" "$staged"
        resolved="local-test"
    else
        download_release_binary dash "$DASH_REPO" "$DASH_REQUESTED_VERSION" "$DASH_CHANNEL" \
            "^nowheredash_.*linux_$DASH_ARCH\\.tar\\.gz$" nowheredash "$staged"
        resolved="$RELEASE_VERSION"
    fi

    setup_dash_directories
    prepare_dash_acme
    install_dash_certificates
    write_dash_config "$resolved"
    write_dash_service
    write_dash_ctl

    [[ -f "$DASH_BINARY" ]] && had_old=1
    if systemctl is-active --quiet "$DASH_SERVICE"; then
        systemctl stop "$DASH_SERVICE"
    fi
    install_binary_atomic "$staged" "$DASH_BINARY" root root
    mkdir -p "$BIN_LINK_DIR"
    ln -sfn "$DASH_BINARY" "$BIN_LINK_DIR/nowheredash"

    systemctl daemon-reload
    systemctl enable "$DASH_SERVICE" >/dev/null
    if ! systemctl restart "$DASH_SERVICE" || ! wait_service_active "$DASH_SERVICE" || ! probe_dash; then
        journalctl -u "$DASH_SERVICE" -n 80 --no-pager >&2 || true
        if [[ "$had_old" -eq 1 ]]; then
            rollback_binary "$DASH_BINARY"
            systemctl restart "$DASH_SERVICE" || true
        fi
        die "NowhereDash 启动检查失败。"
    fi

    open_firewall_port "$DASH_PORT"
    configure_dash_renewal
    log_success "NowhereDash $resolved 已启动。"
    show_dash_result
}

load_node_config() {
    local value
    [[ -f "$NODE_INSTALL_CONFIG" ]] || return 0
    if [[ "$NODE_LISTEN_SET" -eq 0 ]]; then
        value=$(config_get "$NODE_INSTALL_CONFIG" LISTEN_HOST)
        [[ -n "$value" ]] && NODE_LISTEN_HOST="$value"
    fi
    if [[ "$NODE_PUBLIC_SET" -eq 0 ]]; then
        value=$(config_get "$NODE_INSTALL_CONFIG" PUBLIC_HOST)
        [[ -n "$value" ]] && NODE_PUBLIC_HOST="$value"
    fi
    if [[ "$NODE_PORT_SET" -eq 0 ]]; then
        value=$(config_get "$NODE_INSTALL_CONFIG" PORT)
        [[ -n "$value" ]] && NODE_PORT="$value"
    fi
    if [[ "$NODE_PREFIX_SET" -eq 0 ]]; then
        value=$(config_get "$NODE_INSTALL_CONFIG" PREFIX)
        [[ -n "$value" ]] && NODE_PREFIX="$value"
    fi
    if [[ "$NODE_TLS_SET" -eq 0 ]]; then
        value=$(config_get "$NODE_INSTALL_CONFIG" TLS)
        [[ -n "$value" ]] && NODE_TLS="$value"
    fi
    if [[ "$NODE_CERT_SET" -eq 0 ]]; then
        value=$(config_get "$NODE_INSTALL_CONFIG" CERT_PATH)
        [[ -n "$value" ]] && NODE_CERT_PATH="$value"
    fi
    if [[ "$NODE_KEY_SET" -eq 0 ]]; then
        value=$(config_get "$NODE_INSTALL_CONFIG" KEY_PATH)
        [[ -n "$value" ]] && NODE_KEY_PATH="$value"
    fi
    if [[ "$GITHUB_PROXY_SET" -eq 0 ]]; then
        value=$(config_get "$NODE_INSTALL_CONFIG" GITHUB_PROXY)
        [[ -n "$value" ]] && GITHUB_PROXY="$value"
    fi
    return 0
}

configure_node_interactive() {
    local detected
    if [[ "$MANAGEMENT_MODE" == "local" ]]; then
        log_info "本机模式自动接入 OpenCtrl，管理接口仅监听回环地址。"
        NODE_PORT=$(prompt_value "本机控制服务端口" "$NODE_PORT")
        confirm "安装本机 OpenCtrl 与 Nowhere 吗？" || exit 0
        return
    fi
    detected=$(detect_public_host)
    [[ -n "$NODE_PUBLIC_HOST" ]] || NODE_PUBLIC_HOST="$detected"
    NODE_PUBLIC_HOST=$(prompt_value "Dash 连接此节点时使用的域名或 IP" "$NODE_PUBLIC_HOST")
    NODE_LISTEN_HOST=$(prompt_value "OpenCtrl 监听地址" "$NODE_LISTEN_HOST")
    NODE_PORT=$(prompt_value "OpenCtrl 监听端口" "$NODE_PORT")
    NODE_PREFIX=$(prompt_value "OpenCtrl API 前缀" "$NODE_PREFIX")
    NODE_TLS=$(prompt_value "OpenCtrl TLS [0=HTTP, 1=自签, 2=已有 PEM]" "$NODE_TLS")
    if [[ "$NODE_TLS" == "2" ]]; then
        NODE_CERT_PATH=$(prompt_value "OpenCtrl 证书路径" "$NODE_CERT_PATH")
        NODE_KEY_PATH=$(prompt_value "OpenCtrl 私钥路径" "$NODE_KEY_PATH")
    fi

    printf '\nNowhere 节点配置:\n'
    printf '  Public host: %s\n  Listen: %s:%s\n  API prefix: /%s/v2\n  TLS: %s\n' \
        "$NODE_PUBLIC_HOST" "$NODE_LISTEN_HOST" "$NODE_PORT" "$NODE_PREFIX" "$NODE_TLS"
    confirm "安装 OpenCtrl 与 Nowhere 吗？" || exit 0
}

validate_node_config() {
    validate_host "$NODE_LISTEN_HOST" || die "无效 OpenCtrl 监听地址: $NODE_LISTEN_HOST"
    if [[ -z "$NODE_PUBLIC_HOST" ]]; then
        NODE_PUBLIC_HOST=$(detect_public_host)
    fi
    validate_host "$NODE_PUBLIC_HOST" || die "无效 OpenCtrl 公网地址: $NODE_PUBLIC_HOST"
    validate_port "$NODE_PORT" || die "无效 OpenCtrl 端口: $NODE_PORT"
    if [[ "$PLATFORM" == "Darwin" && 10#$NODE_PORT -lt 1024 ]]; then
        die "macOS launchd 服务使用非特权用户运行，OpenCtrl 端口必须不小于 1024。"
    fi
    validate_prefix "$NODE_PREFIX" || die "无效 OpenCtrl API 前缀: $NODE_PREFIX"
    validate_github_proxy "$GITHUB_PROXY" || die "无效 GitHub 代理地址: $GITHUB_PROXY"
    [[ "$NODE_TLS" =~ ^[012]$ ]] || die "OpenCtrl TLS 必须是 0、1 或 2。"
    if [[ -n "$REGISTER_URL" ]]; then
        validate_http_url "$REGISTER_URL" || die "无效 NowhereDash 注册地址: $REGISTER_URL"
        [[ "$REGISTER_URL" != *$'\n'* && "$REGISTER_URL" != *$'\r'* ]] ||
            die "NowhereDash 注册地址包含非法字符。"
        [[ "$REGISTER_TOKEN" =~ ^[A-Za-z0-9_-]{32,256}$ ]] ||
            die "无效 NowhereDash 注册令牌。"
    fi
    if [[ -n "$OPENCTRL_REQUESTED_VERSION" ]]; then
        validate_version "$OPENCTRL_REQUESTED_VERSION" || die "无效 OpenCtrl 版本。"
    fi
    if [[ -n "$NOWHERE_REQUESTED_VERSION" ]]; then
        validate_version "$NOWHERE_REQUESTED_VERSION" || die "无效 Nowhere 版本。"
    fi
    if [[ "$NODE_TLS" == "2" ]]; then
        [[ "$NODE_CERT_PATH" != *$'\n'* && "$NODE_CERT_PATH" != *$'\r'* ]] || die "OpenCtrl 证书路径包含非法字符。"
        [[ "$NODE_KEY_PATH" != *$'\n'* && "$NODE_KEY_PATH" != *$'\r'* ]] || die "OpenCtrl 私钥路径包含非法字符。"
        [[ -f "$NODE_CERT_PATH" ]] || die "OpenCtrl 证书不存在: $NODE_CERT_PATH"
        [[ -f "$NODE_KEY_PATH" ]] || die "OpenCtrl 私钥不存在: $NODE_KEY_PATH"
    fi
}

setup_node_directories() {
    local user_existed=0
    if [[ "$PLATFORM" == "Linux" ]]; then
        id "$NODE_USER" >/dev/null 2>&1 && user_existed=1
        ensure_system_user "$NODE_USER" "$NODE_INSTALL_DIR"
    else
        user_existed=1
    fi
    mkdir -p "$NODE_BIN_DIR" "$NODE_STATE_DIR" "$NODE_CONFIG_DIR" "$NODE_CERT_DIR" \
        "$NOWHERE_CERT_DIR" "$NODE_INSTALL_DIR/logs"
    chown root:"$ADMIN_GROUP" "$NODE_INSTALL_DIR" "$NODE_BIN_DIR"
    chmod 0755 "$NODE_INSTALL_DIR" "$NODE_BIN_DIR"
    chown -R "$NODE_USER:$NODE_USER" "$NODE_STATE_DIR" "$NODE_INSTALL_DIR/logs"
    chmod 0700 "$NODE_STATE_DIR" "$NODE_INSTALL_DIR/logs"
    chown root:"$NODE_USER" "$NODE_CONFIG_DIR" "$NODE_CERT_DIR" "$NOWHERE_CERT_DIR"
    chmod 0750 "$NODE_CONFIG_DIR" "$NODE_CERT_DIR" "$NOWHERE_CERT_DIR"
    if [[ "$user_existed" -eq 0 ]]; then
        install -m 0600 -o root -g root /dev/null "$NODE_USER_MARKER"
    fi
}

install_node_certificates() {
    if [[ "$NODE_TLS" != "2" ]]; then
        return
    fi
    if [[ "$NODE_CERT_PATH" != "$NODE_CERT_DIR/fullchain.pem" ]]; then
        install -m 0644 -o root -g "$NODE_USER" "$NODE_CERT_PATH" "$NODE_CERT_DIR/fullchain.pem"
    fi
    if [[ "$NODE_KEY_PATH" != "$NODE_CERT_DIR/privkey.pem" ]]; then
        install -m 0640 -o root -g "$NODE_USER" "$NODE_KEY_PATH" "$NODE_CERT_DIR/privkey.pem"
    fi
    NODE_CERT_PATH="$NODE_CERT_DIR/fullchain.pem"
    NODE_KEY_PATH="$NODE_CERT_DIR/privkey.pem"
}

write_node_config() {
    local openctrl_version="$1"
    local nowhere_version="$2"
    local listen_host master_url runtime_param cert_param=""
    local env_temp="$WORK_DIR/openctrl.env"
    local install_temp="$WORK_DIR/openctrl-install.conf"

    listen_host=$(format_url_host "$NODE_LISTEN_HOST")
    runtime_param=$(urlencode "$NOWHERE_BINARY")
    master_url="master://$listen_host:$NODE_PORT/$NODE_PREFIX?tls=$NODE_TLS&bin=$runtime_param"
    if [[ "$NODE_TLS" == "2" ]]; then
        cert_param="&crt=$(urlencode "$NODE_CERT_PATH")&key=$(urlencode "$NODE_KEY_PATH")"
        master_url+="$cert_param"
    fi

    printf 'OPENCTRL_URL=%s\n' "$master_url" >"$env_temp"
    install -m 0640 -o root -g "$NODE_USER" "$env_temp" "$NODE_ENV_FILE"

    cat >"$install_temp" <<EOF
# Managed by NowhereDash installer
LISTEN_HOST=$NODE_LISTEN_HOST
PUBLIC_HOST=$NODE_PUBLIC_HOST
PORT=$NODE_PORT
PREFIX=$NODE_PREFIX
TLS=$NODE_TLS
CERT_PATH=$([[ "$NODE_TLS" == "2" ]] && printf '%s' "$NODE_CERT_PATH")
KEY_PATH=$([[ "$NODE_TLS" == "2" ]] && printf '%s' "$NODE_KEY_PATH")
OPENCTRL_VERSION=$openctrl_version
NOWHERE_VERSION=$nowhere_version
GITHUB_PROXY=$GITHUB_PROXY
EOF
    install -m 0600 -o root -g "$ADMIN_GROUP" "$install_temp" "$NODE_INSTALL_CONFIG"
}

write_node_service() {
    if [[ "$PLATFORM" == "Darwin" ]]; then
        local master_url master_url_xml binary_xml work_dir_xml stdout_xml stderr_xml
        master_url=$(config_get "$NODE_ENV_FILE" OPENCTRL_URL)
        master_url_xml=$(xml_escape "$master_url")
        binary_xml=$(xml_escape "$OPENCTRL_BINARY")
        work_dir_xml=$(xml_escape "$NODE_INSTALL_DIR")
        stdout_xml=$(xml_escape "$NODE_STDOUT_LOG")
        stderr_xml=$(xml_escape "$NODE_STDERR_LOG")
        cat >"$NODE_UNIT" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
    <key>Label</key>
    <string>$NODE_SERVICE</string>
    <key>ProgramArguments</key>
    <array>
        <string>$binary_xml</string>
        <string>$master_url_xml</string>
    </array>
    <key>WorkingDirectory</key>
    <string>$work_dir_xml</string>
    <key>UserName</key>
    <string>$NODE_USER</string>
    <key>GroupName</key>
    <string>$NODE_USER</string>
    <key>RunAtLoad</key>
    <true/>
    <key>KeepAlive</key>
    <true/>
    <key>ProcessType</key>
    <string>Background</string>
    <key>StandardOutPath</key>
    <string>$stdout_xml</string>
    <key>StandardErrorPath</key>
    <string>$stderr_xml</string>
    <key>Umask</key>
    <integer>63</integer>
</dict>
</plist>
EOF
        chown root:wheel "$NODE_UNIT"
        chmod 0644 "$NODE_UNIT"
        plutil -lint "$NODE_UNIT" >/dev/null
        return
    fi

    cat >"$NODE_UNIT" <<EOF
[Unit]
Description=OpenCtrl master for Nowhere
Documentation=https://github.com/$OPENCTRL_REPO https://github.com/$NOWHERE_REPO
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
User=$NODE_USER
Group=$NODE_USER
WorkingDirectory=$NODE_INSTALL_DIR
Environment=HOME=$NODE_INSTALL_DIR
EnvironmentFile=$NODE_ENV_FILE
ExecStart="$OPENCTRL_BINARY" "\${OPENCTRL_URL}"
Restart=on-failure
RestartSec=3
TimeoutStopSec=15
LimitNOFILE=1048576
UMask=0077
NoNewPrivileges=true
PrivateTmp=true
PrivateDevices=true
ProtectSystem=strict
ProtectHome=read-only
ProtectKernelTunables=true
ProtectKernelModules=true
ProtectControlGroups=true
RestrictRealtime=true
LockPersonality=true
ReadWritePaths=$NODE_STATE_DIR
CapabilityBoundingSet=CAP_NET_BIND_SERVICE
AmbientCapabilities=CAP_NET_BIND_SERVICE

[Install]
WantedBy=multi-user.target
EOF
    chmod 0644 "$NODE_UNIT"
}

write_node_ctl_launchd() {
    local proxy_quoted
    printf -v proxy_quoted '%q' "$GITHUB_PROXY"
    cat >"$NODE_CTL" <<EOF
#!/usr/bin/env bash
set -euo pipefail
LABEL="$NODE_SERVICE"
PLIST="$NODE_UNIT"
NOWHERE="$NOWHERE_BINARY"
ENDPOINT_FILE="$NODE_ENDPOINT_FILE"
STDOUT_LOG="$NODE_STDOUT_LOG"
STDERR_LOG="$NODE_STDERR_LOG"
INSTALLER_URL="$INSTALLER_URL"
GITHUB_PROXY=$proxy_quoted
$(ctl_install_environment)

need_root() {
    [[ "\$(id -u)" -eq 0 ]] || { echo "请使用 sudo 运行。" >&2; exit 1; }
}

github_url() {
    local url="\$1"
    if [[ -z "\$GITHUB_PROXY" ]]; then
        printf '%s' "\$url"
    else
        printf '%s/%s' "\${GITHUB_PROXY%/}" "\$url"
    fi
}

run_installer() {
    need_root
    local temp
    temp=\$(mktemp /tmp/nowheredash-installer.XXXXXX)
    trap "rm -f -- '\$temp'" EXIT
    curl -fsSL -o "\$temp" "\$(github_url "\$INSTALLER_URL")"
    NOWHEREDASH_GITHUB_PROXY="\$GITHUB_PROXY" bash "\$temp" "\$@"
}

show_info() {
    need_root
    local api_url api_key uri
    [[ -r "\$ENDPOINT_FILE" ]] || {
        echo "连接信息不存在，请重新运行节点安装或更新。" >&2
        exit 1
    }
    api_url=\$(sed -n 's/^OPENCTRL_API_URL=//p' "\$ENDPOINT_FILE" | head -n 1)
    api_key=\$(sed -n 's/^OPENCTRL_API_KEY=//p' "\$ENDPOINT_FILE" | head -n 1)
    uri=\$(sed -n 's/^NOWHEREDASH_IMPORT_URI=//p' "\$ENDPOINT_FILE" | head -n 1)
    printf 'API URL: %s\nAPI KEY: %s\nURI: %s\n' "\$api_url" "\$api_key" "\$uri"
}

case "\${1:-}" in
    start)
        need_root
        launchctl print "system/\$LABEL" >/dev/null 2>&1 || launchctl bootstrap system "\$PLIST"
        launchctl enable "system/\$LABEL"
        launchctl kickstart -k "system/\$LABEL"
        ;;
    stop)
        need_root
        launchctl bootout system "\$PLIST"
        ;;
    restart)
        need_root
        launchctl kickstart -k "system/\$LABEL"
        ;;
    status)
        launchctl print "system/\$LABEL"
        ;;
    logs)
        need_root
        touch "\$STDOUT_LOG" "\$STDERR_LOG"
        tail -n 100 -F "\$STDOUT_LOG" "\$STDERR_LOG"
        ;;
    tui)
        need_root
        sudo -u "$NODE_USER" "\$NOWHERE" tui
        ;;
    info)
        show_info
        ;;
    update)
        shift
        run_installer update nowhere --non-interactive "\$@"
        ;;
    uninstall)
        shift
        run_installer uninstall nowhere "\$@"
        ;;
    *)
        echo "用法: nowhere-ctl {start|stop|restart|status|logs|tui|info|update|uninstall}"
        exit 1
        ;;
esac
EOF
    chmod 0755 "$NODE_CTL"
}

write_node_ctl() {
    if [[ "$PLATFORM" == "Darwin" ]]; then
        write_node_ctl_launchd
        return
    fi

    local proxy_quoted
    printf -v proxy_quoted '%q' "$GITHUB_PROXY"
    cat >"$NODE_CTL" <<EOF
#!/usr/bin/env bash
set -euo pipefail
SERVICE="$NODE_SERVICE"
NOWHERE="$NOWHERE_BINARY"
ENDPOINT_FILE="$NODE_ENDPOINT_FILE"
INSTALLER_URL="$INSTALLER_URL"
GITHUB_PROXY=$proxy_quoted
$(ctl_install_environment)

need_root() {
    [[ "\$(id -u)" -eq 0 ]] || { echo "请使用 sudo 运行。" >&2; exit 1; }
}

github_url() {
    local url="\$1"
    if [[ -z "\$GITHUB_PROXY" ]]; then
        printf '%s' "\$url"
    else
        printf '%s/%s' "\${GITHUB_PROXY%/}" "\$url"
    fi
}

run_installer() {
    need_root
    local temp
    temp=\$(mktemp /tmp/nowhere-installer.XXXXXX)
    trap "rm -f -- '\$temp'" EXIT
    curl -fsSL -o "\$temp" "\$(github_url "\$INSTALLER_URL")"
    NOWHEREDASH_GITHUB_PROXY="\$GITHUB_PROXY" bash "\$temp" "\$@"
}

show_info() {
    need_root
    local api_url api_key uri
    [[ -r "\$ENDPOINT_FILE" ]] || {
        echo "连接信息不存在，请重新运行节点安装或更新。" >&2
        exit 1
    }
    api_url=\$(sed -n 's/^OPENCTRL_API_URL=//p' "\$ENDPOINT_FILE" | head -n 1)
    api_key=\$(sed -n 's/^OPENCTRL_API_KEY=//p' "\$ENDPOINT_FILE" | head -n 1)
    uri=\$(sed -n 's/^NOWHEREDASH_IMPORT_URI=//p' "\$ENDPOINT_FILE" | head -n 1)
    [[ -n "\$api_url" && -n "\$api_key" && -n "\$uri" ]] || {
        echo "连接信息不存在，请重新运行节点安装或更新。" >&2
        exit 1
    }
    printf 'API URL: %s\nAPI KEY: %s\nURI: %s\n' "\$api_url" "\$api_key" "\$uri"
    if command -v qrencode >/dev/null 2>&1; then
        qrencode -t ANSIUTF8 "\$uri" || true
    fi
}

case "\${1:-}" in
    start|stop|restart)
        need_root
        systemctl "\$1" "\$SERVICE"
        ;;
    status)
        systemctl status "\$SERVICE" --no-pager
        ;;
    logs)
        journalctl -u "\$SERVICE" -f -n 100
        ;;
    tui)
        need_root
        if command -v runuser >/dev/null 2>&1; then
            runuser -u "$NODE_USER" -- "\$NOWHERE" tui
        else
            su -s /bin/sh "$NODE_USER" -c "\"\$NOWHERE\" tui"
        fi
        ;;
    info)
        show_info
        ;;
    update)
        shift
        run_installer update nowhere --non-interactive "\$@"
        ;;
    uninstall)
        shift
        run_installer uninstall nowhere "\$@"
        ;;
    *)
        echo "用法: nowhere-ctl {start|stop|restart|status|logs|tui|info|update|uninstall}"
        exit 1
        ;;
esac
EOF
    chmod 0755 "$NODE_CTL"
}

node_service_pid() {
    local pid
    if [[ "$PLATFORM" == "Darwin" ]]; then
        pid=$(launchctl print "system/$NODE_SERVICE" 2>/dev/null |
            sed -nE 's/^[[:space:]]*pid = ([0-9]+).*$/\1/p' | head -n 1)
    else
        pid=$(systemctl show "$NODE_SERVICE" --property MainPID --value 2>/dev/null || true)
    fi
    [[ "$pid" =~ ^[1-9][0-9]*$ ]] || return 1
    printf '%s' "$pid"
}

show_node_diagnostics() {
    local pid
    if [[ "$PLATFORM" == "Darwin" ]]; then
        tail -n 100 "$NODE_STDOUT_LOG" "$NODE_STDERR_LOG" 2>/dev/null | sed -E \
            -e 's/(API key (created|loaded): )[[:xdigit:]]{32}/\1<redacted>/g' \
            -e 's#(portal://)[^/@[:space:]]+@#\1<redacted>@#g' || true
        return
    fi
    if pid=$(node_service_pid); then
        journalctl -u "$NODE_SERVICE" "_PID=$pid" -n 100 --no-pager 2>/dev/null
    else
        journalctl -u "$NODE_SERVICE" --since '-2 minutes' -n 100 --no-pager 2>/dev/null
    fi | sed -E \
        -e 's/(API key (created|loaded): )[[:xdigit:]]{32}/\1<redacted>/g' \
        -e 's#(portal://)[^/@[:space:]]+@#\1<redacted>@#g'
}

extract_node_api_key() {
    local key="" state_file="$NODE_STATE_DIR/openctrl.gob"
    local i
    for ((i = 0; i < 20; i++)); do
        # Instance keys or pins can also look like an API key in gob. Validate
        # candidates against the local API instead of trusting serialization order.
        while IFS= read -r key; do
            [[ "$key" =~ ^[0-9a-f]{32}$ ]] || continue
            if node_api_request GET /info "$key" /dev/null 2>/dev/null; then
                printf '%s' "$key"
                return 0
            fi
        done < <({
            if [[ -r "$NODE_API_KEY_FILE" ]]; then
                cat "$NODE_API_KEY_FILE"
                printf '\n'
            fi
            if [[ -s "$state_file" ]]; then
                grep -a -o '[0-9a-f]\{32\}' "$state_file" || true
            fi
        } | awk 'NF && !seen[$0]++')
        sleep 1
    done
    return 1
}

node_scheme() {
    [[ "$NODE_TLS" == "0" ]] && printf http || printf https
}

node_probe_host() {
    local host="${NODE_LISTEN_HOST#[}"
    host="${host%]}"
    case "$host" in
        ""|0.0.0.0) printf '127.0.0.1' ;;
        ::) printf '[::1]' ;;
        *) format_url_host "$host" ;;
    esac
}

probe_node() {
    local key="$1"
    local scheme host url i
    scheme=$(node_scheme)
    host=$(node_probe_host)
    url="$scheme://$host:$NODE_PORT/$NODE_PREFIX/v2/info"
    for ((i = 0; i < 20; i++)); do
        if curl --noproxy '*' -kfsS --max-time 3 \
            -H "X-API-Key: $key" "$url" >/dev/null 2>&1; then
            return 0
        fi
        sleep 1
    done
    return 1
}

write_node_endpoint() {
    local key="$1"
    local scheme public_host base api_url import_uri temp key_temp
    scheme=$(node_scheme)
    public_host=$(format_url_host "$NODE_PUBLIC_HOST")
    base="$scheme://$public_host:$NODE_PORT"
    api_url="$base/$NODE_PREFIX/v2"
    import_uri=$(build_import_uri "$api_url" "$key")
    temp="$WORK_DIR/openctrl-endpoint.env"
    cat >"$temp" <<EOF
OPENCTRL_URL=$base
OPENCTRL_API_PATH=/$NODE_PREFIX/v2
OPENCTRL_API_URL=$api_url
OPENCTRL_API_KEY=$key
NOWHEREDASH_IMPORT_URI=$import_uri
EOF
    install -m 0600 -o root -g "$ADMIN_GROUP" "$temp" "$NODE_ENDPOINT_FILE"
    key_temp="$WORK_DIR/openctrl-api-key"
    printf '%s\n' "$key" >"$key_temp"
    install -m 0600 -o root -g "$ADMIN_GROUP" "$key_temp" "$NODE_API_KEY_FILE"
}

validate_acme_settings() {
    local domain="$1" email="$2" label
    [[ ${#domain} -le 253 && "$domain" == *.* && "$domain" != *..* ]] || die "请填写有效的小写证书域名。"
    local labels
    IFS='.' read -r -a labels <<<"$domain"
    for label in "${labels[@]}"; do
        [[ ${#label} -le 63 && "$label" =~ ^[a-z0-9]([a-z0-9-]*[a-z0-9])?$ ]] || die "请填写有效的小写证书域名。"
    done
    [[ "$domain" != *. && "$email" =~ ^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$ ]] || die "请填写有效 ACME 联系邮箱。"
}

ensure_certbot_dependency() {
    [[ "$PLATFORM" == "Linux" ]] || die "Certbot 安装目前仅支持 Linux。"
    if ! command -v certbot >/dev/null 2>&1; then
        log_info "安装 Certbot（由节点安装脚本管理依赖）。"
        if command -v apt-get >/dev/null 2>&1; then
            apt-get update
            DEBIAN_FRONTEND=noninteractive apt-get install -y certbot
        elif command -v dnf >/dev/null 2>&1; then
            dnf install -y certbot
        elif command -v yum >/dev/null 2>&1; then
            yum install -y certbot
        else
            die "当前发行版不支持自动安装 Certbot；未开始修改节点服务。"
        fi
    fi
    command -v certbot >/dev/null 2>&1 || die "Certbot 安装失败。"
    if ! command -v openssl >/dev/null 2>&1; then
        if command -v apt-get >/dev/null 2>&1; then
            DEBIAN_FRONTEND=noninteractive apt-get install -y openssl
        elif command -v dnf >/dev/null 2>&1; then dnf install -y openssl
        elif command -v yum >/dev/null 2>&1; then yum install -y openssl
        fi
        command -v openssl >/dev/null 2>&1 || die "缺少证书校验工具 openssl。"
    fi
}

install_certbot_dependency() {
    [[ "$CERTIFICATE_PROVIDER" == "certbot" ]] || return 0
    ensure_certbot_dependency
}

write_dash_certificate_hook() {
    # Every Certbot renewal source (including a distro timer) runs this hook.
    # Persist no private key or ACME credentials in generated commands or units.
    printf '#!/usr/bin/env bash\nset -euo pipefail\numask 077\n'
    printf 'expected=%q\ncertdir=%q\nruntime_group=%q\nservice=%q\ndomain=%q\nconfig=%q\n' \
        "$DASH_ACME_LINEAGE" "$DASH_INSTALL_DIR/certs" "$DASH_USER" "$DASH_SERVICE" "$DASH_DOMAIN" "$DASH_CONFIG"
    cat <<'EOF'
[[ "${RENEWED_LINEAGE:-}" == "$expected" ]] || exit 0
[[ -f "$config" ]] && grep -Fxq 'ENABLE_HTTPS=true' "$config" && grep -Fxq "ACME_DOMAIN=$domain" "$config" || exit 0
openssl x509 -in "$expected/fullchain.pem" -noout -checkhost "$domain" >/dev/null
openssl x509 -in "$expected/fullchain.pem" -noout -checkend 0 >/dev/null
cert_pub=$(openssl x509 -in "$expected/fullchain.pem" -pubkey -noout | openssl dgst -sha256)
key_pub=$(openssl pkey -in "$expected/privkey.pem" -pubout | openssl dgst -sha256)
[[ "$cert_pub" == "$key_pub" ]] || { echo 'Certificate and key do not match' >&2; exit 1; }
stage=$(mktemp -d "$certdir/.renew-XXXXXXXX")
trap 'rm -rf "$stage"' EXIT
install -m 0644 -o root -g "$runtime_group" "$expected/fullchain.pem" "$stage/server.crt"
install -m 0640 -o root -g "$runtime_group" "$expected/privkey.pem" "$stage/server.key"
mv -f "$stage/server.crt" "$certdir/server.crt"
mv -f "$stage/server.key" "$certdir/server.key"
if systemctl is-active --quiet "$service"; then systemctl restart "$service"; fi
EOF
}

dash_acme_paths() {
    DASH_ACME_NAME="nowheredash-panel-$DASH_DOMAIN"
    DASH_ACME_LINEAGE="/etc/letsencrypt/live/$DASH_ACME_NAME"
    DASH_ACME_HOOK="/etc/letsencrypt/renewal-hooks/deploy/nowheredash-$DASH_SERVICE"
}

prepare_dash_acme() {
    [[ -n "$DASH_DOMAIN" && "$DASH_ENABLE_HTTPS" == "true" ]] || return 0
    ensure_certbot_dependency
    dash_acme_paths
    mkdir -p "$(dirname "$DASH_ACME_HOOK")"
    write_dash_certificate_hook >"$DASH_ACME_HOOK"
    chmod 0700 "$DASH_ACME_HOOK"
    open_firewall_port 80
    log_info "签发 Dash HTTPS 证书；DNS 必须指向本机且公网 80 端口可达、未被其他 Web 服务占用。"
    certbot certonly --standalone --non-interactive --agree-tos --email "$DASH_ACME_EMAIL" \
        --cert-name "$DASH_ACME_NAME" -d "$DASH_DOMAIN" --keep-until-expiring \
        || die "Dash 证书签发失败；请检查 DNS、公网 80 端口与 Certbot 日志。"
    DASH_CERT_PATH="$DASH_ACME_LINEAGE/fullchain.pem"
    DASH_KEY_PATH="$DASH_ACME_LINEAGE/privkey.pem"
}

configure_dash_renewal() {
    local base="$(dirname "$DASH_UNIT")/$DASH_SERVICE-certbot"
    if [[ -z "$DASH_DOMAIN" || "$DASH_ENABLE_HTTPS" != "true" ]]; then
        if [[ -f "$base.timer" ]]; then systemctl disable --now "$DASH_SERVICE-certbot.timer"; fi
        rm -f "$base.timer" "$base.service"
        # Remove only this installation's hook; retain certificates and accounts.
        rm -f "/etc/letsencrypt/renewal-hooks/deploy/nowheredash-$DASH_SERVICE"
        systemctl daemon-reload
        return 0
    fi
    dash_acme_paths
    local certbot_path
    certbot_path=$(command -v certbot)
    cat >"$base.service" <<EOF
[Unit]
Description=Renew $DASH_SERVICE HTTPS certificate
After=network-online.target
Wants=network-online.target

[Service]
Type=oneshot
ExecStart="$certbot_path" renew --non-interactive --no-random-sleep-on-renew --cert-name $DASH_ACME_NAME
TimeoutStartSec=20min
UMask=0077
EOF
    cat >"$base.timer" <<EOF
[Unit]
Description=Check $DASH_SERVICE HTTPS certificate twice daily

[Timer]
OnBootSec=5min
OnCalendar=*-*-* 00,12:00:00
RandomizedDelaySec=1h
Persistent=true

[Install]
WantedBy=timers.target
EOF
    chmod 0644 "$base.service" "$base.timer"
    systemctl daemon-reload
    systemctl enable --now "$DASH_SERVICE-certbot.timer"
    log_success "Dash HTTPS 自动续期已配置；成功签发后校验证书并重启面板。"
}

stage_node_agent() {
    [[ "$CONNECTION_MODE" == "agent" ]] || return 0
    [[ "$PLATFORM" == "Linux" ]] || die "Agent 安装目前仅支持 Linux systemd。"
    [[ ! -f "$AGENT_CONFIG_DIR/config.json" ]] || die "此服务器已安装 Agent；更新节点请使用 nowhere-ctl update。"
    if [[ -n "${NOWHERE_AGENT_BINARY_SOURCE:-}" ]]; then
        # For local builds/test deployments; release installs use checked assets.
        [[ -f "$NOWHERE_AGENT_BINARY_SOURCE" ]] || die "Agent 测试构建文件不存在。"
        cp "$NOWHERE_AGENT_BINARY_SOURCE" "$WORK_DIR/nowheredash-agent"
    else
        download_release_binary agent "$DASH_REPO" "$DASH_REQUESTED_VERSION" "$DASH_CHANNEL" \
            "^nowheredash-agent_linux_$DASH_ARCH\\.tar\\.gz$" nowheredash-agent "$WORK_DIR/nowheredash-agent"
    fi
    install_certbot_dependency
}

write_agent_service_unit() {
    cat <<EOF
[Unit]
Description=Nowhere outbound node agent
After=network-online.target $NODE_SERVICE.service
Wants=network-online.target
StartLimitIntervalSec=0

[Service]
Type=simple
User=root
ExecStart=$AGENT_BINARY --config $AGENT_CONFIG_DIR/config.json --state $AGENT_STATE_DIR/tasks.json
Restart=always
RestartSec=5
UMask=0027

[Install]
WantedBy=multi-user.target
EOF
}

install_node_agent() {
    local response_file="$1" api_key="$2" dash_url config_temp certbot_path advertised_host
    [[ "$CONNECTION_MODE" == "agent" ]] || return 0
    [[ "$(jq -r '.connectionMode' "$response_file")" == "agent" ]] || die "Dash 未接受 Agent 注册。"
    dash_url="${REGISTER_URL%/api/endpoints/register}"
    certbot_path=$(command -v certbot || true)
    [[ -n "$certbot_path" ]] || certbot_path="/usr/bin/certbot"
    mkdir -p "$AGENT_CONFIG_DIR" "$AGENT_INSTALL_DIR" "$AGENT_STATE_DIR" /etc/nowhere
    chmod 0700 "$AGENT_CONFIG_DIR" "$AGENT_STATE_DIR"
    chmod 0755 "$AGENT_INSTALL_DIR"
    # The runtime user must traverse the parent but cannot read private material
    # outside its explicitly group-readable managed certificate directory.
    chmod 0755 /etc/nowhere
    advertised_host=$(reported_node_host)
    config_temp="$WORK_DIR/agent-config.json"
    jq --arg dash "$dash_url" --arg local "http://127.0.0.1:$NODE_PORT" \
        --arg key "$api_key" --arg prefix "/$NODE_PREFIX/v2" \
        --arg publicHost "$advertised_host" --arg group "$NODE_USER" --arg certbot "$certbot_path" \
        --arg update "$AGENT_INSTALL_DIR/update-node" --arg service "$NODE_SERVICE" --arg certroot "$AGENT_CERT_ROOT" \
        '{dashUrl:$dash,localUrl:$local,apiKey:$key,apiPath:$prefix,publicHost:$publicHost,runtimeGroup:$group,
          certbotPath:$certbot,agentId:.agentId,token:.agentToken,certificate:.certificate,
          updatePath:$update,nodeService:$service,certRoot:$certroot}' \
        "$response_file" >"$config_temp"
    jq -e '.agentId != "" and .token != ""' "$config_temp" >/dev/null || die "Dash 未返回 Agent 凭据。"
    install -m 0600 -o root -g root "$config_temp" "$AGENT_CONFIG_DIR/config.json"
    install -m 0700 -o root -g root "${BASH_SOURCE[0]}" "$AGENT_CONFIG_DIR/install.sh"
    {
        cat <<'EOF'
#!/usr/bin/env bash
set -euo pipefail
[[ "$#" -eq 2 && "$1" == "update" && "$2" == "--yes" ]] || exit 2
EOF
        printf 'export NOWHERE_NODE_INSTALL_DIR=%q\n' "$NODE_INSTALL_DIR"
        printf 'export OPENCTRL_CONFIG_DIR=%q\n' "$NODE_CONFIG_DIR"
        printf 'export NOWHERE_NODE_SERVICE=%q\n' "$NODE_SERVICE"
        printf 'export NOWHERE_NODE_CTL=%q\n' "$NODE_CTL"
        printf 'export NOWHERE_BIN_LINK_DIR=%q\n' "$BIN_LINK_DIR"
        printf 'export NOWHERE_CERT_DIR=%q\n' "$NOWHERE_CERT_DIR"
        printf 'export NOWHERE_AGENT_CONFIG_DIR=%q\n' "$AGENT_CONFIG_DIR"
        printf 'exec /bin/bash %q update nowhere --yes\n' "$AGENT_CONFIG_DIR/install.sh"
    } >"$AGENT_INSTALL_DIR/update-node"
    chmod 0700 "$AGENT_INSTALL_DIR/update-node"
    install_binary_atomic "$WORK_DIR/nowheredash-agent" "$AGENT_BINARY" root root
    write_agent_service_unit >"$AGENT_UNIT"
    chmod 0644 "$AGENT_UNIT"
    if [[ "$CERTIFICATE_PROVIDER" == "certbot" ]]; then
        open_firewall_port 80
        log_info "通过 Certbot 申请并部署 Portal 业务证书；OpenCtrl 仍仅监听回环地址。"
        if ! "$AGENT_BINARY" --config "$AGENT_CONFIG_DIR/config.json" --prepare-certificate; then
            log_warning "首次签发未完成。Agent 仍会启动；请检查域名解析、80 端口及 Certbot 日志后在 Dash 重试。"
        fi
    fi
    systemctl daemon-reload
    systemctl enable "$AGENT_SERVICE.service"
    systemctl restart "$AGENT_SERVICE.service"
    log_success "Agent 已安装并开机保活；证书启动时检查，每 12 小时续期检查，失败后 5 分钟重试。"
}

register_node_endpoint() {
    local key="$1"
    local scheme public_host api_url request_file response_file status error_message advertised_host
    [[ "$ACTION" == "install" && -n "$REGISTER_URL" ]] || return 0

    scheme=$(node_scheme)
    public_host=$(format_url_host "$NODE_PUBLIC_HOST")
    api_url="$scheme://$public_host:$NODE_PORT/$NODE_PREFIX/v2"
    request_file="$WORK_DIR/endpoint-registration.json"
    response_file="$WORK_DIR/endpoint-registration-response.json"
    advertised_host=$(reported_node_host)
    printf '{"token":"%s","apiUrl":"%s","apiKey":"%s","hostname":"%s","publicHost":"%s"}' \
        "$(json_escape "$REGISTER_TOKEN")" \
        "$(json_escape "$api_url")" \
        "$(json_escape "$key")" \
        "$(json_escape "$NODE_PUBLIC_HOST")" \
        "$(json_escape "$advertised_host")" >"$request_file"
    chmod 0600 "$request_file"

    if ! status=$(curl --silent --show-error --connect-timeout 10 --max-time 30 \
        --output "$response_file" --write-out '%{http_code}' \
        -H 'Content-Type: application/json' \
        --data-binary "@$request_file" "$REGISTER_URL"); then
        die "Nowhere 与 OpenCtrl 已安装，但无法连接 NowhereDash 完成自动注册。"
    fi
    if [[ "$status" != 2?? ]]; then
        error_message=$(json_first_string error "$response_file")
        [[ -n "$error_message" ]] || error_message="HTTP $status"
        die "Nowhere 与 OpenCtrl 已安装，但自动注册失败: $error_message"
    fi

    install_node_agent "$response_file" "$key"

    NODE_REGISTERED=1
    log_success "节点已自动注册到 NowhereDash。"
}

show_node_result() {
    if [[ "$MANAGEMENT_MODE" == "local" ]]; then
        log_success "本机节点已安装，Dash 将自动接入本地 OpenCtrl，无需添加端点。"
        return
    fi
    if [[ "$CONNECTION_MODE" == "agent" || -f "$AGENT_CONFIG_DIR/config.json" ]]; then
        log_success "节点通过 Agent 连接 Dash；OpenCtrl 无需开放公网管理端口。"
        printf 'Agent 配置: %s/config.json\nAgent 日志: journalctl -u nowhere-agent -f\n' "$AGENT_CONFIG_DIR"
        return
    fi
    local key scheme host base api_url import_uri registration_message
    key=$(cat "$NODE_API_KEY_FILE")
    scheme=$(node_scheme)
    host=$(format_url_host "$NODE_PUBLIC_HOST")
    base="$scheme://$host:$NODE_PORT"
    api_url="$base/$NODE_PREFIX/v2"
    import_uri=$(build_import_uri "$api_url" "$key")
    if [[ "$NODE_REGISTERED" -eq 1 ]]; then
        registration_message="已自动添加到 NowhereDash，无需手动填写。"
    else
        registration_message="请在 NowhereDash 的“添加节点”中填写 URL 和 API Key。"
    fi
    cat <<EOF

==========================================
Nowhere 节点安装完成
OpenCtrl URL: $base
API path: /$NODE_PREFIX/v2
API URL: $api_url
API KEY: $key
URI: $import_uri

$registration_message
Portal 证书目录: $NOWHERE_CERT_DIR
管理命令: nowhere-ctl status|logs|tui|info|update
==========================================
EOF
    if command -v qrencode >/dev/null 2>&1; then
        qrencode -t ANSIUTF8 "$import_uri" || log_warning "二维码输出失败，URI 文本仍可直接使用。"
    fi
}

prepare_node_config() {
    load_node_config
    if [[ "$ACTION" == "install" && "$ASSUME_YES" -eq 0 ]]; then
        configure_node_interactive
    fi
    validate_node_config
}

version_at_least() {
    awk -v actual="$1" -v required="$2" 'BEGIN {
        sub(/^v/, "", actual); sub(/^v/, "", required)
        sub(/[-+].*$/, "", actual); sub(/[-+].*$/, "", required)
        split(actual, a, "."); split(required, b, ".")
        for (i = 1; i <= 4; i++) {
            if (a[i]+0 > b[i]+0) exit 0
            if (a[i]+0 < b[i]+0) exit 1
        }
        exit 0
    }'
}

decode_node_component() {
    local input="$1" result="" byte hex
    while [[ -n "$input" ]]; do
        if [[ "$input" == %* ]]; then
            hex="${input:1:2}"
            [[ "$hex" =~ ^[0-9a-fA-F]{2}$ && "$hex" != 00 ]] || return 1
            printf -v byte '%b' "\\x$hex"
            result+="$byte"
            input="${input:3}"
        else
            result+="${input:0:1}"
            input="${input:1}"
        fi
    done
    printf '%s' "$result"
}

# Only change the first native log query. Never decode/re-encode nested
# credentials, literal '+', unknown options, or later duplicate parameters.
migrate_node_log_url() {
    local raw="$1" prefix query fragment="" pair key value result="" separator="" seen=0
    [[ "$raw" == *'?'* ]] || { printf '%s' "$raw"; return; }
    prefix="${raw%%\?*}?"
    query="${raw#*\?}"
    if [[ "$query" == *'#'* ]]; then
        fragment="#${query#*#}"
        query="${query%%#*}"
    fi
    while :; do
        pair="${query%%&*}"
        key="${pair%%=*}"
        value="${pair#*=}"
        if [[ "$seen" -eq 0 && "$key" =~ ^(l|%6[cC])(o|%6[fF])(g|%67)$ ]]; then
            seen=1
            if [[ "$pair" == *=* && "$value" =~ ^(e|%65)(v|%76)(e|%65)(n|%6[eE])(t|%74)$ ]]; then
                pair="$key=info"
            fi
        fi
        result+="$separator$pair"
        [[ "$query" == *'&'* ]] || break
        query="${query#*&}"
        separator="&"
    done
    printf '%s%s%s' "$prefix" "$result" "$fragment"
}

node_api_request() {
    local method="$1" path="$2" key="$3" output="$4" body="${5:-}"
    local args=(--noproxy '*' -kfsS --connect-timeout 5 --max-time 15
        -X "$method" -H "X-API-Key: $key" -o "$output")
    if [[ -n "$body" ]]; then
        args+=(-H 'Content-Type: application/json' --data-binary "@$body")
    fi
    curl "${args[@]}" "$(node_scheme)://$(node_probe_host):$NODE_PORT/$NODE_PREFIX/v2$path"
}

migrate_node_log_levels() {
    local key="$1" instances="$WORK_DIR/node-instances.json" response="$WORK_DIR/node-response.json"
    local body="$WORK_DIR/node-request.json" id raw normalized status attempts
    node_api_request GET /instances "$key" "$instances" || return 1
    jq -e 'type == "array" and all(.[] | select(.type == "portal" or .type == "vector");
        (.id | type == "string") and (.url | type == "string") and (.status | type == "string"))' "$instances" >/dev/null || return 1
    while IFS= read -r id; do
        [[ "$id" =~ ^[[:alnum:]_-]+$ ]] || return 1
        raw=$(jq -r --arg id "$id" '.[] | select(.id == $id) | .url' "$instances") || return 1
        normalized=$(migrate_node_log_url "$raw")
        [[ "$raw" != "$normalized" ]] || continue
        status=$(jq -r --arg id "$id" '.[] | select(.id == $id) | .status' "$instances") || return 1
        printf '%s' "$normalized" | jq -Rs '{url: .}' >"$body" || return 1
        node_api_request PUT "/instances/$id" "$key" "$response" "$body" || return 1
        # PUT starts the process, including previously stopped instances.
        # Failed legacy EVENT instances should start with the corrected URL.
        if [[ "$status" == "stopped" ]]; then
            printf '%s' '{"action":"stop"}' >"$body"
            node_api_request PATCH "/instances/$id" "$key" "$response" "$body" || return 1
            for ((attempts = 0; attempts < 20; attempts++)); do
                node_api_request GET "/instances/$id" "$key" "$response" || return 1
                [[ "$(jq -r '.status' "$response")" != "stopped" ]] || break
                sleep 0.25
            done
            [[ "$(jq -r '.status' "$response")" == "stopped" ]] || return 1
        fi
        log_info "实例 $id: log=event 已迁移为 log=info。"
    done < <(jq -r '.[] | select(.type == "portal" or .type == "vector") | .id' "$instances")
}

backup_node_update() {
    local index
    mkdir -p "$WORK_DIR/node-rollback"
    NODE_ROLLBACK_FILES=("$OPENCTRL_BINARY" "$NOWHERE_BINARY" "$NODE_ENV_FILE"
        "$NODE_INSTALL_CONFIG" "$NODE_UNIT" "$NODE_CTL" "$NODE_STATE_DIR/openctrl.gob"
        "$NODE_CERT_DIR/fullchain.pem" "$NODE_CERT_DIR/privkey.pem")
    for index in "${!NODE_ROLLBACK_FILES[@]}"; do
        if [[ -f "${NODE_ROLLBACK_FILES[$index]}" ]]; then
            cp -p "${NODE_ROLLBACK_FILES[$index]}" "$WORK_DIR/node-rollback/$index"
        fi
    done
    NODE_UPDATE_PENDING=1
}

rollback_node_update() {
    local index destination
    NODE_UPDATE_PENDING=0
    log_warning "节点更新失败，恢复原二进制、实例状态和服务配置。"
    stop_node_service >/dev/null 2>&1 || true
    for index in "${!NODE_ROLLBACK_FILES[@]}"; do
        destination="${NODE_ROLLBACK_FILES[$index]}"
        if [[ -f "$WORK_DIR/node-rollback/$index" ]]; then
            cp -p "$WORK_DIR/node-rollback/$index" "$destination" || true
        else
            rm -f "$destination" || true
        fi
    done
    if [[ "$NODE_WAS_ACTIVE" -eq 1 ]]; then
        start_node_service || log_error "原服务恢复启动失败，请检查服务日志。"
    fi
}

# Reuse is limited to installation. Explicit update continues through the
# release download, integrity verification and existing rollback path.
stage_existing_nowhere() {
    local staged="$1" candidate="" output version
    NOWHERE_REUSE_MANAGED=0
    [[ "$ACTION" == install ]] || return 1
    if [[ -n "$NOWHERE_EXISTING_BINARY" ]]; then
        candidate="$NOWHERE_EXISTING_BINARY"
        [[ "$candidate" == /* && -f "$candidate" && -x "$candidate" ]] || die "已有 Nowhere 必须是可执行文件的绝对路径。"
    elif [[ -x "$NOWHERE_BINARY" ]]; then
        candidate="$NOWHERE_BINARY"
    else
        candidate=$(command -v nowhere 2>/dev/null) || return 1
        [[ "$candidate" == /* && -f "$candidate" && -x "$candidate" ]] || return 1
    fi
    output=$("$candidate" --version 2>/dev/null) || {
        [[ -z "$NOWHERE_EXISTING_BINARY" ]] || die "无法运行指定的 Nowhere，请检查平台和架构。"
        return 1
    }
    version=$(printf '%s' "$output" | grep -Eo '[0-9]+\.[0-9]+\.[0-9]+([-+][0-9A-Za-z.-]+)?' | head -n 1) || return 1
    if ! version_at_least "$version" 3.0.0; then
        [[ -z "$NOWHERE_EXISTING_BINARY" ]] || die "指定的 Nowhere 版本低于 3.0，不符合当前面板配置格式。"
        log_warning "已有 Nowhere $version 不兼容当前配置，将下载所需版本。"
        return 1
    fi
    if [[ -n "$NOWHERE_REQUESTED_VERSION" && "${NOWHERE_REQUESTED_VERSION#v}" != "${version#v}" ]]; then
        [[ -z "$NOWHERE_EXISTING_BINARY" ]] || die "--nowhere-binary 版本与 --nowhere-version 不一致。"
        return 1
    fi
    cp "$candidate" "$staged" || die "无法暂存已有 Nowhere。"
    chmod 0755 "$staged"
    [[ ! "$candidate" -ef "$NOWHERE_BINARY" ]] || NOWHERE_REUSE_MANAGED=1
    RELEASE_VERSION="v${version#v}"
    log_info "复用已有 Nowhere ${RELEASE_VERSION}：${candidate}，跳过下载；原安装与服务保持不变。"
}

link_owned_node_binary() {
    local binary="$1" link="$2"
    if [[ -L "$link" && "$(readlink "$link")" == "$binary" ]]; then return 0; fi
    if [[ -e "$link" || -L "$link" ]]; then
        log_info "保留已有命令入口：${link}；托管服务使用 ${binary}。"
        return 0
    fi
    ln -s "$binary" "$link"
}

remove_owned_node_link() {
    local binary="$1" link="$2"
    if [[ -L "$link" && "$(readlink "$link")" == "$binary" ]]; then rm -f "$link"; fi
    return 0
}

install_node() {
    local config_prepared="${1:-0}"
    local oc_staged="$WORK_DIR/openctrl"
    local nw_staged="$WORK_DIR/nowhere"
    local oc_version nw_version api_key

    if [[ "$config_prepared" -eq 0 ]]; then
        prepare_node_config
    fi
    validate_node_config
    stage_node_agent

    if [[ "$PLATFORM" == "Darwin" ]]; then
        download_release_binary openctrl "$OPENCTRL_REPO" "$OPENCTRL_REQUESTED_VERSION" stable \
            "^openctrl_.*_darwin_$GO_ARCH\\.tar\\.gz$" openctrl "$oc_staged"
    else
        download_release_binary openctrl "$OPENCTRL_REPO" "$OPENCTRL_REQUESTED_VERSION" stable \
            "^openctrl_.*_linux_$GO_ARCH\\.tar\\.gz$" openctrl "$oc_staged"
    fi
    oc_version="$RELEASE_VERSION"
    if ! stage_existing_nowhere "$nw_staged"; then
        if [[ -z "$RUST_ARCH" && "$PLATFORM" == "Darwin" ]]; then
            die "Nowhere Release 当前仅提供 Apple Silicon (arm64) 的 macOS 产物；可用 --nowhere-binary 指定已有二进制。"
        fi
        [[ -n "$RUST_ARCH" ]] || die "Nowhere 官方 Release 仅支持 x86_64 和 aarch64。"
        if [[ "$PLATFORM" == "Darwin" ]]; then
            download_release_binary nowhere "$NOWHERE_REPO" "$NOWHERE_REQUESTED_VERSION" stable \
                "^nowhere-$RUST_ARCH-apple-darwin\\.tar\\.gz$" nowhere "$nw_staged"
        else
            download_release_binary nowhere "$NOWHERE_REPO" "$NOWHERE_REQUESTED_VERSION" stable \
                "^nowhere-$RUST_ARCH-unknown-linux-musl\\.tar\\.gz$" nowhere "$nw_staged"
        fi
    fi
    nw_version="$RELEASE_VERSION"
    log_info "安装 OpenCtrl $oc_version 和 Nowhere $nw_version。"

    if node_service_is_active; then
        NODE_WAS_ACTIVE=1
    fi
    backup_node_update
    if [[ "$NODE_WAS_ACTIVE" -eq 1 ]]; then
        stop_node_service
        # Capture the final counters persisted during graceful shutdown.
        backup_node_update
    fi

    setup_node_directories
    install_node_certificates
    write_node_config "$oc_version" "$nw_version"
    write_node_service
    write_node_ctl

    install_binary_atomic "$oc_staged" "$OPENCTRL_BINARY" root "$ADMIN_GROUP"
    if [[ "$NOWHERE_REUSE_MANAGED" -ne 1 ]]; then
        install_binary_atomic "$nw_staged" "$NOWHERE_BINARY" root "$ADMIN_GROUP"
    fi
    mkdir -p "$BIN_LINK_DIR"
    link_owned_node_binary "$NOWHERE_BINARY" "$BIN_LINK_DIR/nowhere"
    link_owned_node_binary "$OPENCTRL_BINARY" "$BIN_LINK_DIR/openctrl"

    if ! start_node_service || ! wait_service_active "$NODE_SERVICE"; then
        show_node_diagnostics >&2 || true
        die "OpenCtrl 启动失败。"
    fi

    api_key=$(extract_node_api_key) || {
        show_node_diagnostics >&2 || true
        die "无法从 OpenCtrl 状态文件读取 API Key。"
    }
    if ! probe_node "$api_key"; then
        show_node_diagnostics >&2 || true
        die "OpenCtrl API 健康检查失败。"
    fi
    if ! version_at_least "$nw_version" 3.0.0 && version_at_least "$nw_version" 2.1.1; then
        migrate_node_log_levels "$api_key" || die "旧日志配置迁移失败。"
    fi
    NODE_UPDATE_PENDING=0

    write_node_endpoint "$api_key"
    if [[ "$NODE_LISTEN_HOST" != "127.0.0.1" && "$NODE_LISTEN_HOST" != "::1" ]]; then
        open_firewall_port "$NODE_PORT"
    fi
    log_success "OpenCtrl $oc_version 与 Nowhere $nw_version 已启动。"
    register_node_endpoint "$api_key"
    show_node_result
}

safe_remove_tree() {
    local path="$1"
    local normalized

    [[ "$path" == /* ]] || die "拒绝删除非绝对路径: $path"
    [[ "$path" != *'//'* && "$path" != *$'\n'* && "$path" != *$'\r'* ]] ||
        die "拒绝删除不安全路径: $path"

    normalized="$path"
    while [[ "$normalized" != "/" && "$normalized" == */ ]]; do
        normalized="${normalized%/}"
    done
    case "/${normalized#/}/" in
        *'/../'*|*'/./'*) die "拒绝删除不安全路径: $path" ;;
    esac
    case "$normalized" in
        /|/bin|/boot|/dev|/etc|/home|/lib|/lib64|/opt|/proc|/root|/run|/sbin|/srv|/sys|/tmp|/usr|/usr/local|/var)
            die "拒绝删除系统目录: $normalized"
            ;;
    esac
    rm -rf -- "$normalized"
}

uninstall_dash() {
    local port remove_user=0
    [[ -f "$DASH_USER_MARKER" ]] && remove_user=1
    port=$(config_get "$DASH_CONFIG" PORT)
    systemctl disable --now "$DASH_SERVICE" >/dev/null 2>&1 || true
    DASH_DOMAIN=""
    configure_dash_renewal
    rm -f "$DASH_UNIT" "$DASH_CTL" "$BIN_LINK_DIR/nowheredash"
    rm -f "$DASH_BINARY" "$DASH_BINARY.new" "$DASH_BINARY.previous"
    remove_firewall_port "$port"
    if [[ "$PURGE" -eq 1 ]]; then
        safe_remove_tree "$DASH_INSTALL_DIR"
        if [[ "$remove_user" -eq 1 ]] && id "$DASH_USER" >/dev/null 2>&1; then
            userdel "$DASH_USER" >/dev/null 2>&1 || true
        fi
        log_success "NowhereDash 程序和数据已删除。"
    else
        log_success "NowhereDash 已卸载，数据保留在 $DASH_INSTALL_DIR。"
    fi
}

uninstall_node() {
    local port remove_user=0 certroot
    [[ -f "$NODE_USER_MARKER" ]] && remove_user=1
    port=$(config_get "$NODE_INSTALL_CONFIG" PORT)
    if [[ "$PLATFORM" == "Linux" && -f "$AGENT_UNIT" && -f "$AGENT_CONFIG_DIR/config.json" ]] &&
        jq -e --arg service "$NODE_SERVICE" --arg url "http://127.0.0.1:$port" '.nodeService == $service or (.nodeService == null and .localUrl == $url)' "$AGENT_CONFIG_DIR/config.json" >/dev/null; then
        certroot=$(jq -r '.certRoot // "/etc/nowhere/agent-tls"' "$AGENT_CONFIG_DIR/config.json")
        systemctl disable --now "$AGENT_SERVICE.service" || true
        rm -f "$AGENT_UNIT"
        safe_remove_tree "$AGENT_INSTALL_DIR"
        safe_remove_tree "$AGENT_CONFIG_DIR"
        safe_remove_tree "$AGENT_STATE_DIR"
        [[ ! -d "$certroot" ]] || safe_remove_tree "$certroot"
        systemctl daemon-reload
    fi
    disable_node_service
    rm -f "$NODE_UNIT" "$NODE_CTL"
    remove_owned_node_link "$NOWHERE_BINARY" "$BIN_LINK_DIR/nowhere"
    remove_owned_node_link "$OPENCTRL_BINARY" "$BIN_LINK_DIR/openctrl"
    rm -f "$OPENCTRL_BINARY" "$OPENCTRL_BINARY.new" "$OPENCTRL_BINARY.previous" \
        "$NOWHERE_BINARY" "$NOWHERE_BINARY.new" "$NOWHERE_BINARY.previous"
    remove_firewall_port "$port"
    safe_remove_tree "$NODE_INSTALL_DIR"
    safe_remove_tree "$NODE_CONFIG_DIR"
    safe_remove_tree "$NOWHERE_CERT_DIR"
    if [[ "$remove_user" -eq 1 ]] && id "$NODE_USER" >/dev/null 2>&1; then
        userdel "$NODE_USER" >/dev/null 2>&1 || true
    fi
    log_success "OpenCtrl、Nowhere、节点状态、API Key、配置和证书已删除。"
}

show_status() {
    local service="$1"
    if [[ "$PLATFORM" == "Darwin" ]]; then
        if [[ "$service" == "$NODE_SERVICE" && -f "$NODE_UNIT" ]]; then
            launchctl print "system/$service" || true
        else
            log_warning "$service 未安装或当前平台不支持。"
        fi
    elif systemctl cat "$service.service" >/dev/null 2>&1; then
        systemctl status "$service" --no-pager || true
    else
        log_warning "$service 未安装。"
    fi
}

switch_dash_channel() {
    load_dash_config
    if [[ "$DASH_CHANNEL" == "beta" ]]; then
        DASH_CHANNEL="stable"
    else
        DASH_CHANNEL="beta"
    fi
    DASH_CHANNEL_SET=1
    log_info "将 NowhereDash 切换到 $DASH_CHANNEL channel。"
    confirm "继续吗？" || exit 0
    ACTION="update"
    install_dash
}

dispatch_install() {
    if [[ "$TARGET" == "all" || "$TARGET" == "dash" ]]; then
        load_dash_config
        if [[ "$ACTION" == "install" && "$MANAGEMENT_MODE" == "local" ]]; then
            if [[ -f "$DASH_CONFIG" && "$(config_get "$DASH_CONFIG" MANAGEMENT_MODE)" != "local" ]]; then
                die "已有集中管理面板不能直接转成本机模式。请为本机面板选择独立安装目录。"
            fi
            TARGET="all"
            NODE_LISTEN_HOST="127.0.0.1"; NODE_LISTEN_SET=1
            NODE_PUBLIC_HOST="127.0.0.1"; NODE_PUBLIC_SET=1
            NODE_TLS="0"; NODE_TLS_SET=1
        fi
    fi
    if [[ "$PLATFORM" == "Darwin" && "$TARGET" != "nowhere" ]]; then
        die "NowhereDash Release 当前没有 macOS 产物；macOS 目前仅支持安装 Apple Silicon 节点。"
    fi
    case "$TARGET" in
        dash)
            install_dash
            ;;
        nowhere)
            install_node
            ;;
        all)
            prepare_node_config
            prepare_dash_config
            if ((10#$NODE_PORT == 10#$DASH_PORT)); then
                die "OpenCtrl 与 Dash 不能使用同一端口 $NODE_PORT。"
            fi
            install_node 1
            install_dash 1
            ;;
        *)
            die "未知安装目标: $TARGET"
            ;;
    esac
}

dispatch_uninstall() {
    local label="$TARGET"
    if [[ "$PLATFORM" == "Darwin" && "$TARGET" != "nowhere" ]]; then
        die "macOS 当前仅支持管理 Nowhere 节点。"
    fi
    [[ "$PURGE" -eq 1 ]] && label="$label（含全部数据）"
    confirm "确认卸载 $label 吗？" || exit 0
    case "$TARGET" in
        dash) uninstall_dash ;;
        nowhere) uninstall_node ;;
        all)
            uninstall_dash
            uninstall_node
            ;;
        *) die "未知卸载目标: $TARGET" ;;
    esac
    [[ "$PLATFORM" != "Linux" ]] || systemctl daemon-reload
}

main() {
    parse_args "$@"
    if [[ "$ACTION" == "help" ]]; then
        show_help
        return
    fi
    if [[ "$ACTION" == "menu" ]]; then
        interactive_menu
    fi

    detect_system

    if [[ "$ACTION" == "status" ]]; then
        case "$TARGET" in
            dash) show_status "$DASH_SERVICE" ;;
            nowhere) show_status "$NODE_SERVICE" ;;
            all)
                show_status "$NODE_SERVICE"
                show_status "$DASH_SERVICE"
                ;;
        esac
        return
    fi

    require_root
    install_dependencies
    make_work_dir

    case "$ACTION" in
        install|update)
            dispatch_install
            ;;
        uninstall)
            dispatch_uninstall
            ;;
        switch)
            [[ "$TARGET" == "dash" ]] || die "仅 Dash 支持 stable/beta 切换。"
            [[ "$PLATFORM" != "Darwin" ]] || die "NowhereDash Release 当前没有 macOS 产物。"
            switch_dash_channel
            ;;
        *)
            die "未知操作: $ACTION"
            ;;
    esac
}

if [[ "${BASH_SOURCE[0]}" == "$0" ]]; then
    main "$@"
fi
