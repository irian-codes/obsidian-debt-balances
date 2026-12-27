# Debt Balances

Keep one native Obsidian table per person. Debt Balances sums transactions in integer cents and updates the note’s `balance_cents` property when you leave an edited cell in Live Preview. You can pause mid-number and keep typing. The optional **Bases** core plugin shows each person’s balance and the net in an [overview](examples/Debts.base).

**Upgrading from 0.1.x?** Follow the [migration guide](docs/migration.md) before enabling 0.2.0. The plugin now reads transactions from the first row. Remove the old **Balance** formula row and retire Power Tables in a coordinated upgrade across devices. Mixing formats and versions can set balances to `null`.

## Try a ledger

Create `Debts/Sample.md` for the flat layout or `Debts/Contacts/Sample.md` for the contacts layout. Paste this example in Source mode.

```markdown
## Transactions

| Date | Concept | Amount (€) |
| --- | --- | ---: |
| 2026-12-01 | Lunch | 20.00 |
| 2026-12-02 | Repayment | -7.66 |
```

Switch to Live Preview. The `balance_cents` property starts at **1234**. Change `20.00` to `25` and move to the next cell. The property becomes **1734** and the overview shows **17.34**. Insert rows with Obsidian’s native table controls.

- Use one `## Transactions` section. Keep the column names and order shown above. The first row below the separator is a transaction.
- Each entry needs a valid `YYYY-MM-DD` date, a concept and a signed or unsigned amount. Use a decimal point and up to two fractional digits. To preserve history, add a reversing entry for a cancellation or adjustment.
- A table with just the header and separator has a zero balance. Fully blank rows are ignored. Transactions that cancel each other also give zero.
- An incomplete entry such as `12.`, a broken table or a missing table in a tracked note sets the property to `null`. The example Base shows **Check ledger** and **Check ledgers**. A brief notice after editing identifies the problem and, when possible, the row. Count from the first data row, including blanks. Keep standalone dates inside transaction rows or under a separate level-two heading. Correct the entry to restore the balance.

## Build and install

Use Node.js with npm (tested on Node 26). From a checkout of this repository, run the following commands.

```sh
npm ci
npm test
npm run build
```

Choose **one** build. Both use the same plugin ID and scan only direct children of the indicated folder.

| Output | Notes included |
| --- | --- |
| `dist/test-a/` | `Debts/*.md` except `Debts/Debts.md` |
| `dist/personal/` | `Debts/Contacts/*.md` |

1. Back up the vault or start with a test vault. Enabling the plugin recalculates existing ledgers.
2. Copy `main.js`, `manifest.json`, `styles.css` and `LICENSE-yaml` from the chosen output into `.obsidian/plugins/debt-balances/` in that vault.
3. Reload Obsidian and enable **Debt Balances** under Community plugins. Keep versions consistent across devices.
4. For the overview, enable **Bases** and copy [the example Base](examples/Debts.base) to `Debts/Debts.base`. For the contacts layout change its folder filter to `file.folder == "Debts/Contacts"`. Open the Base directly or embed it with `![[Debts/Debts.base]]`.

## When balances update

Local edits commit when you leave a Live Preview cell. Minimizing or locking the device also triggers an update when Obsidian receives the background event. If the OS suspends the app, saved changes can be reconciled on return or startup.

File changes from Sync, Source mode or other editors wait for five quiet seconds per file. A focused table cell defers the update even after that delay. This cannot prevent another device from changing the same note through Sync.

The plugin targets Obsidian 1.10.0 or later. Integration tests use Obsidian 1.16.2. Use the [disposable Docker runner](docs/desktop-docker.md) for a headless Linux host. See [testing and compatibility](docs/testing.md) for native Linux tests, Android checks and upgrade risks.

## License

[MIT](LICENSE). The build copies the installed YAML library’s license into both distributions and includes its notice in each bundle.
