#!/usr/bin/env bash
set -Eeuo pipefail
SCRIPT_DIR=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
source "$SCRIPT_DIR/install.sh"
make_work_dir

(
    PLATFORM=Linux
    parse_args update dash --dash-domain dash.example.com --dash-acme-email ops@example.com --agree-acme-tos --yes
    validate_dash_config
    [[ "$DASH_PORT" == 443 && "$DASH_ENABLE_HTTPS" == true ]]
)
for invalid in 'bad..example.com' '-bad.example.com' 'bad.example.com;' 'bad.example.com.'; do
    if (validate_acme_settings "$invalid" ops@example.com >/dev/null 2>&1); then exit 1; fi
done
if (ACME_AGREE_TOS=0; PLATFORM=Linux; parse_args install dash --dash-domain dash.example.com --dash-acme-email ops@example.com --yes; validate_dash_config >/dev/null 2>&1); then exit 1; fi
if (parse_args install dash --dash-domain dash.example.com --http >/dev/null 2>&1); then exit 1; fi
if (parse_args install dash --dash-domain dash.example.com --cert /tmp/cert >/dev/null 2>&1); then exit 1; fi

# A plain update must retain automated HTTPS without re-entering domain/email.
(
    DASH_CONFIG="$WORK_DIR/saved.env"
    cat >"$DASH_CONFIG" <<'EOF'
PORT=443
ENABLE_HTTPS=true
ACME_DOMAIN=dash.example.com
ACME_EMAIL=ops@example.com
ACME_AGREE_TOS=true
EOF
    PLATFORM=Linux
    load_dash_config
    validate_dash_config
    [[ "$DASH_DOMAIN" == dash.example.com && "$DASH_ACME_EMAIL" == ops@example.com && "$ACME_AGREE_TOS" == 1 ]]
)

# Exercise the actual generated deployment hook with real certificates. Only
# ownership and systemd are stubbed; no system directories or services change.
mkdir -p "$WORK_DIR/bin" "$WORK_DIR/live" "$WORK_DIR/panel/certs"
REAL_INSTALL=$(command -v install)
cat >"$WORK_DIR/bin/install" <<EOF
#!/usr/bin/env bash
args=()
while [[ \$# -gt 0 ]]; do
    case "\$1" in -o|-g) shift 2 ;; *) args+=("\$1"); shift ;; esac
done
exec "$REAL_INSTALL" "\${args[@]}"
EOF
cat >"$WORK_DIR/bin/systemctl" <<EOF
#!/bin/sh
printf '%s\n' "\$*" >>"$WORK_DIR/systemctl.log"
EOF
chmod +x "$WORK_DIR/bin/"*
export PATH="$WORK_DIR/bin:$PATH"
pair() {
    openssl req -x509 -newkey ec -pkeyopt ec_paramgen_curve:P-256 -nodes -days 2 \
        -subj "/CN=$1" -addext "subjectAltName=DNS:$1" \
        -keyout "$WORK_DIR/live/privkey.pem" -out "$WORK_DIR/live/fullchain.pem" >/dev/null 2>&1
}
DASH_ACME_LINEAGE="$WORK_DIR/live"
DASH_INSTALL_DIR="$WORK_DIR/panel"
DASH_DOMAIN=dash.example.com
DASH_CONFIG="$DASH_INSTALL_DIR/config.env"
printf 'ENABLE_HTTPS=true\nACME_DOMAIN=dash.example.com\n' >"$DASH_CONFIG"
DASH_USER=$(id -gn)
DASH_SERVICE=fixture-dash
write_dash_certificate_hook >"$WORK_DIR/deploy"
chmod +x "$WORK_DIR/deploy"
pair dash.example.com
RENEWED_LINEAGE="$WORK_DIR/other" bash "$WORK_DIR/deploy"
[[ ! -f "$DASH_INSTALL_DIR/certs/server.crt" ]]
RENEWED_LINEAGE="$DASH_ACME_LINEAGE" bash "$WORK_DIR/deploy"
cmp "$WORK_DIR/live/fullchain.pem" "$DASH_INSTALL_DIR/certs/server.crt"
cmp "$WORK_DIR/live/privkey.pem" "$DASH_INSTALL_DIR/certs/server.key"
[[ "$(ls -l "$DASH_INSTALL_DIR/certs/server.key" | cut -c2-10)" == 'rw-r-----' ]]
grep -q '^restart fixture-dash$' "$WORK_DIR/systemctl.log"
cp "$DASH_INSTALL_DIR/certs/server.crt" "$WORK_DIR/old-cert"
cp "$DASH_INSTALL_DIR/certs/server.key" "$WORK_DIR/old-key"
cp "$WORK_DIR/systemctl.log" "$WORK_DIR/old-calls"
pair wrong.example.com
if RENEWED_LINEAGE="$DASH_ACME_LINEAGE" bash "$WORK_DIR/deploy" >/dev/null 2>&1; then exit 1; fi
cmp "$WORK_DIR/old-cert" "$DASH_INSTALL_DIR/certs/server.crt"
cmp "$WORK_DIR/old-calls" "$WORK_DIR/systemctl.log"
pair dash.example.com
cp "$WORK_DIR/old-key" "$WORK_DIR/live/privkey.pem"
if RENEWED_LINEAGE="$DASH_ACME_LINEAGE" bash "$WORK_DIR/deploy" >/dev/null 2>&1; then exit 1; fi
cmp "$WORK_DIR/old-cert" "$DASH_INSTALL_DIR/certs/server.crt"
cmp "$WORK_DIR/old-calls" "$WORK_DIR/systemctl.log"
pair dash.example.com
RENEWED_LINEAGE="$DASH_ACME_LINEAGE" bash "$WORK_DIR/deploy"
cmp "$WORK_DIR/live/fullchain.pem" "$DASH_INSTALL_DIR/certs/server.crt"
if cmp -s "$WORK_DIR/old-cert" "$DASH_INSTALL_DIR/certs/server.crt"; then exit 1; fi

# Dedicated timer checks only this panel's lineage; unrelated certificate timers
# and services must remain untouched.
DASH_UNIT="$WORK_DIR/fixture-dash.service"
DASH_ENABLE_HTTPS=true
certbot() { :; }
configure_dash_renewal
grep -q 'Persistent=true' "$WORK_DIR/fixture-dash-certbot.timer"
grep -q -- '--cert-name nowheredash-panel-dash.example.com' "$WORK_DIR/fixture-dash-certbot.service"
if grep -q 'disable.*certbot.timer' "$WORK_DIR/systemctl.log"; then exit 1; fi

# Exercise first issuance -> installer PEM deployment -> persisted config and
# trusted-host health probe through the same entry points as a new install.
(
    PLATFORM=Linux
    DASH_UNIT="$WORK_DIR/fresh-panel.service"
    DASH_INSTALL_DIR="$WORK_DIR/fresh-panel"
    DASH_CONFIG="$DASH_INSTALL_DIR/config.env"
    mkdir -p "$DASH_INSTALL_DIR/certs"
    DASH_DOMAIN=dash.example.com; DASH_ACME_EMAIL=ops@example.com; ACME_AGREE_TOS=1
    DASH_PORT=443; DASH_ENABLE_HTTPS=true
    dash_acme_paths() {
        DASH_ACME_NAME=nowheredash-panel-dash.example.com
        DASH_ACME_LINEAGE="$WORK_DIR/live"
        DASH_ACME_HOOK="$WORK_DIR/deploy-fresh"
    }
    ensure_certbot_dependency() { touch "$WORK_DIR/dependency-installed"; }
    open_firewall_port() { [[ "$1" == 80 ]]; touch "$WORK_DIR/acme-port-opened"; }
    certbot() {
        [[ "$*" == *'certonly --standalone --non-interactive --agree-tos --email ops@example.com'* ]]
        [[ "$*" == *'--cert-name nowheredash-panel-dash.example.com -d dash.example.com'* ]]
    }
    prepare_dash_acme
    install_dash_certificates
    write_dash_config v1.1.5
    [[ -f "$WORK_DIR/dependency-installed" && -f "$WORK_DIR/acme-port-opened" ]]
    [[ "$(config_get "$DASH_CONFIG" ACME_DOMAIN)" == dash.example.com ]]
    [[ "$(config_get "$DASH_CONFIG" ACME_AGREE_TOS)" == true ]]
    cmp "$WORK_DIR/live/privkey.pem" "$DASH_INSTALL_DIR/certs/server.key"
    curl() {
        [[ "$*" == *'--resolve dash.example.com:443:127.0.0.1 https://dash.example.com:443/'* ]]
        [[ "$*" != *'-k'* ]]
    }
    probe_dash
)
printf 'Dash HTTPS consent, update persistence, certificate rotation and renewal timer passed.\n'
