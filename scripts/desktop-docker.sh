#!/usr/bin/env bash
# No checkout bind mounts, Docker socket in the guest, privileged mode or host GUI.
set -euo pipefail
: "${POWER_TABLES_DIR:?Set POWER_TABLES_DIR to a verified Power Tables 1.60.0 directory}"
fixture=$(realpath "$POWER_TABLES_DIR")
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
mkdir "$work/powertables"
cp "$fixture"/{manifest.json,main.js,styles.css} "$work/powertables/"
(cd "$work/powertables" && sha256sum -c - <<'HASHES'
8c77f4683e902cdeca8d83d77f6e523d24045fb4bab1f527110182fae9ddfa65  main.js
773dbd55627d24fd5efc6ef0348501754109101552391c04eb4f211920e22f38  manifest.json
d16500f1d8fcd54ca1d498ad758c76e49cd0eaa99a0b9e110848bd93e75cb1d5  styles.css
HASHES
)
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
tar -cf - scripts/build.cjs src/*.js test/*.test.cjs test/desktop/*.cjs \
  examples/Debts.base manifest.json styles.css -C "$work" node_modules powertables package.json |
  engine run --rm --name "$run" --init -i --network=none --user=node --cap-drop=ALL \
    --security-opt=no-new-privileges --security-opt "seccomp=$work/profile.json" \
    --pids-limit=256 --memory=1536m --cpus=2 --read-only --tmpfs /tmp:exec,size=512m \
    --shm-size=256m "$image" sh -ec "$(cat scripts/docker/test.sh)" test "$@"
