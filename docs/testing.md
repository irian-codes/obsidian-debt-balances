# Testing and compatibility

## Local checks

With dependencies installed via `npm ci`, run `npm test` for the ledger parser, frontmatter edits and Power Tables hooks. Run `npm run build` to produce both folder layouts. The build checks that the npm and Obsidian versions agree.

## Desktop integration

For a headless server, use the [disposable Docker runner](desktop-docker.md). It stages dependencies, runs both test suites and removes its own desktop environment.

### Native Linux alternative

Use Linux with a non-root account, non-interactive sudo for network namespace setup, `unshare`, `setpriv`, `ip`, Xvfb, xauth, Openbox, xdotool and dbus-run-session. Supply a trusted Obsidian executable and a trusted Power Tables directory containing `main.js`, `manifest.json` and `styles.css`. The harness automatically enables these plugins in disposable profiles.

```sh
export OBSIDIAN_BIN=/opt/Obsidian/obsidian
export POWER_TABLES_DIR=/absolute/path/to/powertables
npm run test:desktop
```

To run one group, append `-- test/desktop/input.test.cjs` or `-- test/desktop/sync.test.cjs` to the npm command. Run from the repository root.

The harness gives Obsidian a temporary home, a synthetic vault and a virtual display. Only loopback is available in its network namespace. The app and tests run as the invoking user. Personal plugin settings are excluded. The Bases test saves a screenshot in `temp/desktop-balance.png`.

The suite exercises both layouts, rapid typing, long pauses, a real X11 minimize and restore, navigation, row commands, startup recovery and changes written directly to disk. Browser visibility is simulated separately. Use real devices to check Android lifecycle events and multi-device Sync.

## Android smoke test

Start with the [sample ledger](../README.md#try-a-ledger) in a test vault. Confirm the expected plugin versions on every connected device and let Sync finish.

1. Replace the lunch amount with `1255555555555`. Pause for six seconds, then append `.25`. Check that the caret and keyboard stay in place and every digit survives.
2. Replace the amount with `25` and tap the Concept cell. Keep that cell focused. Check the table total and Base both show **17.34** and the property shows **1734**.
3. Enter `12.` and go to the home screen without leaving the cell. On return check that the Base flags the ledger. Finish the amount as `12.34`, lock and unlock the phone, then check for **4.68** and **468**.
4. Delete the lunch row using Power Tables. Expect **−7.66**. Reinsert the original row below Balance with `20.00` and move to another cell. Expect **12.34** and **1234** again.

## Upgrade checks

- `src/main.js` identifies Live Preview cell focus through the table widget and uses a CodeMirror transaction to change only the property and formula result. Check focus, Undo, the Properties panel and autosave after Obsidian updates.
- `src/power-tables.js` temporarily wraps the loaded plugin’s `recalcFile` and, when available, `runPlan`. Replacing a whole formula row can destroy the active cell. Full recalculation waits for focus to leave the table. Retest row commands, `scheduleRecalc` and unloading after Power Tables updates.
- `src/ledger.js` validates transactions independently of the displayed formula. Only an unformatted numeric cache in a supported formula span can be patched directly.
- `src/frontmatter.js` preserves unrelated YAML and skips balance edits while either `ai_claimed_at` or `ai_claimed_by` is present. Removing a previously tracked ledger section clears its derived value.
