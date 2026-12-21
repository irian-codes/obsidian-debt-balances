const assert = require('node:assert/strict');
const test = require('node:test');
const { setTimeout: wait } = require('node:timers/promises');
const { desktop, ledger } = require('./obsidian.cjs');

test('typing, pausing and moving to the next cell do not drop focus', async t => {
  const { page, enter, state, exitTable, disk } = await desktop(t);
  await enter();
  const digits = '1255555555555';
  await page.keyboard.type(digits.slice(1), { delay: 20 });
  // Longer than Power Tables' 600 ms, the old updater and the external delay.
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
  assert.equal(moved.formula, digits + '.25');
  await exitTable();
  await wait(1600);
  assert.equal((await state()).formula, digits + '.25');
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
    if (expected !== 'null') {
      assert.equal(background.formula, '12.34');
      assert.match(disk(), />12\.34<\/span>/);
    }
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
  assert.match(disk(), /data-f="[^"]+">12\.34<\/span>/);
  assert.equal(disk('Elsewhere.md'), '# Outside the ledger\n');
  await open(sample);
  await wait(800);
  assert.equal((await state()).balance, '1234');
});

test('multiple cell edits, deletion and an incomplete amount in the contacts layout', async t => {
  const { page, enter, state, exitTable, disk } = await desktop(t, {
    build: 'dist/personal', folder: 'Debts/Contacts', reverse: true,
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
  assert.equal((await state()).formula, '-4.25');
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
  assert.equal((await state()).formula, '12.34');
  assert.equal(await page.locator('.cm-table-widget tbody tr:first-child td:last-child span.ptb').innerText(), '12.34');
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
    .replace('>1</span>', '>3</span>')
    .replace('\n\nAfter table', '\n| 2026-12-01 | Next | 2 |\n' + rows + '\n\nAfter table');
  const { page, enter, state, disk } = await desktop(t, { data });
  await enter();
  await page.keyboard.type('2.34', { delay: 20 });
  await wait(1000);
  await enter(2, 2);
  await page.keyboard.type('5', { delay: 20 });
  await wait(1500);
  const moved = await state();
  assert.equal(moved.row, 2, JSON.stringify(moved));
  assert.equal(moved.text, '25');
  assert.equal(moved.balance, '1434');
  assert.equal(moved.formula, '14.34');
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

test('deleting and recreating a row keeps the total live on the next cell', async t => {
  const data = ledger().replace('\n\nAfter table', '\n| 2026-12-01 | Other | -40 |\n\nAfter table')
    .replace('balance_cents: 100', 'balance_cents: -3900').replace('>1</span>', '>-39</span>');
  const { page, enter, state, disk } = await desktop(t, { data });
  const command = async id => {
    assert.ok(await page.evaluate(id => app.commands.executeCommandById('powertables:' + id), id));
  };
  await enter();
  await command('delete-row');
  await page.waitForFunction(() => document.querySelector('.cm-table-widget tbody tr td:nth-child(3)')?.innerText === '-40',
    null, { timeout: 2200 });
  assert.equal((await state()).balance, '-4000');
  await enter(1, 0);
  await command('insert-row-below');
  await enter(0, 1);
  for (const text of ['2026-12-21', 'Book']) {
    await page.keyboard.type(text);
    await page.keyboard.press('Tab');
  }
  await page.keyboard.type('12.34', { delay: 20 });
  await page.keyboard.press('Shift+Tab');
  await wait(1000);
  const result = await state();
  assert.equal(result.col, 1);
  assert.equal(result.balance, '-2766');
  assert.equal(result.formula, '-27.66');
  assert.match(disk(), />-27\.66<\/span>/);
  await page.keyboard.press('End');
  await page.keyboard.type('s');
  assert.equal((await state()).text, 'Books');
});
