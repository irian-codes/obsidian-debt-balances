# Debt Balances

Keep one Markdown ledger per person. Debt Balances sums transactions in integer cents and updates the note’s `balance_cents` property when you leave an edited cell in Live Preview. You can pause mid-number and keep typing.

## Plugin integrations

**Debt Balances works on its own.** Add either or both integrations depending on where you want to see the balance.

| Plugin | What it adds |
| --- | --- |
| [**Power Tables**](https://github.com/obsidian-power-plugins/obsidian-power-tables) (community) | Displays a live **Balance** total inside each ledger and provides commands to insert and delete rows. Debt Balances updates the total without interrupting the next cell you edit. |
| **Bases** (Obsidian core) | Uses `balance_cents` to show each person’s balance and the combined net in the [example overview](examples/Debts.base). |

## Try a ledger

Create `Debts/Sample.md` for the flat layout or `Debts/Contacts/Sample.md` for the contacts layout. Paste this example in Source mode. It includes a Power Tables formula.

```markdown
## Transactions

| Date | Concept | Amount (€) |
| --- | --- | ---: |
| | Balance | <span class="ptb" data-f="=ROUND(SUM(C:C),2)">12.34</span> |
| 2026-12-01 | Lunch | 20.00 |
| 2026-12-02 | Repayment | -7.66 |
```

**Without Power Tables**, use this plain Markdown version of the required **Balance** row instead. The formula stays visible as text. Read the calculated balance in the note’s properties or in Bases.

```markdown
| | Balance | =ROUND(SUM(C:C),2) |
```

Switch to Live Preview. The `balance_cents` property starts at **1234**. Change `20.00` to `25` and move to the next cell. The property becomes **1734**. With Power Tables enabled, the displayed total also changes from **€12.34** to **€17.34**.

- Use one `## Transactions` section. Keep the column names, order and first **Balance** row as shown. The shorter `=SUM(C:C)` formula also works.
- Each transaction needs a valid `YYYY-MM-DD` date, a concept and a signed or unsigned amount. Use a decimal point and up to two fractional digits. Entirely blank rows are ignored.
- An incomplete transaction such as `12.` sets the property to `null`. The example Base flags **Check ledger** and **Check ledgers**. Treat the displayed formula result as provisional until the row is valid.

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
3. Reload Obsidian and enable **Debt Balances** under Community plugins. Enable any [optional integrations](#plugin-integrations) you want to use. Keep plugin versions consistent across devices.
4. For the overview, copy [the example Base](examples/Debts.base) to `Debts/Debts.base`. For the contacts layout change its folder filter to `file.folder == "Debts/Contacts"`. Open the Base directly or embed it with `![[Debts/Debts.base]]`.

## When balances update

Local edits commit when you leave a Live Preview cell. Minimizing or locking the device also triggers an update when Obsidian receives the background event. If the OS suspends the app, saved changes can be reconciled on return or startup.

File changes from Sync, Source mode or other editors wait for five quiet seconds per file. A focused table cell defers the update even after that delay. This cannot prevent another device from changing the same note through Sync.

The plugin targets Obsidian 1.10.0 or later. Integration tests use Obsidian 1.15.1 and Power Tables 1.60.0. Use the [disposable Docker runner](docs/desktop-docker.md) for a headless Linux host. See [testing and compatibility](docs/testing.md) for native Linux tests, Android checks and upgrade risks.

## License

[MIT](LICENSE). The build copies the installed YAML library’s license into both distributions and includes its notice in each bundle.
