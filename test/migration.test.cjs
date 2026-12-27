const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const { join } = require('node:path');
const test = require('node:test');
const { migrateLedger, migrateDirectory } = require('../scripts/migrate.cjs');

const start = '---\nbalance_cents: -1234 # preserve\nlabel: blue\n---\n# Sample\n\n## Transactions\n\n';
const columns = '| Date | Concept | Amount (€) |\n';
const styled = columns.replace(/Date|Concept|Amount \(€\)/g,
  '<span class="ptb" style="background:#374151;color:#F8FAFC">$&</span>');
const separator = '| ------- | ------- | ---------: |\n';
const formula = '|      | Balance     |  <span class="ptb" data-f="=ROUND(SUM(C:C),2)">-12.34</span> |\n';
const entries = '| 2026-01-02 | Lunch \\| café  |   -20.00 |\n|  |  |   |\n| 2026-01-03 | Balance | +7.66 |\n';
const end = '\n## Notes\n\nUnrelated text.\n';
const old = start + styled + separator + formula + entries + end;
const native = start + columns + separator + entries + end;

test('only removes known header markup and the leading formula, even with BOM and CRLF', () => {
  for (const format of [s => s, s => '\uFEFF' + s.replaceAll('\n', '\r\n'), s => s.trimEnd()]) {
    const expected = { markdown: format(native), before: -1234, after: -1234 };
    assert.deepEqual(migrateLedger(format(old)), expected);
    assert.deepEqual(migrateLedger(expected.markdown), expected);
  }
});

test('accepts both legacy plain formulas and a ledger with no transactions', () => {
  for (const value of ['=SUM(C:C)', '=ROUND(SUM(C:C),2)']) {
    const note = start + columns + separator + '| | Balance | ' + value + ' |\n' + entries + end;
    assert.equal(migrateLedger(note).markdown, native);
  }
  const empty = old.replace('-1234', '0').replace('-12.34', '0').replace(entries, '');
  assert.equal(migrateLedger(empty).markdown, native.replace('-1234', '0').replace(entries, ''));
});

test('empty frontmatter cannot borrow a balance from the note body', () => {
  for (const prefix of ['---\n', '---\r\n', '# A preface\n']) {
    assert.throws(() => migrateLedger(prefix + old), /frontmatter|YAML/);
  }
});

test('refuses header formatting that native styles cannot preserve', () => {
  for (const alignment of ['---', ':---:', ':---']) {
    const changed = old.replace('---------:', alignment);
    assert.throws(() => migrateLedger(changed), /right-align/i);
    const plain = changed.replace(styled, columns);
    assert.equal(migrateLedger(plain).markdown, plain.replace(formula, ''));
  }
  const mixed = old.replace(/<span [^>]+>Date<\/span>/, 'Date');
  assert.throws(() => migrateLedger(mixed), /formatting/);
  const extraClass = old.replace('Lunch', '<span class="extra ptb">Lunch</span>');
  assert.throws(() => migrateLedger(extraClass), /formatting/);
});

test('stops on discrepancies, unsafe metadata, unknown styles or ambiguous examples', () => {
  for (const [source, message] of [
    [old.replace('7.66', '7.67'), /Transactions differ/],
    [old.replace('-12.34', '0'), /Cached total/],
    [old.replace('label: blue', 'ai_claimed_by: test'), /claimed/],
    [old.replace('label: blue', 'ai_claimed_at: now'), /claimed/],
    [old.replace('label: blue', 'balance_cents: 0'), /YAML/],
    [old.replace('-1234', 'null'), /integer/],
    [old.replace('SUM(C:C)', 'SUM(B:B)'), /formula/],
    [old.replace('#374151', '#FF0000'), /formatting/],
    [old.replace('Lunch', '<span class="ptb">Lunch</span>'), /formatting/],
    [old.replace('7.66', '7.'), /invalid amount/],
    [old.replace(entries, entries + '\n2026-01-04\n'), /breaks the Transactions table/],
    [old + '\n## Transactions\n', /unambiguous/],
    [old.replace('# Sample', '# Sample\n\n~~~') + '~~~\n', /outside/],
    [old.replace('# Sample', '# Sample\n\n~~~') + '~~~\nTransactions\n---\n' + columns + separator + entries, /outside/],
    [old.replace(formula, formula + formula), /formatting/],
  ]) assert.throws(() => migrateLedger(source), message);
});

test('directory conversion preflights every copy and never clobbers input or output', t => {
  const root = fs.mkdtempSync(join(os.tmpdir(), 'debt-migration-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const input = join(root, 'input');
  const output = join(root, 'output');
  fs.mkdirSync(input);
  const a = join(input, 'A.md');
  const b = join(input, 'B.md');
  fs.writeFileSync(a, old);
  fs.writeFileSync(b, '# No ledger');
  assert.throws(() => migrateDirectory(input, output), /B.md/);
  assert.equal(fs.existsSync(output), false);
  fs.writeFileSync(b, native);
  const result = { checked: 2, changed: 1 };
  assert.deepEqual(migrateDirectory(input), result);
  assert.equal(fs.existsSync(output), false);
  assert.deepEqual(migrateDirectory(input, output), result);
  assert.equal(fs.readFileSync(a, 'utf8'), old);
  assert.equal(fs.readFileSync(join(output, 'A.md'), 'utf8'), native);
  assert.equal(fs.readFileSync(join(output, 'B.md'), 'utf8'), native);
  assert.throws(() => migrateDirectory(input, output), /EEXIST/);
  assert.throws(() => migrateDirectory(input, input), /EEXIST/);
  fs.symlinkSync(a, join(input, 'Link.md'));
  assert.throws(() => migrateDirectory(input), /regular/);
});
