#!/bin/sh
# Linux test harness. Only network namespace setup needs privilege. Obsidian,
# Xvfb, the window manager and all test code run as the invoking non-root user.
set -eu
cd "$(dirname "$0")/.."
test "$(id -u)" != 0
node_bin=$(command -v node)
: "${OBSIDIAN_BIN:=/opt/Obsidian/obsidian}"
test -x "$OBSIDIAN_BIN" || { echo "Missing Obsidian executable at $OBSIDIAN_BIN" >&2; exit 1; }
if [ "$#" -eq 0 ]; then
  set -- test/desktop/*.test.cjs
fi
exec sudo -n unshare --net sh -ec '
  ip link set lo up
  user=$1 group=$2
  shift 2
  exec setpriv --reuid="$user" --regid="$group" --init-groups --reset-env "$@"
' setup "$(id -u)" "$(id -g)" env \
  OBSIDIAN_BIN="$OBSIDIAN_BIN" \
  xvfb-run -a -s '-screen 0 1600x1000x24 -nolisten tcp' dbus-run-session -- sh -ec '
    openbox >/dev/null 2>&1 &
    exec "$@"
  ' run "$node_bin" --test --test-concurrency=1 "$@"
