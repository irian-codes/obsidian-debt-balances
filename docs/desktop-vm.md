# Reproduce the Linux desktop tests

Unit tests and builds only need Node.js and npm. Reserve this environment for the desktop tests. Use a fresh, disposable **Ubuntu 26.04 amd64 VM** with a normal user, a private primary group, sudo, AppArmor and a working user namespace policy. Keep production credentials, real vaults, shared home directories and host sockets out of the guest. The desktop stack pulls in Ghostscript through Openbox. Review the current [Ubuntu advisory](https://ubuntu.com/security/CVE-2026-111497) before provisioning.

## Prepare the guest

1. Start with a clean snapshot. Supply Git and Node 26 with npm (tested with Node 26.15.0). Clone the repository inside the guest. Record the commit with `git rev-parse HEAD`. Use a trusted package mirror and refresh its indexes in the guest.
2. Run the plan below and inspect the full dependency list. The [helper](../scripts/desktop-vm.sh) specifies the direct packages, including Xvfb, Xauth, Openbox, xdotool, D-Bus, fonts, GTK and Electron libraries. APT resolves transitive dependencies for the guest. Stop if the plan requires unrelated changes.
3. Run setup only in the disposable guest. It downloads the official [Obsidian 1.15.1 release](https://github.com/obsidianmd/obsidian-releases/releases/tag/v1.15.1), checks the amd64 Debian archive SHA-256 and extracts only the app under `/opt/Obsidian`. It checks the executable and application bundle against the tested files and removes the download. The plugin declares 1.10.0 as its minimum. These integration checks target 1.15.1.

```sh
sudo apt-get update
scripts/desktop-vm.sh plan
DISPOSABLE_TEST_VM=yes scripts/desktop-vm.sh setup
npm ci
npm test
npm run build
```

Obsidian must run as the test user with its Chromium sandbox. Ubuntu supplies an AppArmor profile for the exact path `/opt/Obsidian/obsidian`. If Electron cannot create a user namespace, check that the profile is loaded and that the path is correct. Keep host policy and sandbox protections enabled. If npm reports a blocked esbuild postinstall, check whether the locked platform binary already works with `npm run build` before changing anything.

## Run the tests

Obtain **Power Tables 1.60.0** from a trusted distribution or a previously verified fixture. Supply just the three plugin files in a dedicated directory. These are the SHA-256 values of the tested copy. Investigate differences before enabling executable code.

```sh
export POWER_TABLES_DIR="$HOME/fixtures/powertables"
(cd "$POWER_TABLES_DIR" && sha256sum -c - <<'HASHES'
8c77f4683e902cdeca8d83d77f6e523d24045fb4bab1f527110182fae9ddfa65  main.js
773dbd55627d24fd5efc6ef0348501754109101552391c04eb4f211920e22f38  manifest.json
d16500f1d8fcd54ca1d498ad758c76e49cd0eaa99a0b9e110848bd93e75cb1d5  styles.css
HASHES
)
```

Disconnect the guest network after setup. Run from the checkout root. The harness uses non-interactive sudo for namespace setup. Use a guest with that capability or a valid cached sudo session in the same terminal.

```sh
sudo -v
npm run test:desktop
```

The [runner](../scripts/desktop.sh) uses `unshare --net`, enables loopback and drops privileges with `setpriv`. It starts Xvfb on a free display at 1600×1000×24 with TCP disabled, a private D-Bus session and Openbox. The window manager and xdotool exercise real minimize and restore events. Playwright connects to the app’s ephemeral loopback debugging port and disables focus emulation. No browser download is needed.

[Each test](../test/desktop/obsidian.cjs) creates a temporary home and a synthetic vault, enables Live Preview and trusts only the supplied plugins in that profile. The tests use generated notes, two folder layouts and the example Base. External edits are simulated on disk. No Sync account is needed. See [testing](testing.md) for running one file at a time on short-lived runners, Android checks and retest criteria.

## Clean up

1. Preserve the commit, package versions, test results and any useful synthetic screenshot from `temp/desktop-balance.png`. Save source changes outside the guest before discarding it.
2. Tests normally close Obsidian and remove their temporary profiles. After failures, collect only relevant evidence. Shut down and discard the dedicated guest and its writable disk or revert to the pre-test snapshot. This also removes stale sockets, package caches and test dependencies. Do not reuse the snapshot with the GUI stack installed.
3. If recovering a previous shared installation, inspect APT history and the original install logs. Compare exact versions, manual marks, reverse dependencies, active processes and independent service use. Simulate `apt-get -s purge` with an explicit reviewed list of newly installed packages. Stop on any unexpected change. Preserve pre-existing packages, restore only proven flag changes and avoid global autoremove. Check ownership before removing an extracted app or test directory. Verify package status, `dpkg --audit` and services afterward.

A disposable VM keeps the existing network namespace and desktop sandbox behavior. A container would require separate validation of namespace permissions, AppArmor and Electron confinement. Avoid privileged containers on shared hosts.
