const assert = require('node:assert/strict');
const fs = require('node:fs');
const { join } = require('node:path');
const test = require('node:test');
const { setTimeout: wait } = require('node:timers/promises');
const { desktop, ledger } = require('./obsidian.cjs');

test('external edits settle independently after five quiet seconds and respect claims', async t => {
  const { page, disk, sample, vault, open } = await desktop(t);
  await open('Elsewhere.md');
  const held = 'Debts/Claim.md';
  const insert = 'Debts/Created.md';
  const outside = 'Other.md';
  const overview = 'Debts/Debts.md';
  const claim = ledger('4.53', '200').replace('---\n', '---\nai_claimed_by: "test"\n');
  await page.evaluate(async pairs => {
    for (const [file, text] of pairs) await app.vault.create(file, text);
  }, [[held, claim], [insert, ledger('1.23', '100')], [outside, ledger('6.78', '100')],
    [overview, ledger('7.89', '100')]]);
  const write = data => fs.writeFileSync(join(vault, sample), data);
  write(ledger('12', '100'));
  await wait(2800);
  assert.match(disk(), /balance_cents: 100\n/);
  assert.match(disk(insert), /balance_cents: 100\n/);
  write(ledger('12.34', '100'));
  await wait(3300);
  assert.match(disk(), /balance_cents: 100\n/);
  assert.match(disk(insert), /balance_cents: 123\n/);
  assert.equal(disk(held), claim);
  fs.writeFileSync(join(vault, held), ledger('4.53', '200'));
  await wait(3000);
  assert.match(disk(), /balance_cents: 1234\n/);
  assert.match(disk(held), /balance_cents: 200\n/);
  await wait(3500);
  assert.match(disk(held), /balance_cents: 453\n/);
  assert.equal(disk(outside), ledger('6.78', '100'));
  assert.equal(disk(overview), ledger('7.89', '100'));
});

test('enabling or reloading the updater reconciles saved data', async t => {
  const { page, enter, state, exitTable, disk } = await desktop(t);
  await page.evaluate(async () => {
    await app.plugins.disablePlugin('debt-balances');
  });
  await enter();
  await page.keyboard.type('2.34');
  await exitTable();
  // Recovery reads the saved file. Native autosave can take longer than 1.7s.
  await page.evaluate(() => app.workspace.activeLeaf.view.save());
  assert.match(disk(), /Sample\s*\|\s*12\.34\s*\|/);
  assert.match(disk(), /balance_cents: 100\n/);
  await page.evaluate(async () => {
    await app.plugins.enablePlugin('debt-balances');
  });
  await wait(1700);
  assert.match(disk(), /balance_cents: 1234\n/);
  await enter();
  await page.keyboard.press('Backspace');
  await wait(2100);
  const held = await state();
  assert.equal(held.col, 2, JSON.stringify(held));
  assert.equal(held.balance, '1234');
  await exitTable();
  await wait(1400);
  assert.equal((await state()).balance, '1230');
});

test('a remote intermediate amount must not update the property before the quiet period', async t => {
  const { open, disk, sample, vault } = await desktop(t);
  await open('Elsewhere.md');
  const stale = value => ledger().replace('| Sample | 1 |', '| Sample | ' + value + ' |');
  fs.writeFileSync(join(vault, sample), stale('12'));
  await wait(2400);
  assert.equal(disk(), stale('12'));
  fs.writeFileSync(join(vault, sample), stale('12.34'));
  await wait(3600);
  assert.equal(disk(), stale('12.34'));
  await wait(3200);
  assert.match(disk(), /balance_cents: 1234\n/);
});

test('an earlier file change cannot interrupt a newly focused cell or overwrite it later', async t => {
  const { page, enter, state, disk, sample, vault, open } = await desktop(t);
  await open('Elsewhere.md');
  fs.writeFileSync(join(vault, sample), ledger('12', '100'));
  await wait(1400);
  await open(sample);
  await enter();
  // Let an existing deadline expire under focus, before the next keystroke.
  await wait(5100);
  const paused = await state();
  assert.equal(paused.col, 2, JSON.stringify(paused));
  assert.equal(paused.text, '12');
  assert.equal(paused.balance, '100');
  await page.keyboard.type('.35');
  await page.keyboard.press('Shift+Tab');
  await wait(950);
  assert.equal((await state()).balance, '1235');
  assert.equal((await state()).col, 1);
  await open('Elsewhere.md');
  await wait(2000);
  assert.match(disk(), /balance_cents: 1235\n/);
});

test('a saved stale ledger is reconciled on launch, with no external timer required', async t => {
  const { disk, state } = await desktop(t, { data: ledger('7.89', '100') });
  await wait(1000);
  assert.match(disk(), /balance_cents: 789\n/);
  assert.equal((await state()).balance, '789');
});

test('adding a row from disk to the open ledger still waits for the external quiet period', async t => {
  const { disk, sample, state, vault } = await desktop(t);
  const updated = ledger().replace('\n\nAfter table', '\n| 2026-12-02 | Second | 2 |\n\nAfter table');
  fs.writeFileSync(join(vault, sample), updated);
  await wait(2200);
  assert.equal((await state()).balance, '100');
  assert.equal(disk(), updated);
  await wait(4400);
  assert.equal((await state()).balance, '300');
  assert.equal(disk(), updated.replace('balance_cents: 100', 'balance_cents: 300'));
});
