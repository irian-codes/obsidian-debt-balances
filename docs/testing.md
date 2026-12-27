# Testing and compatibility

## Local checks

With dependencies installed via `npm ci`, run `npm test` for the ledger parser, frontmatter edits and offline migration. Run `npm run build` to produce both folder layouts. The build checks that the package and plugin manifest versions agree.

## Desktop integration

For a headless server, use the [disposable Docker runner](desktop-docker.md). It stages dependencies, runs both test suites and removes its own desktop environment.

### Native Linux alternative

Use Linux with a non-root account, non-interactive sudo for network namespace setup, `unshare`, `setpriv`, `ip`, Xvfb, xauth, Openbox, xdotool and dbus-run-session. Supply a trusted Obsidian executable. The harness enables Debt Balances in disposable profiles.

```sh
export OBSIDIAN_BIN=/opt/Obsidian/obsidian
npm run test:desktop
```

To run one group, append `-- test/desktop/input.test.cjs` or `-- test/desktop/sync.test.cjs` to the npm command. Run from the repository root.

The harness gives Obsidian a temporary home, a synthetic vault and a virtual display. Only loopback is available in its network namespace. The app and tests run as the invoking user. Personal plugin settings are excluded. The Bases test saves a screenshot in `temp/desktop-balance.png`.

The suite exercises both layouts, rapid typing, long pauses, a real X11 minimize and restore, navigation, native row commands, Undo, table deletion, validation notices, a new blank ledger, startup recovery and changes written directly to disk. Browser visibility is simulated separately. Use real devices to check Android lifecycle events and multi-device Sync.

## Android smoke test

Start with the [sample ledger](../README.md#try-a-ledger) in a test vault. Confirm the expected plugin versions on every connected device and let Sync finish.

1. Replace the lunch amount with `1255555555555`. Pause for six seconds, then append `.25`. Check that the caret and keyboard stay in place and every digit survives.
2. Replace the amount with `25` and tap the Concept cell. Keep that cell focused. Check the Base shows **17.34** and the property shows **1734**.
3. Enter `12.` and go to the home screen without leaving the cell. On return check that the Base flags the ledger. Finish the amount as `12.34`, lock and unlock the phone, then check for **4.68** and **468**.
4. Insert a blank row using the native table controls. Leave it blank and confirm the balance holds. Fill just the date, then leave the table. Expect **Check ledger** and a notice identifying the row. Complete it with a concept and `-4.68` to settle the ledger.
5. Finish a new row and switch directly to another note. Check that the balance updates without a missing-amount warning. Repeat with an incomplete amount such as `12.` and check for a single invalid-amount notice. Correct the amount.
6. On a disposable copy, delete every transaction using the native row menu. Keep the header and separator and verify zero. Delete the table itself and check for **Check ledger**. Use Undo or restore the copy. Never remove real transactions to perform this test.

## Upgrade checks

- `src/main.js` identifies Live Preview cell focus through the table widget and uses a CodeMirror transaction to change only the property. Native row commands can skip input events. Check cell focus, Undo, the Properties panel, autosave and table commands after Obsidian updates.
- `src/ledger.js` validates the table and calculates signed cents. Confirm the first row counts and partial rows invalidate the balance. The plugin never rewrites table content.
- `src/frontmatter.js` preserves unrelated YAML and skips balance edits while either `ai_claimed_at` or `ai_claimed_by` is present. Removing a previously tracked ledger section clears its derived value.
- Before a format upgrade, rehearse the [offline migration](migration.md) on fresh copies and compare the results before touching the originals.
