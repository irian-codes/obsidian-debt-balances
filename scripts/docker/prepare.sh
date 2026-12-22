#!/bin/sh
# Runs inside a disposable Debian container. No project code or credentials here.
set -eu
test -f /.dockerenv && test "$(id -u)" = 0 || exit 1
export DEBIAN_FRONTEND=noninteractive
apt-get update -qq
apt-get install -y --no-install-recommends \
  ca-certificates curl dbus-daemon xauth xvfb xfwm4 xdotool fonts-liberation \
  libgtk-3-0 libasound2 libnss3 libgbm1 libxss1 libnotify4 libsecret-1-0 libxtst6 \
  libgs10- libgs10-common- libgs-common-
rm -rf /var/lib/apt/lists/*
curl -fsSL --proto '=https' --proto-redir '=https' \
  https://github.com/obsidianmd/obsidian-releases/releases/download/v1.15.1/obsidian_1.15.1_amd64.deb \
  -o /tmp/obsidian.deb
echo "f77b6dfc8c040214f2febad2b1b9b051b6a838a47b0f4fb90a31cfcb79b8fcec  /tmp/obsidian.deb" | sha256sum -c -
dpkg-deb -x /tmp/obsidian.deb /tmp/desktop
mv /tmp/desktop/opt/Obsidian /opt/
chmod u-s /opt/Obsidian/chrome-sandbox
rm -rf /tmp/desktop /tmp/obsidian.deb
if dpkg-query -W -f='${db:Status-Status}\n' libgs10 libgs10-common libgs-common 2>/dev/null | grep -qx installed; then
  echo "Unexpected Ghostscript libraries" >&2
  exit 1
fi
echo 'Desktop ready, no Ghostscript packages installed'
