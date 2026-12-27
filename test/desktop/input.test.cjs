const assert = require('node:assert/strict');
const test = require('node:test');
const { setTimeout: wait } = require('node:timers/promises');
const { desktop, ledger } = require('./obsidian.cjs');

test('typing, pausing and moving to the next cell do not drop focus', async t => {
  const { page, enter, state, exitTable, disk } = await desktop(t);
  await enter();
  const digits = '1255555555555';
  await page.keyboard.type(digits.slice(1), { delay: 20 });
  // Longer than the external quiet period.
  await wait(6200);
  const paused = await state();
  assert.equal(paused.col, 2, JSON.stringify(paused));
  assert.equal(paused.text, digits);
  assert.equal(paused.balance, '100');
  assert.match(disk(), /balance_cents: 100\n/);
  await page.keyboard.type('.25', { delay: 50 });
  await page.keyboard.press('Shift+Tab');
  await wait(900);
  const moved = await state();
  assert.equal(moved.col, 1, JSON.stringify(moved));
  assert.equal(moved.balance, digits + '25');
  await exitTable();
  await wait(1600);
  assert.match(disk(), new RegExp('balance_cents: ' + digits + '25\\n'));
});

test('minimize commits incomplete and complete amounts without a deliberate exit', async t => {
  const { page, enter, state, disk, x } = await desktop(t);
  await enter();
  const window = x('getactivewindow');
  assert.match(x('getwindowname', window), /Sample - Synthetic/);
  for (const [digits, expected] of [['2.', 'null'], ['34', '1234']]) {
    await page.keyboard.type(digits, { delay: 25 });
    assert.equal((await state()).col, 2);
    x('windowminimize', '--sync', window);
    await wait(1250);
    const background = await state();
    assert.equal(background.focused, false);
    assert.equal(background.balance, expected, JSON.stringify(background));
    assert.equal(await page.locator('.metadata-input-number').inputValue(), expected === 'null' ? '' : expected);
    assert.match(disk(), new RegExp('balance_cents: ' + expected + '\\n'));
    x('windowactivate', '--sync', window);
    await wait(900);
    const restored = await state();
    assert.ok(restored.focused);
    assert.equal(restored.col, 2, JSON.stringify(restored));
    assert.equal(restored.balance, expected);
  }
});

test('switching directly to another file saves the completed transaction', async t => {
  const { page, enter, disk, open, sample, state } = await desktop(t);
  await enter();
  await page.keyboard.type('2.34', { delay: 20 });
  await open('Elsewhere.md');
  await wait(1800);
  assert.match(disk(), /balance_cents: 1234\n/);
  assert.match(disk(), /Sample\s*\|\s*12\.34\s*\|/);
  assert.equal(disk('Elsewhere.md'), '# Outside the ledger\n');
  await open(sample);
  await wait(800);
  assert.equal((await state()).balance, '1234');
});

test('multiple cell edits, deletion and an incomplete amount in the contacts layout', async t => {
  const { page, enter, state, exitTable, disk } = await desktop(t, {
    build: 'dist/personal', folder: 'Debts/Contacts',
  });
  await enter();
  await page.keyboard.press('Backspace');
  await page.keyboard.type('-4.', { delay: 80 });
  await wait(1400);
  assert.equal((await state()).col, 2);
  assert.equal((await state()).balance, '100');
  await page.keyboard.press('Shift+Tab');
  await wait(500);
  assert.equal((await state()).balance, 'null');
  assert.equal((await state()).col, 1);
  await page.keyboard.press('Tab');
  await page.keyboard.press('End');
  await page.keyboard.type('25');
  await exitTable();
  await wait(1500);
  assert.equal((await state()).balance, '-425');
  assert.match(disk(), /balance_cents: -425\n/);
});

test('the example Base updates beside the editor, including null balances', async t => {
  const { page, enter, state } = await desktop(t);
  const base = require('node:fs').readFileSync(__dirname + '/../../examples/Debts.base', 'utf8');
  await page.evaluate(async data => {
    const file = await app.vault.create('Debts/Debts.base', data);
    await app.workspace.getLeaf('split').openFile(file);
  }, base);
  const checkBase = async (value, net) => {
    await page.waitForFunction(([value, net]) => {
      const text = document.querySelector('.bases-view')?.innerText;
      return text?.includes('Sample\n' + value + '\n') && text.endsWith('Net balance\n' + net);
    }, [value, net], { timeout: 3500 });
  };
  await checkBase('1', '1');
  await enter();
  await page.keyboard.type('2.34', { delay: 20 });
  await page.keyboard.press('Shift+Tab');
  await checkBase('12.34', '12.34');
  assert.equal(await page.locator('.metadata-input-number').inputValue(), '1234');
  await page.screenshot({ path: 'temp/desktop-balance.png' });
  assert.equal((await state()).col, 1);
  await page.keyboard.press('Tab');
  await page.keyboard.press('End');
  await page.keyboard.press('Backspace');
  await page.keyboard.press('Backspace');
  await page.keyboard.press('Shift+Tab');
  await checkBase('Check ledger', 'Check ledgers');
  assert.equal((await state()).col, 1);
});

test('clicking between amounts on a long ledger keeps repeated input and other rows intact', async t => {
  // 300 synthetic movements approximate a larger-than-average contact.
  const rows = Array.from({ length: 298 }, (_, i) =>
    '| 2026-11-28 | Test ' + i + ' | ' + (i % 2 ? '-' : '') + '0.10 |').join('\n');
  const data = ledger('1', '300')
    .replace('\n\nAfter table', '\n| 2026-12-01 | Next | 2 |\n' + rows + '\n\nAfter table');
  const { page, enter, state, disk } = await desktop(t, { data });
  await enter();
  await page.keyboard.type('2.34', { delay: 20 });
  await wait(1000);
  await enter(2, 1);
  await page.keyboard.type('5', { delay: 20 });
  await wait(1500);
  const moved = await state();
  assert.equal(moved.row, 1, JSON.stringify(moved));
  assert.equal(moved.text, '25');
  assert.equal(moved.balance, '1434');
  await page.keyboard.type('.05');
  await page.keyboard.press('Shift+Tab');
  await wait(1300);
  assert.equal((await state()).balance, '3739');
  assert.equal((await state()).col, 1);
  assert.equal(disk().match(/Test \d+/g)?.length, 298);
});

test('background visibility alone commits a cell and returning does not discard further edits', async t => {
  const { page, enter, state, disk } = await desktop(t);
  await enter();
  await page.keyboard.type('2.3', { delay: 25 });
  // Synthetic browser signal only. Real Android lifecycle delivery needs phone QA.
  await page.evaluate(() => {
    Object.defineProperty(document, 'hidden', { configurable: true, value: true });
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await wait(1000);
  assert.match(disk(), /balance_cents: 1230\n/);
  await page.evaluate(() => {
    delete document.hidden;
    document.dispatchEvent(new Event('visibilitychange'));
  });
  assert.equal((await state()).col, 2);
  await page.keyboard.type('4');
  await page.keyboard.press('Shift+Tab');
  await wait(800);
  assert.equal((await state()).balance, '1234');
  assert.equal((await state()).col, 1);
});

test('native row commands keep the first transaction, empty table and missing table distinct', async t => {
  const data = ledger('1', '300').replace('\n\nAfter table', '\n| 2026-12-02 | Second | 2 |\n\nAfter table');
  const { page, enter, state, disk } = await desktop(t, { data });
  const command = async id => assert.ok(await page.evaluate(id => app.commands.executeCommandById(id), id));
  const balance = async expected => {
    await page.waitForFunction(value => app.workspace.activeLeaf.view.editor.getValue()
      .includes('balance_cents: ' + value + '\n'), expected, { timeout: 2500 });
    assert.equal((await state()).balance, expected);
  };
  const headers = page.locator('.markdown-source-view table th');
  assert.deepEqual(await headers.allTextContents(), ['Date', 'Concept', 'Amount (€)']);
  assert.equal(await headers.last().evaluate(el => getComputedStyle(el).backgroundColor), 'rgb(55, 65, 81)');
  await enter();
  await command('editor:table-row-delete');
  await balance('200');
  await page.keyboard.press('Control+z');
  await balance('300');
  await enter();
  await command('editor:table-row-delete');
  await balance('200');
  await enter();
  await command('editor:table-row-delete');
  await balance('0');
  await command('editor:table-row-after');
  await enter(0);
  await page.keyboard.type('2026-12-03');
  await page.keyboard.press('Tab');
  await page.keyboard.type('Adjustment');
  await page.keyboard.press('Tab');
  await page.keyboard.type('-3.45');
  await page.keyboard.press('Shift+Tab');
  await balance('-345');
  assert.equal((await state()).col, 1);
  assert.equal(await page.locator('.notice').filter({ hasText: 'Debt Balances' }).count(), 0);
  await command('editor:table-delete');
  await balance('null');
  await page.locator('.notice').filter({ hasText: 'Transactions table not found' }).waitFor();
  await wait(800);
  assert.match(disk(), /balance_cents: null\n/);
  assert.doesNotMatch(disk(), /Amount|Adjustment/);
});

test('one actionable notice on table exit, then a correction clears the error', async t => {
  const { page, enter, state, exitTable, disk } = await desktop(t);
  const notices = page.locator('.notice').filter({ hasText: 'Row 1 has an invalid amount' });
  await enter();
  await page.keyboard.type('2.');
  await page.keyboard.press('Shift+Tab');
  await wait(400);
  assert.equal((await state()).balance, 'null');
  assert.equal(await notices.count(), 0);
  await exitTable();
  await notices.first().waitFor();
  await enter();
  await page.keyboard.type('x');
  await exitTable();
  await wait(350);
  assert.equal(await notices.count(), 1);
  await enter();
  await page.keyboard.press('Backspace');
  await page.keyboard.type('34');
  await exitTable();
  await wait(900);
  assert.equal((await state()).balance, '1234');
  assert.match(disk(), /balance_cents: 1234\n/);
});

test('a new native ledger with one blank row starts at zero and accepts an offsetting pair', async t => {
  const data = ledger().slice(ledger().indexOf('# Sample')).replace('| 2026-12-01 | Sample | 1 |', '| | | |');
  const { page, enter, state, exitTable, disk } = await desktop(t, { data });
  await enter(0);
  assert.equal((await state()).balance, '0');
  for (const [concept, amount, balance] of [['Lunch', '4.25', '425'], ['Adjustment', '-4.25', '0']]) {
    await page.keyboard.type('2026-12-03');
    await page.keyboard.press('Tab');
    await page.keyboard.type(concept);
    await page.keyboard.press('Tab');
    await page.keyboard.type(amount);
    await page.keyboard.press('Tab');
    await wait(400);
    assert.equal((await state()).balance, balance);
    assert.equal((await state()).col, 0);
  }
  await exitTable();
  await wait(800);
  assert.match(disk(), /balance_cents: 0\n/);
  assert.match(disk(), /Lunch\s*\|\s*4\.25/);
  assert.match(disk(), /Adjustment\s*\|\s*-4\.25/);
  assert.equal(await page.locator('.notice').filter({ hasText: 'Debt Balances' }).count(), 0);
});

test('finishing a row before switching notes discards the earlier missing-amount warning', async t => {
  const { page, enter, open, disk, state } = await desktop(t);
  await enter();
  await page.keyboard.press('Tab');
  await page.keyboard.type('2026-12-03');
  await page.keyboard.press('Tab');
  await page.keyboard.type('Lunch');
  await page.keyboard.press('Tab');
  await wait(400);
  assert.equal((await state()).balance, 'null');
  assert.equal((await state()).col, 2);
  await page.keyboard.type('2.34', { delay: 20 });
  await open('Elsewhere.md');
  await wait(1500);
  assert.match(disk(), /balance_cents: 334\n/);
  assert.equal(await page.locator('.notice').filter({ hasText: 'Debt Balances' }).count(), 0);
});

test('finishing with an invalid amount before switching notes reports the saved problem', async t => {
  const { page, enter, open, disk } = await desktop(t);
  await enter();
  await page.keyboard.type('2.');
  await open('Elsewhere.md');
  await page.locator('.notice').filter({ hasText: 'Row 1 has an invalid amount' }).waitFor({ timeout: 3500 });
  // The notice may arrive while the property write is still in flight.
  for (let i = 0; i < 30 && !disk().includes('balance_cents: null'); i++) await wait(50);
  assert.match(disk(), /balance_cents: null\n/);
  assert.equal(disk('Elsewhere.md'), '# Outside the ledger\n');
});
