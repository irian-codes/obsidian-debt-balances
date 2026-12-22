#!/bin/sh
# Fresh disposable Ubuntu guest only. See docs/desktop-vm.md.
set -eu

case "${1:-}" in
  plan|setup) ;;
  *) echo "Usage: $0 plan|setup" >&2; exit 2 ;;
esac
action=$1
. /etc/os-release
[ "$ID:$VERSION_ID:$(dpkg --print-architecture)" = ubuntu:26.04:amd64 ] ||
  { echo "Expected Ubuntu 26.04 amd64" >&2; exit 1; }
[ "$(id -u)" != 0 ] || { echo "Run as the guest's non-root test user" >&2; exit 1; }
[ ! -e /opt/Obsidian ] && [ ! -L /opt/Obsidian ] ||
  { echo "Refusing to overwrite /opt/Obsidian" >&2; exit 1; }

set -- install --no-install-recommends --no-upgrade --no-remove \
  ca-certificates curl dbus-daemon iproute2 util-linux xauth xvfb openbox xdotool \
  libgtk-3-0t64 libasound2t64 libnss3 libgbm1 libxss1 libnotify4 libsecret-1-0 \
  libxtst6 fonts-liberation
apt-get -s "$@"
[ "$action" = setup ] || exit 0
[ "${DISPOSABLE_TEST_VM:-}" = yes ] ||
  { echo "Use a throwaway guest and set DISPOSABLE_TEST_VM=yes" >&2; exit 1; }
[ -f /etc/apparmor.d/obsidian ] || { echo "Missing Ubuntu Obsidian profile" >&2; exit 1; }
sudo apt-get "$@"

work=$(mktemp -d)
trap 'rm -f -- "$work/obsidian.deb" "$work/app.tar"; rmdir -- "$work"' EXIT
curl -fLSs --proto '=https' --proto-redir '=https' \
  https://github.com/obsidianmd/obsidian-releases/releases/download/v1.15.1/obsidian_1.15.1_amd64.deb \
  -o "$work/obsidian.deb"
echo "f77b6dfc8c040214f2febad2b1b9b051b6a838a47b0f4fb90a31cfcb79b8fcec  $work/obsidian.deb" | sha256sum -c -
# Extract only the app. Keep the system profile and run Electron without setuid.
dpkg-deb --fsys-tarfile "$work/obsidian.deb" > "$work/app.tar"
sudo mkdir -m 0750 /opt/Obsidian
sudo tar -xf "$work/app.tar" --no-same-owner --no-same-permissions -C /opt/Obsidian --strip-components=3 ./opt/Obsidian
sudo chgrp -R "$(id -gn)" /opt/Obsidian
sudo chmod -R g+rX,o-rwx,u-s,g-s /opt/Obsidian
test -x /opt/Obsidian/obsidian
echo "8717095d19b174ce389aef4ccb587d6f4b672b63b6543e7730ea0e9fbc123a4f  /opt/Obsidian/obsidian" | sha256sum -c -
echo "42bf7f34782752f159d63c17ac6bac4ad01dd55709578f9879f76f8295abb2eb  /opt/Obsidian/resources/obsidian.asar" | sha256sum -c -
