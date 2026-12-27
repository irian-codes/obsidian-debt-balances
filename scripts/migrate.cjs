// Offline conversion of reviewed copies only. Never imported by the plugin.
const fs = require('node:fs');
const { join } = require('node:path');
const { isMap, isScalar, parseDocument } = require('yaml');
const { amountInCents, parseLedger, splitRow } = require('../src/ledger');

const HEADER = /<span class="ptb" style="background:#374151;color:#F8FAFC">(Date|Concept|Amount \(€\))<\/span>/g;
const FORMULA = /^=(?:SUM\(C:C\)|ROUND\(SUM\(C:C\),2\))$/i;
const CACHED = /^<span class="ptb" data-f="([^"]+)">([^<>]+)<\/span>$/;

function migrateLedger(source) {
  const block = /^\uFEFF?---[ \t]*\r?\n([\s\S]*?)^---[ \t]*\r?\n/m.exec(source);
  if (block?.index !== 0) throw new Error('Expected frontmatter with a saved balance.');
  const { contents, errors, warnings } = parseDocument(block[1], { merge: true, prettyErrors: false });
  if (errors.length || warnings.length || !isMap(contents) ||
      contents.items.some(({ key }) => !isScalar(key) || typeof key.value !== 'string')) {
    throw new Error('Check YAML and use explicit property keys.');
  }
  if (contents.has('ai_claimed_at') || contents.has('ai_claimed_by')) throw new Error('Note is claimed.');
  const saved = contents.get('balance_cents', true);
  if (!isScalar(saved) || saved.tag || saved.anchor || !Number.isSafeInteger(saved.value)) {
    throw new Error('Expected an integer balance_cents.');
  }

  // Retain every original line ending, including a possible final newline.
  const body = source.slice(block[0].length);
  const lines = body.split('\n');
  const sections = lines.flatMap((line, i) => /^## Transactions\s*$/.test(line) ? [i] : []);
  if (sections.length !== 1) throw new Error('Expected one unambiguous ## Transactions heading.');
  let header = sections[0] + 1;
  while (header < lines.length && !lines[header].trim()) header++;
  if (!lines[header]) throw new Error('Missing table.');
  const first = header + 2;
  const cells = splitRow(lines[first] ?? '');
  if (cells?.length === 3 && !cells[0] && cells[1] === 'Balance') {
    const cache = CACHED.exec(cells[2]);
    if (!FORMULA.test(cache?.[1] ?? cells[2])) throw new Error('Unrecognized Balance formula or formatting.');
    if (cache && amountInCents(cache[2]) !== BigInt(saved.value)) throw new Error('Cached total differs from balance_cents.');
    // Refuse to edit a fenced or commented example beside a real native ledger.
    if (parseLedger(body)?.cents !== null) throw new Error('Balance row is outside the active ledger.');
    const styled = lines[header].match(HEADER);
    if (styled) {
      if (styled.length !== 3) throw new Error('Review mixed header formatting.');
      if (!/^-{3,}:$/.test(splitRow(lines[header + 1])?.[2])) {
        throw new Error('The styled header requires a right-aligned Amount column.');
      }
      lines[header] = lines[header].replace(HEADER, '$1');
    }
    lines.splice(first, 1);
  }

  const next = lines.join('\n');
  if (/\bclass\s*=\s*["'][^"'<>]*\bptb\b|\bdata-f\s*=/i.test(next)) {
    throw new Error('Review remaining Power Tables formatting.');
  }
  const ledger = parseLedger(next);
  if (!ledger || ledger.issue) throw new Error(ledger?.issue ?? 'No active ledger.');
  if (ledger.cents !== saved.value) throw new Error('Transactions differ from balance_cents.');
  return { markdown: block[0] + next, before: saved.value, after: ledger.cents };
}

function migrateDirectory(input, output) {
  const entries = fs.readdirSync(input, { withFileTypes: true }).filter(e => /\.md$/i.test(e.name));
  if (!entries.length) throw new Error('No Markdown files found.');
  const files = entries.map(entry => {
    if (!entry.isFile()) throw new Error('Expected regular Markdown files only.');
    const bytes = fs.readFileSync(join(input, entry.name));
    const source = bytes.toString('utf8');
    if (!Buffer.from(source).equals(bytes)) throw new Error('Invalid UTF-8 input.');
    try {
      return { name: entry.name, source, ...migrateLedger(source) };
    } catch (error) {
      throw new Error(entry.name + ' — ' + error.message);
    }
  });
  const net = key => files.reduce((total, file) => total + BigInt(file[key]), 0n);
  if (net('before') !== net('after')) throw new Error('Net mismatch.');

  // Preflight the complete set before creating any files. Never overwrite a
  // ledger or reuse a previous run's output.
  if (output) {
    fs.mkdirSync(output, { mode: 0o700 });
    for (const { name, markdown } of files) {
      const file = join(output, name);
      fs.writeFileSync(file, markdown, { flag: 'wx', mode: 0o600 });
      if (!fs.readFileSync(file).equals(Buffer.from(markdown))) throw new Error('Output verification failed.');
    }
  }
  return { checked: files.length, changed: files.filter(file => file.source !== file.markdown).length };
}

if (require.main === module) {
  try {
    const args = process.argv.slice(2);
    if (!(args.length === 1 || (args.length === 3 && args[1] === '--out' && args[2]))) {
      throw new Error('Usage: node scripts/migrate.cjs INPUT_COPIES [--out NEW_DIRECTORY]');
    }
    const { checked, changed } = migrateDirectory(args[0], args[2]);
    console.log(`${args[2] ? 'Wrote copies' : 'Dry run'} · ${checked} checked, ${changed} changes. All balances and net match.`);
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}

module.exports = { migrateLedger, migrateDirectory };
