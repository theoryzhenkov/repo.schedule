#!/usr/bin/env bash
# Start a throwaway Stalwart 1.2.4 on loopback with two accounts, and issue
# the app the same restricted password tars gives it.
#   nix build github:NixOS/nixpkgs/72a34294124e#legacyPackages.aarch64-darwin.stalwart_1  # cached 1.2.4
#   STALWART=<bin> STALWART_CLI=<bin> design/itip-test/setup.sh
# Leaves the server running (pid in $DIR/pid) and writes $DIR/app-password.
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
DIR=${DIR:-/tmp/stw-itip}
[ -f "$DIR/pid" ] && kill "$(cat "$DIR/pid")" 2>/dev/null && sleep 1
rm -rf "$DIR" && mkdir -p "$DIR"
printf '{"@type":"Sqlite","path":"%s/data.sqlite"}' "$DIR" > "$DIR/config.json"

cli() { "$STALWART_CLI" --no-color "$@"; }
wait_for() { for _ in $(seq 60); do curl -s -o /dev/null "$1" && return; sleep 0.5; done; echo "no answer from $1" >&2; exit 1; }

STALWART_RECOVERY_MODE=1 STALWART_RECOVERY_MODE_BIND=127.0.0.1 STALWART_RECOVERY_MODE_PORT=18080 \
  STALWART_RECOVERY_ADMIN=admin:itip-test-admin "$STALWART" --config "$DIR/config.json" > "$DIR/setup.log" 2>&1 &
boot=$!
wait_for http://127.0.0.1:18080/
export STALWART_URL=http://127.0.0.1:18080 STALWART_USER=admin STALWART_PASSWORD=itip-test-admin
jq -c '.[]' "$here/plan.json" | cli apply --stdin
kill $boot; wait $boot 2>/dev/null || true

nohup "$STALWART" --config "$DIR/config.json" > "$DIR/server.log" 2>&1 &
echo $! > "$DIR/pid"
wait_for http://127.0.0.1:18081/
export STALWART_URL=http://127.0.0.1:18081 STALWART_USER=theo@test.local STALWART_PASSWORD=pw-theo-itip-test
cli create AppPassword --json "$(jq -c '{description:"schedule", permissions:{"@type":"Replace",permissions:(map({(.):true})|add)}}' "$here/permissions.json")" | tee "$DIR/app-password.out"
