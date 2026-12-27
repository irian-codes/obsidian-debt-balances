# Moving from 0.1.x to native tables

Version 0.1.x requires a formula in the first **Balance** row. Version 0.2.0 counts every data row as a transaction. Upgrade the notes and plugin together on all devices. The plugin does no automatic format conversion.

## Prepare

1. Rehearse on a disposable vault first. Confirm the [desktop and Android checks](testing.md) with the intended Obsidian versions.
2. Finish Sync. Pause editing, other writers and older plugin instances on every device. Back up the ledgers, overview, templates, plugin folders and enabled-plugin list together outside the vault. Keep these private. Record each person’s balance and the net.
3. Check for other Power Tables use across the vault, including `class="ptb"`, `data-f=`, formulas, templates, commands and shortcuts. Resolve other uses before uninstalling. Check for outstanding note claims or Sync conflicts.
4. Copy just the individual Markdown ledgers into a new private directory outside the vault and Git checkout. Exclude the overview and templates. Use a single folder for each run. Keep an untouched backup separate from these working copies.

## Convert copies

From the repository root with Node.js and `npm ci`, set `copies` to the input directory and `output` to a new sibling path. Run the first command for a read-only check. Run the second when every file passes.

```sh
node scripts/migrate.cjs "$copies"
node scripts/migrate.cjs "$copies" --out "$output"
diff -ru "$copies" "$output"
```

The [converter](../scripts/migrate.cjs) checks all direct Markdown files before writing. It accepts a single `## Transactions` heading, explicit integer `balance_cents` and the standard three columns. It recognizes the leading undated **Balance** row with `=SUM(C:C)` or `=ROUND(SUM(C:C),2)`, plain or in the supported numeric Power Tables span. For styled headers, all three cells must use the original dark style and the Amount column must be right-aligned (for example, `---:`). The converter stops on mixed styles or an unsupported alignment so you can review the appearance before changing any notes. Plain headers keep their alignment. Already native ledgers pass through unchanged.

Check the diff privately. A successful conversion changes only the header markup and removes the formula row. All transaction lines, including blank rows, spacing and order, must match exactly. The converter checks the numeric formula cache when present, recomputes each balance from transactions, compares the net and reads back the new files. It never writes to the originals or reuses an existing output directory.

**Stop on any discrepancy.** Resolve stale totals, unknown formatting, invalid entries, claims or ambiguous headings in the source before taking fresh copies. If a write fails, treat the output as incomplete. Do not copy partial output into the vault.

## Roll out or restore

1. Recheck that the originals still match the input copies. With older clients inactive, disable Power Tables and the old Debt Balances version, apply the reviewed copies and update templates and instructions to the [native example](../README.md#try-a-ledger). Leave the Base and folder layout in place.
2. Install the [matching build](../README.md#build-and-install) and enable Debt Balances 0.2.0. Let one device sync fully before checking each remaining device. Confirm plugin files and enabled lists on each device. Sync settings may exclude them.
3. Verify the transaction history, each property, the overview net and the absence of unexpected review flags. Compare the appearance in Live Preview and Reading view. The stylesheet uses the original colors for three-column tables with a right-aligned final column in notes displaying the balance property.
4. Uninstall Power Tables when all checks pass and no other uses remain. Keep the paired backup. For rollback, stop writers again, preserve any newer transactions separately, restore the original ledgers, templates, plugin files and enabled list together, then reconcile any new entries and compare balances before resuming edits.
