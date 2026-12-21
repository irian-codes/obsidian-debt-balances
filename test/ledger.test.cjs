const assert = require('node:assert/strict');
const test = require('node:test');
const { parseDocument } = require('yaml');
const { readLedger } = require('../src/ledger');
const { updateBalance } = require('../src/frontmatter');

const header = '## Transactions\n\n| Date | Concept | Amount (€) |\n| --- | --- | ---: |\n';
const balanceRow = '| | Balance | <span class="ptb" data-f="=ROUND(SUM(C:C),2)">0</span> |\n';
const payment = '| 2026-12-01 | Sample | 5.00 |\n';
const ledger = header + balanceRow + payment;

// Matches Obsidian's getFrontMatterInfo boundaries for these fixtures.
function frontMatterInfo(note) {
  const opening = /^---\r?\n/.exec(note);
  const from = opening?.[0].length ?? 0;
  const closing = opening && /^---(?:\r?\n|$)/m.exec(note.slice(from));
  if (!closing) return { exists: false, contentStart: 0 };
  const to = from + closing.index;
  return { exists: true, from, to, contentStart: to + closing[0].length };
}
const update = (note) => updateBalance(note, frontMatterInfo);

test('balances use exact cents and keep blank drafts out of the sum', () => {
  const rows = '| | | |\n| 2026-12-01 | A \\| B | 0.10 |\n| 2026-12-01 | C | 0.20 |\n| 2026-12-01 | Repay | -0.30 |\n';
  assert.equal(readLedger(header + balanceRow + rows), 0);
  assert.equal(readLedger(header + balanceRow + '| 2026-12-01 | Pay | -1.25 |\n'), -125);
});

test('fenced and commented examples never become ledger headings', () => {
  for (const [open, close] of [
    ['```markdown', '```'], ['~~~', '~~~~'], ['<!--', '-->'], ['%%', '%%'],
  ]) {
    const example = `${open}\n${ledger}${close}\n`;
    assert.equal(readLedger(example), undefined);
    assert.equal(readLedger(example + ledger.replace('5.00','9.00')), 900);
  }
});

test('matches Obsidian when a prose comment marker does not start a block', () => {
  const secondLedger = ledger.replace('5.00', '9.00');
  assert.equal(readLedger('Example follows <!--\n' + ledger + '-->\n\n' + secondLedger), null);
  assert.equal(readLedger('Example follows %%\n' + ledger + '%%\n\n' + secondLedger), 500);
});

test('only top-level transaction tables count, and another heading ends the section', () => {
  const nested = '- Example\n\n' + ledger.trimEnd().split('\n').map((line) => '  ' + line).join('\n') + '\n\n';
  const indented = header.split('|')[0] + ledger.slice(ledger.indexOf('|')).replace(/^\|/gm, '    |');
  assert.equal(readLedger(nested), undefined);
  assert.equal(readLedger(nested + ledger), 500);
  assert.equal(readLedger(indented), null);
  assert.equal(readLedger(ledger + '\n' + indented.split('\n\n')[1]), 500);
  assert.equal(readLedger(ledger + '\nReceipts\n--------\n\n| Date | Detail | Receipt |\n| --- | --- | --- |\n| 2026-12-01 | Sample | scan |\n'), 500);
  assert.equal(readLedger('Literally `%%` as code.\n\n' + ledger), 500);
});

test('broken table boundaries and incomplete rows invalidate the balance', () => {
  assert.equal(readLedger(ledger + '\n' + payment), null);
  assert.equal(readLedger(ledger + '    ' + payment), 1000);
  assert.equal(readLedger(ledger + '    Interrupted here\n' + payment), null);
  assert.equal(readLedger(ledger + '2026-12-02\n'), null);
  assert.equal(readLedger(ledger + payment.slice(1)), null);
  assert.equal(readLedger(ledger + '| 2026-12-02 | Missing amount | |\n'), null);
  assert.equal(readLedger(ledger + '| 2026-12-02 | Local decimal comma | 1,50 |\n'), null);
  assert.equal(readLedger(ledger + '\nA note about lunch.\n'), 500);
  assert.equal(readLedger(ledger + '\n2026-12-01 was the last time we reconciled.\n'), 500);
  assert.equal(readLedger(ledger + '\n' + header + payment), null);
});

test('requires a valid balance formula in the first body row', () => {
  assert.equal(readLedger(ledger), 500);
  assert.equal(readLedger(header + '| | Balance | =ROUND(SUM(C:C), 2) |\n' + payment), 500);
  assert.equal(readLedger(header + '| | Balance | =ROUND (SUM(C:C),2) |\n' + payment), 500);
  assert.equal(readLedger(header + '| | Balance | 99 |\n' + payment), null);
  assert.equal(readLedger(ledger + '| | Balance | 99 |\n'), null);
  assert.equal(readLedger(ledger + balanceRow), null);
  assert.equal(readLedger(header), null);
  assert.equal(readLedger(header + payment), null);
  assert.equal(readLedger(header + '| | Balance | =RO UND(SUM(C:C),2) |\n' + payment), null);
});

test('works alongside agent claims, recalculating after release', () => {
  const other = 'label: blue # keep\nowner: Sample\n';
  const claims = 'ai_claimed_at: "2026-12-01T04:05:06Z"\nai_claimed_by: "work-local@test:claim-8f32c047-8ed9-4260-9791-423aa88b9175"\n';
  const claimed = `---\n${other}${claims}balance_cents: 900\n---\n${ledger}`;
  assert.equal(update(claimed), claimed);
  assert.equal(update(claimed.replace(claims, '')), `---\n${other}balance_cents: 500\n---\n${ledger}`);
});

test('replaces YAML scalars and preserves source comments, keys, and other values', () => {
  for (const [old, replacement] of [
    ['balance_cents: +900 # keep', 'balance_cents: 500 # keep'],
    ['balance_cents: 900.0', 'balance_cents: 500'],
    ["'balance_cents': 900", "'balance_cents': 500"],
    ['balance_cents: # keep', 'balance_cents: 500 # keep'],
  ]) {
    const note = `---\n# ahead\nlabel: blue\n${old}\nlist: [one, two]\n---\n${ledger}`;
    const actual = update(note);
    assert.equal(actual, note.replace(old, replacement));
    assert.equal(update(actual), actual);
  }
});

test('preserves flow maps, quotes, and nested or unrelated YAML', () => {
  const note = `---\n{label: blue, tags: [one, two]} # keep\n---\n${ledger}`;
  const result = update(note);
  assert.equal(result, note.replace('{label:', '{balance_cents: 500, label:'));
  assert.deepEqual(parseDocument(result.split('---')[1]).toJS(), { balance_cents: 500, label: 'blue', tags: ['one', 'two'] });
  const quoted = `---\n{label: blue, 'balance_cents': +900,} # keep\n---\n${ledger}`;
  assert.equal(update(quoted), quoted.replace('+900', '500'));
});

test('preserves BOM, CRLF and YAML indentation while updating a ledger', () => {
  const crlf = (text) => text.replace(/\n/g, '\r\n');
  const note = '\uFEFF' + crlf(`---\n  owner: Sample # keep\n  label: blue\n---\n${ledger}`);
  assert.equal(update(note), note.replace('  owner:', '  balance_cents: 500\r\n  owner:'));
  const noFrontmatter = '\uFEFF' + crlf(ledger);
  assert.equal(update(noFrontmatter), '\uFEFF' + crlf('---\nbalance_cents: 500\n---\n' + ledger));
  assert.equal(update('\uFEFF# Other\n'), '\uFEFF# Other\n');
});

test('surfaces unsafe metadata and clears the property for a broken table', () => {
  const note = `---\nbalance_cents: 900\n---\n${ledger}`;
  assert.equal(update(note + '\n' + payment), (note + '\n' + payment).replace('900', 'null'));
  assert.throws(() => update(`---\nlabel: [one\n---\n${ledger}`), /valid YAML mapping/);
  assert.throws(() => update(`---\nlabel: blue\n${ledger}`), /Close the frontmatter/);
  assert.throws(() => update(`---\nbalance_cents: &num 900\nother: *num\n---\n${ledger}`), /without an anchor/);
  assert.equal(update('# An unrelated note\n'), '# An unrelated note\n');
});

test('invalidates an escaped balance key and reports metadata with indirect ledger keys', () => {
  const escaped = '---\n"balance_\\u0063ents": 900 # keep\n---\n# Ledger without its table\n';
  assert.equal(update(escaped), escaped.replace('900', 'null'));
  for (const field of ['balance_cents', 'ai_claimed_by']) {
    const alias = `---\nfield: &k ${field}\n*k : 900\n---\n${ledger}`;
    assert.throws(() => update(alias), /explicit top-level frontmatter keys/);
  }
  assert.throws(() => update(`---\nlabel: &fields {ai_claimed_at: now}\n<<: *fields\n---\n${ledger}`), /explicit top-level frontmatter keys/);
  const unrelated = '---\ndefaults: &fields {state: filed}\n<<: *fields\n---\n# Receipts\n';
  assert.equal(update(unrelated), unrelated);
});

test('the formula edit is limited to the result text in a validated, unclaimed ledger', () => {
  const { planBalance } = require('../src/frontmatter');
  const body = ledger.replace('5.00', '-27.66');
  const original = '---\nbalance_cents: -4000 # keep\n---\n' + body;
  for (const note of [original, original.replace('-4000', '-2766'), body]) {
    const { formula, markdown } = planBalance(note, frontMatterInfo);
    assert.equal(formula.insert, '-27.66');
    assert.equal(note.slice(0, formula.from) + formula.insert + note.slice(formula.to),
      note.replace('>0</span>', '>-27.66</span>'));
    assert.match(markdown, /balance_cents: -2766/);
  }
  for (const protectedNote of [
    original.replace('balance_cents', 'ai_claimed_by: test\nbalance_cents'),
    original.replace('-27.66', '12.'),
    original.replace('C:C', 'C2:C5'),
    original.replace('>0</span>', '>€0.00</span>'),
  ]) {
    assert.ok(!planBalance(protectedNote, frontMatterInfo).formula);
  }
});

test('formula offsets bypass identical fenced examples, BOM, and CRLF', () => {
  const { planBalance } = require('../src/frontmatter');
  const original = ('\uFEFF---\nbalance_cents: 500\n---\n~~~\n' + ledger + '~~~\n' + ledger).replaceAll('\n', '\r\n');
  const { formula } = planBalance(original, frontMatterInfo);
  assert.equal(formula.from, original.lastIndexOf('>0</span>') + 1);
  assert.equal(formula.insert, '5');
});
