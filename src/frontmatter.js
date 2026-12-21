const { isAlias, isMap, isScalar, parseDocument } = require('yaml');
const { parseLedger, formulaChange } = require('./ledger');

const BALANCE = 'balance_cents';

function parseMapping(source) {
  const document = parseDocument(source, { prettyErrors: false, merge: true });
  const { contents, errors } = document;
  if (errors.length || (contents && !isMap(contents))) {
    throw new Error('Frontmatter must be a valid YAML mapping.');
  }
  return document;
}

function insertBalance(source, map, field, newline) {
  if (!map) return field + newline + source;

  const start = map.range[0];
  if (map.flow) {
    if (source[start] !== '{') throw new Error('Could not locate the YAML mapping.');
    const position = start + 1;
    const separator = map.items.length ? ', ' : '';
    return source.slice(0, position) + field + separator + source.slice(position);
  }

  const lineStart = source.lastIndexOf('\n', start - 1) + 1;
  const indentation = source.slice(lineStart, start);
  if (!/^[ \t]*$/.test(indentation)) throw new Error('Could not locate the YAML property indentation.');
  return source.slice(0, start) + field + newline + indentation + source.slice(start);
}

function replaceBalance(source, node, value) {
  if (!isScalar(node) || !node.range || node.anchor || node.tag) {
    throw new Error('The balance property must be an untagged scalar without an anchor.');
  }

  const [start, end] = node.range;
  if (/[\r\n]/.test(source.slice(start, end))) {
    throw new Error('The balance property must fit on one line.');
  }

  const before = source.slice(0, start);
  const after = source.slice(end);
  const leading = start === end && !/[ \t]$/.test(before) ? ' ' : '';
  const trailing = start === end && after.startsWith('#') ? ' ' : '';
  return before + leading + String(value) + trailing + after;
}

function planBalance(markdown, getFrontMatterInfo) {
  // Vault.process may include a BOM that Vault.read has already stripped.
  const bom = markdown.startsWith('\uFEFF') ? '\uFEFF' : '';
  const note = markdown.slice(bom.length);
  const info = getFrontMatterInfo(note);
  const ledger = parseLedger(note.slice(info.contentStart));
  const balance = ledger && ledger.cents;
  const plan = next => ({
    markdown: next,
    formula: ledger && formulaChange(markdown, bom.length + info.contentStart, ledger),
  });
  const newline = note.includes('\r\n') ? '\r\n' : '\n';
  if (!info.exists) {
    if (balance === undefined) return { markdown };
    if (/^---[ \t]*(?:\r?\n|$)/.test(note)) {
      throw new Error('Close the frontmatter block before calculating the balance.');
    }
    return plan(bom + ['---', `${BALANCE}: ${balance}`, '---', note].join(newline));
  }

  const source = note.slice(info.from, info.to);
  const document = parseMapping(source);
  const map = document.contents;
  if (map?.items.some(({ key }) => isAlias(key) || (key?.source === '<<' && typeof key.value === 'symbol'))) {
    if (balance === undefined && !Object.hasOwn(document.toJS(), BALANCE)) return { markdown };
    throw new Error('Use explicit top-level frontmatter keys for ledger properties.');
  }
  if (map?.has('ai_claimed_at') || map?.has('ai_claimed_by')) return { markdown };

  const present = map?.has(BALANCE);
  if (!present && balance === undefined) return { markdown };
  // Removing the table clears the derived value so the Base can flag the ledger.
  const value = balance ?? null;
  const node = map?.get(BALANCE, true);
  if (present && isScalar(node) && node.value === value) return plan(markdown);

  const next = present
    ? replaceBalance(source, node, value)
    : insertBalance(source, map, `${BALANCE}: ${value}`, newline);
  const updated = parseMapping(next).contents?.get(BALANCE, true);
  if (!isScalar(updated) || updated.value !== value) {
    throw new Error('Could not write the balance without changing the YAML structure.');
  }
  return plan(bom + note.slice(0, info.from) + next + note.slice(info.to));
}

function updateBalance(markdown, getFrontMatterInfo) {
  return planBalance(markdown, getFrontMatterInfo).markdown;
}

module.exports = { planBalance, updateBalance };
