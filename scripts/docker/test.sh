#!/bin/sh
# Runs as the node user with a read-only root and no network or host mounts.
set -eu
test "$(id -u)" != 0
test -f /.dockerenv
grep -Eq '^CapEff:[[:space:]]+0+$' /proc/self/status
grep -Eq '^NoNewPrivs:[[:space:]]+1$' /proc/self/status
grep -Eq '^Seccomp:[[:space:]]+2$' /proc/self/status
echo "Test UID $(id -u), no capabilities, no new privileges, seccomp active"
cd /tmp
export HOME=/tmp
mkdir project
cd project
tar -xf - --no-same-owner
export POWER_TABLES_DIR="$PWD/powertables"
export OBSIDIAN_BIN=/opt/Obsidian/obsidian
node --test test/*.test.cjs
node scripts/build.cjs
sha256sum dist/*/main.js
if [ "$#" -eq 0 ]; then
  set -- test/desktop/*.test.cjs
fi
exec xvfb-run -a -s '-screen 0 1600x1000x24 -nolisten tcp' dbus-run-session -- sh -ec '
  xfwm4 --compositor=off >/dev/null 2>&1 &
  exec node --test --test-concurrency=1 "$@"
' run "$@"
