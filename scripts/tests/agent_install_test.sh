#!/usr/bin/env bash
set -Eeuo pipefail
SCRIPT_DIR=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
source "$SCRIPT_DIR/install.sh"

# Parse the exact flags emitted by guided endpoint installation. No package
# manager, network, systemd, or real node is touched by these tests.
parse_args install nowhere --yes --connection-mode agent --certificate-provider certbot \
    --certificate-domain portal.example.com --acme-email ops@example.com \
    --agree-acme-tos \
    --register-url https://dash.example.com/api/endpoints/register --register-token test-token
[[ "$NODE_LISTEN_HOST" == "127.0.0.1" && "$NODE_TLS" == "0" ]]
[[ "$ACME_EMAIL" == "ops@example.com" && "$CERTIFICATE_DOMAIN" == "portal.example.com" ]]

for invalid in '--certificate-domain=bad'; do
    if (parse_args install nowhere --connection-mode agent "$invalid" >/dev/null 2>&1); then
        printf 'Unexpectedly accepted invalid agent flags\n' >&2; exit 1
    fi
done

(
    CERTIFICATE_PROVIDER=certbot
    PLATFORM=Linux
    FAKE_INSTALLED=0
    APT_CALLS=""
    command() {
        if [[ "$*" == '-v certbot' ]]; then
            [[ "$FAKE_INSTALLED" -eq 1 ]] || return 1
            printf '/usr/bin/certbot\n'; return 0
        fi
        builtin command "$@"
    }
    apt-get() {
        APT_CALLS="$APT_CALLS $*"
        [[ "$*" != 'install -y certbot' ]] || FAKE_INSTALLED=1
        return 0
    }
    install_certbot_dependency
    [[ "$FAKE_INSTALLED" -eq 1 && "$APT_CALLS" == *'install -y certbot'* ]]
    APT_CALLS=""
    install_certbot_dependency
    [[ -z "$APT_CALLS" ]] # Idempotent: an existing Certbot is not reinstalled.
    CERTIFICATE_PROVIDER=certd
    FAKE_INSTALLED=0
    install_certbot_dependency
    [[ -z "$APT_CALLS" && "$FAKE_INSTALLED" -eq 0 ]]
)
printf 'Agent install and Certbot dependency tests passed.\n'

# Capture the cleanup path before a generated ctl function returns. A trap
# referencing its former local variable reports failure after a successful update.
(
    make_work_dir
    PLATFORM=Linux
    NODE_CTL="$WORK_DIR/nowhere-ctl"
    write_node_ctl
    mkdir -p "$WORK_DIR/fake-bin"
    cat >"$WORK_DIR/fake-bin/id" <<'EOF'
#!/bin/sh
echo 0
EOF
    cat >"$WORK_DIR/fake-bin/curl" <<'EOF'
#!/bin/sh
while [ "$#" -gt 0 ]; do
    if [ "$1" = '-o' ]; then
        printf '#!/bin/sh\nexit 0\n' >"$2"
        exit 0
    fi
    shift
done
exit 1
EOF
    chmod 0755 "$WORK_DIR/fake-bin/id" "$WORK_DIR/fake-bin/curl"
    PATH="$WORK_DIR/fake-bin:$PATH" bash "$NODE_CTL" update --yes
)
printf 'Generated node ctl cleanup regression passed.\n'

(
    CONNECTION_MODE=direct
    CERTIFICATE_PROVIDER=manual
    REGISTER_URL=""; REGISTER_TOKEN=""
    MANAGEMENT_MODE=fleet
    parse_args install all --management-mode local --yes
    [[ "$TARGET" == "all" && "$MANAGEMENT_MODE" == "local" ]]
    [[ "$NODE_LISTEN_HOST" == "127.0.0.1" && "$NODE_TLS" == "0" ]]
)
printf 'Local deployment mode installer test passed.\n'

(
    NODE_SERVICE=fixture-node
    AGENT_BINARY=/opt/fixture/agent
    AGENT_CONFIG_DIR=/etc/fixture-agent
    AGENT_STATE_DIR=/var/lib/fixture-agent
    unit=$(write_agent_service_unit)
    [[ "$unit" == *'StartLimitIntervalSec=0'* ]]
    [[ "$unit" == *'Restart=always'* && "$unit" == *'RestartSec=5'* ]]
    [[ "$unit" == *'WantedBy=multi-user.target'* ]]
    [[ "$unit" == *'ExecStart=/opt/fixture/agent --config /etc/fixture-agent/config.json --state /var/lib/fixture-agent/tasks.json'* ]]
)
printf 'Agent boot persistence and restart supervision tests passed.\n'

(
    NODE_PUBLIC_HOST=127.0.0.1
    detect_public_host() { printf '203.0.113.8'; }
    [[ "$(reported_node_host)" == 203.0.113.8 ]]
    NODE_PUBLIC_HOST=portal.example.com
    [[ "$(reported_node_host)" == portal.example.com ]]
    NODE_PUBLIC_HOST=127.0.0.1
    detect_public_host() { printf '127.0.0.1'; }
    [[ -z "$(reported_node_host)" ]]
)
printf 'Advertised node address reporting tests passed.\n'

# The generated installer downloads only the standalone Agent archive, with
# the requested Dash release and architecture. No dashboard payload is needed.
(
    CONNECTION_MODE=agent
    PLATFORM=Linux
    DASH_ARCH=arm64
    DASH_REQUESTED_VERSION=v1.1.0
    DASH_CHANNEL=stable
    AGENT_CONFIG_DIR="$WORK_DIR/no-existing-agent"
    unset NOWHERE_AGENT_BINARY_SOURCE
    download_release_binary() {
        [[ "$1" == agent && "$3" == v1.1.0 && "$4" == stable ]]
        [[ 'nowheredash-agent_linux_arm64.tar.gz' =~ $5 ]]
        [[ ! 'nowheredash_linux_arm64.tar.gz' =~ $5 ]]
        [[ "$6" == nowheredash-agent ]]
    }
    install_certbot_dependency() { :; }
    stage_node_agent
)
printf 'Standalone Agent release selection passed.\n'

# Setup exits successfully after saving the database configuration. systemd
# must restart even on exit 0, otherwise the first login sees a dead service.
(
    make_work_dir
    DASH_UNIT="$WORK_DIR/formal-dashboard.service"
    write_dash_service
    [[ "$(cat "$DASH_UNIT")" == *'Restart=always'* ]]
)
printf 'Dash restarts after successful first-run setup.\n'
