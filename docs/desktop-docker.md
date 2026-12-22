# Desktop tests on a headless Linux machine

Run Obsidian, the plugin and Power Tables in a disposable Docker container. The host needs neither KVM nor a desktop session. The runner does not install host packages or start a Sync client.

## Requirements

- Linux x86-64, Bash, GNU tar, coreutils, curl, Git, Node.js 26 and npm. The host stages the locked npm packages using `npm ci --ignore-scripts` in a temporary directory.
- A local Docker Engine with user namespaces available to sandboxed Chromium, seccomp filtering and memory limits. The tested host used Ubuntu 26.04, Docker 29.10.1 and AppArmor. Run as a non-root user with local Docker access or permission to run `sudo -n docker`. Use a trusted checkout. Docker daemon access is privileged.
- Allow a few GB of free disk and room for up to 1.5 GiB of test memory. The preparation step needs access to Docker Hub, Debian mirrors, the npm registry and GitHub. Debian packages follow Bookworm updates. The Node image, npm lockfile, Obsidian artifact, Power Tables files and Moby profile are pinned.
- Supply a trusted **Power Tables 1.60.0** fixture. Copy only `main.js`, `manifest.json` and `styles.css` to a separate directory outside the checkout. The runner checks all three hashes before starting setup. A real vault, user settings and Obsidian credentials are unnecessary.

## Run

From the checkout root, set the path to your fixture and launch the helper. It works from a clean checkout.

```sh
export POWER_TABLES_DIR=/absolute/path/to/powertables
git rev-parse HEAD
scripts/desktop-docker.sh
```

For one group, pass `test/desktop/input.test.cjs` or `test/desktop/sync.test.cjs` as an argument. Each invocation prepares a fresh image, runs the unit suite, builds both plugin layouts, prints their SHA-256 hashes, then runs the selected desktop tests. A full run includes 17 unit tests and 14 desktop scenarios at version 0.1.4. Check the exit status and both test summaries. The split-screen screenshot stays in temporary storage and disappears on exit.

After the final summary, XFCE may print `Name org.xfce.Xfconf lost on the message dbus, exiting` as its private D-Bus session closes. This occurred during teardown on a passing run. Investigate any earlier disconnect, failed test, nonzero exit or cleanup failure.

## What runs where

1. [The host helper](../scripts/desktop-docker.sh) verifies the fixture, prepares the container profile and stages npm dependencies. It obtains the official Node 26.15.0 Bookworm slim image by amd64 digest.
2. [The setup container](../scripts/docker/prepare.sh) installs Xvfb, Xauth, XFCE’s window manager, xdotool, D-Bus, fonts and Electron dependencies. It verifies the SHA-256 of the [Obsidian 1.15.1 Debian package](https://github.com/obsidianmd/obsidian-releases/releases/tag/v1.15.1) before extraction. It receives only the preparation script. No project code or plugins run during this online step.
3. [The offline test container](../scripts/docker/test.sh) receives an archive of explicit test inputs over stdin. It runs as a non-root user with all capabilities dropped, no new privileges, a read-only root filesystem, a temporary writable workspace and loopback networking only. There are no host directory binds, Docker socket mounts or published ports. The limits are two CPUs, 1.5 GiB RAM and 256 processes.
4. Xvfb provides a 1600×1000 display at 24-bit depth with TCP disabled. A private D-Bus session starts `xfwm4` without compositing. [The desktop harness](../test/desktop/obsidian.cjs) creates a synthetic vault and home per test. Playwright connects to an ephemeral loopback debugging port and disables focus emulation. The minimize test exercises real X11 events.

## Why these choices matter

- Openbox can bring in Ghostscript through its rendering libraries. The helper excludes `libgs10`, `libgs10-common` and `libgs-common` and checks their status. JWM failed the focus assertion after minimize. XFCE passed the same test.
- Docker’s default syscall filter blocked Chromium’s own namespace sandbox. [The profile generator](../scripts/docker/profile.cjs) verifies a [pinned Moby default profile](https://github.com/moby/profiles/blob/4b8214fc4971e06172938a1f1554ccff6647ee80/seccomp/default.json) and adds specific namespace flag combinations and `chroot` for the offline test container. The kernel still enforces capabilities. Keep Electron sandboxing and the host’s AppArmor policy enabled.
- Treat a hash mismatch as a stop condition. Review the upstream change and rerun the full suite before changing a pin. If namespace creation fails, use a compatible test machine. Avoid privileged mode, unconfined profiles and disabling Chromium sandboxing.
- The tests simulate incoming file changes locally. Follow the [device checklist](testing.md#android-smoke-test) separately for Android and multi-device behavior.

## Cleanup and recovery

The helper prints a unique run name, then the temporary image ID. On exit it removes its own containers, test image and temporary workspace. It removes the pinned base reference only if it pulled it. Existing npm caches and pre-existing base images stay in place.

After a machine failure or forced termination, use the exact run name printed by the helper. Inspect the matching objects first.

```sh
docker container inspect "$run" "$run-setup"
docker image ls --no-trunc --filter "label=debt-balances.run=$run"
```

Either container may already be gone. Confirm ownership and wait for any active run to finish. Remove only matching stopped containers with `docker rm` and their exact temporary image ID with `docker image rm --no-prune`. Leave shared or uncertain images alone. Never use global Docker pruning, host APT cleanup or broad temporary-directory deletion for this workflow.
