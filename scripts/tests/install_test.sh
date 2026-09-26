#!/usr/bin/env bash
set -Eeuo pipefail

SCRIPT_DIR=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
source "$SCRIPT_DIR/install.sh"
make_work_dir

assert_equal() {
    [[ "$1" == "$2" ]] || { printf 'Assertion failed: %s != %s\n' "$1" "$2" >&2; exit 1; }
}

validate_node_versions v2.1.0 v2.1.1
validate_node_versions v2.1.0 v2.0.1
validate_node_versions v2.0.1 v2.0.0
if (validate_node_versions v2.0.1 v2.1.1) >/dev/null 2>&1; then exit 1; fi
if (validate_node_versions v2.1.0 v2.0.0) >/dev/null 2>&1; then exit 1; fi

raw='portal://key%40secret@*/tcp4:2000?next=up%40key@origin/udp6:2017&%6Cog=%65vent&log=debug&unknown=a+b%2Bc'
assert_equal "$(migrate_node_log_url "$raw")" "${raw/\%65vent/info}"
raw='vector://key@host:2000?log=none&log=event'
assert_equal "$(migrate_node_log_url "$raw")" "$raw"
raw='portal://event@host:2000?next=event@origin:2001&unknown=log=event'
assert_equal "$(migrate_node_log_url "$raw")" "$raw"

# Exercise the migration through its HTTP boundary, including PUT's implicit
# start of a stopped instance. All data and requests stay in the temporary dir.
node_api_request() {
    local method="$1" path="$2" output="$4" body="${5:-}"
    case "$method $path" in
        'GET /instances')
            cat >"$output" <<'JSON'
[
 {"id":"portal1","type":"portal","url":"portal://key@*:2000?log=event&next=up%40key@origin:2001","status":"running"},
 {"id":"vector1","type":"vector","url":"vector://key@host:2000?log=%65vent","status":"stopped"},
 {"id":"portal2","type":"portal","url":"portal://key@*:2002?log=none&log=event","status":"running"}
]
JSON
            ;;
        'PUT /instances/portal1')
            jq -e '.url == "portal://key@*:2000?log=info&next=up%40key@origin:2001"' "$body" >/dev/null
            touch "$WORK_DIR/portal-migrated"
            ;;
        'PUT /instances/vector1')
            jq -e '.url == "vector://key@host:2000?log=info"' "$body" >/dev/null
            touch "$WORK_DIR/vector-migrated"
            ;;
        'PATCH /instances/vector1')
            jq -e '.action == "stop"' "$body" >/dev/null
            touch "$WORK_DIR/vector-stopped"
            ;;
        'GET /instances/vector1') printf '%s' '{"status":"stopped"}' >"$output" ;;
        *) return 1 ;;
    esac
}
migrate_node_log_levels fixture-key
[[ -f "$WORK_DIR/portal-migrated" && -f "$WORK_DIR/vector-migrated" && -f "$WORK_DIR/vector-stopped" ]]

# A failed upgrade must restore the old state and configuration as well as the
# executable pair, then restart the old service only when it was running.
OPENCTRL_BINARY="$WORK_DIR/openctrl"
NOWHERE_BINARY="$WORK_DIR/nowhere"
NODE_ENV_FILE="$WORK_DIR/service.env"
NODE_INSTALL_CONFIG="$WORK_DIR/install.conf"
NODE_UNIT="$WORK_DIR/service.unit"
NODE_CTL="$WORK_DIR/ctl"
NODE_STATE_DIR="$WORK_DIR/state"
NODE_CERT_DIR="$WORK_DIR/certs"
mkdir -p "$NODE_STATE_DIR" "$NODE_CERT_DIR"
printf 'old-controller' >"$OPENCTRL_BINARY"
printf 'old-runtime' >"$NOWHERE_BINARY"
printf 'old-config' >"$NODE_INSTALL_CONFIG"
printf 'old-counters' >"$NODE_STATE_DIR/openctrl.gob"
backup_node_update
printf 'new-controller' >"$OPENCTRL_BINARY"
printf 'new-runtime' >"$NOWHERE_BINARY"
printf 'new-config' >"$NODE_INSTALL_CONFIG"
printf 'new-counters' >"$NODE_STATE_DIR/openctrl.gob"
touch "$NODE_ENV_FILE"
stop_node_service() { touch "$WORK_DIR/stopped"; }
start_node_service() { touch "$WORK_DIR/restarted"; }
NODE_WAS_ACTIVE=1
rollback_node_update
assert_equal "$(cat "$OPENCTRL_BINARY")" old-controller
assert_equal "$(cat "$NOWHERE_BINARY")" old-runtime
assert_equal "$(cat "$NODE_INSTALL_CONFIG")" old-config
assert_equal "$(cat "$NODE_STATE_DIR/openctrl.gob")" old-counters
[[ ! -e "$NODE_ENV_FILE" && -f "$WORK_DIR/stopped" && -f "$WORK_DIR/restarted" ]]
printf 'Installer upgrade tests passed.\n'
