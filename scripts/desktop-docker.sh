#!/usr/bin/env bash
# No checkout bind mounts, Docker socket in the guest, privileged mode or host GUI.
set -euo pipefail
cd "$(dirname "$0")/.."
[[ $(uname -sm) == 'Linux x86_64' && $EUID != 0 ]] || exit 1
docker_cmd=(docker)
if ! docker info >/dev/null 2>&1; then docker_cmd=(sudo -n docker); fi
engine() { "${docker_cmd[@]}" "$@"; }
engine info >/dev/null
base='node:26.15.0-bookworm-slim@sha256:da84d761a68a1237f1305159c7230fb84b9b8f9c1ad14b59be8042c853902a40'
work=$(mktemp -d)
run="debt-balances-$(cat /proc/sys/kernel/random/uuid)"
stage=
image=
pulled=
cleanup() {
  local result=$?
  trap - EXIT
  set +e
  if engine container inspect "$run" >/dev/null 2>&1; then engine rm -f "$run" || result=1; fi
  if [[ -n $stage ]]; then engine rm -f "$stage" || result=1; fi
  if [[ -n $image ]]; then engine image rm --no-prune "$image" || result=1; fi
  if [[ -n $pulled ]]; then engine image rm --no-prune "$base" || result=1; fi
  rm -rf -- "$work"
  exit "$result"
}
trap cleanup EXIT
trap 'exit 130' INT TERM HUP
echo "Test run: $run"
curl -fsSL --proto '=https' --proto-redir '=https' \
  https://raw.githubusercontent.com/moby/profiles/4b8214fc4971e06172938a1f1554ccff6647ee80/seccomp/default.json |
  node scripts/docker/profile.cjs > "$work/profile.json"
cp package.json package-lock.json "$work/"
(cd "$work" && npm ci --no-fund --no-audit --ignore-scripts)
if ! engine image inspect "$base" >/dev/null 2>&1; then
  engine pull "$base"
  pulled=yes
fi
stage=$(engine create --name "$run-setup" --memory=1g --cpus=1 --pids-limit=128 \
  "$base" sh /prepare.sh)
engine cp scripts/docker/prepare.sh "$stage:/prepare.sh"
echo "Preparing desktop in $run-setup"
engine start -a "$stage" > "$work/prepare.log" 2>&1 || { tail -30 "$work/prepare.log" >&2; exit 1; }
tail -2 "$work/prepare.log"
image=$(engine commit --change "LABEL debt-balances.run=$run" "$stage")
echo "Temporary image: $image"
engine rm "$stage"
stage=
tar -cf - scripts/build.cjs scripts/migrate.cjs src/*.js test/*.test.cjs test/desktop/*.cjs \
  examples/Debts.base manifest.json styles.css -C "$work" node_modules package.json |
  engine run --rm --name "$run" --init -i --network=none --user=node --cap-drop=ALL \
    --security-opt=no-new-privileges --security-opt "seccomp=$work/profile.json" \
    --pids-limit=256 --memory=1536m --cpus=2 --read-only --tmpfs /tmp:exec,size=512m \
    --shm-size=256m "$image" sh -ec "$(cat scripts/docker/test.sh)" test "$@"
