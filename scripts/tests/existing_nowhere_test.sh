#!/usr/bin/env bash
set -Eeuo pipefail
SCRIPT_DIR=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
source "$SCRIPT_DIR/install.sh"
make_work_dir
mkdir -p "$WORK_DIR/external" "$WORK_DIR/owned" "$WORK_DIR/links"
cat > "$WORK_DIR/external/nowhere" <<'BIN'
#!/bin/sh
printf 'nowhere-v3.6.0 linux/amd64\n'
BIN
chmod +x "$WORK_DIR/external/nowhere"
ACTION=install
NOWHERE_BINARY="$WORK_DIR/owned/nowhere"
NOWHERE_EXISTING_BINARY="$WORK_DIR/external/nowhere"
NOWHERE_REQUESTED_VERSION=""
stage_existing_nowhere "$WORK_DIR/staged"
[[ "$RELEASE_VERSION" == v3.6.0 && "$NOWHERE_REUSE_MANAGED" -eq 0 ]]
cmp "$NOWHERE_EXISTING_BINARY" "$WORK_DIR/staged"
cp "$WORK_DIR/staged" "$NOWHERE_BINARY"
NOWHERE_EXISTING_BINARY=""
stage_existing_nowhere "$WORK_DIR/staged"
[[ "$NOWHERE_REUSE_MANAGED" -eq 1 ]]
ACTION=update
if stage_existing_nowhere "$WORK_DIR/staged"; then printf 'Update incorrectly reused the binary\n' >&2; exit 1; fi
ACTION=install
NOWHERE_REQUESTED_VERSION=v3.7.0
if stage_existing_nowhere "$WORK_DIR/staged"; then printf 'Explicit version mismatch reused a binary\n' >&2; exit 1; fi
NOWHERE_REQUESTED_VERSION=v3.6.0
stage_existing_nowhere "$WORK_DIR/staged"
# External commands and symlinks must survive both install and uninstall.
printf 'external-command' > "$WORK_DIR/links/nowhere"
link_owned_node_binary "$NOWHERE_BINARY" "$WORK_DIR/links/nowhere"
remove_owned_node_link "$NOWHERE_BINARY" "$WORK_DIR/links/nowhere"
[[ "$(cat "$WORK_DIR/links/nowhere")" == external-command ]]
rm "$WORK_DIR/links/nowhere"
ln -s "$WORK_DIR/external/nowhere" "$WORK_DIR/links/nowhere"
link_owned_node_binary "$NOWHERE_BINARY" "$WORK_DIR/links/nowhere"
remove_owned_node_link "$NOWHERE_BINARY" "$WORK_DIR/links/nowhere"
[[ "$(readlink "$WORK_DIR/links/nowhere")" == "$WORK_DIR/external/nowhere" ]]
rm "$WORK_DIR/links/nowhere"
link_owned_node_binary "$NOWHERE_BINARY" "$WORK_DIR/links/nowhere"
remove_owned_node_link "$NOWHERE_BINARY" "$WORK_DIR/links/nowhere"
[[ ! -e "$WORK_DIR/links/nowhere" && -x "$WORK_DIR/external/nowhere" ]]
printf 'Existing Nowhere reuse and command ownership tests passed.\n'
