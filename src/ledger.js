const MAX_CENTS = BigInt(Number.MAX_SAFE_INTEGER);
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const POWER_TABLES_SPAN = /^<span\b[^>]*\bclass="ptb(?: [^"]*)?"[^>]*>([^<>]*)<\/span>$/;

function splitRow(line) {
  const trimmed = line.trim();
  if (!trimmed.startsWith('|')) return null;

  const cells = [''];
  for (const token of trimmed.slice(1).match(/\\.|[^\\|]+|[\\|]/g) ?? []) {
    if (token === '|') cells.push('');
    else cells[cells.length - 1] += token;
  }
  if (cells.at(-1).trim() === '') cells.pop();
  return cells.map((cell) => cell.trim());
}

function cellText(cell) {
  return (POWER_TABLES_SPAN.exec(cell)?.[1] ?? cell).trim();
}

function amountInCents(text) {
  const amount = /^([+-]?)(\d+)(?:\.(\d{1,2}))?$/.exec(cellText(text));
  if (!amount) return null;
  const [, sign, whole, fraction = ''] = amount;
  const cents = BigInt(whole) * 100n + BigInt(fraction.padEnd(2, '0'));
  return sign === '-' ? -cents : cents;
}

function isDate(text) {
  if (!ISO_DATE.test(text)) return false;
  const time = Date.parse(text + 'T00:00:00Z');
  return Number.isFinite(time) && new Date(time).toISOString().slice(0, 10) === text;
}

function transactionSection(markdown) {
  let fence;
  let commentEnd;
  let listIndent;
  let section;
  const offsets = [];
  let offset = 0;
  let inSection = false;
  let previousLine = '';
  for (const source of markdown.split(/\r?\n/)) {
    const start = offset;
    offset += source.length + (markdown[start + source.length] === '\r' ? 2 : 1);
    const marker = !commentEnd && /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(source);
    if (fence) {
      if (marker && marker[1][0] === fence[0] && marker[1].length >= fence.length && !marker[2].trim()) {
        fence = undefined;
      }
      continue;
    }

    const indentation = source.match(/^ */)[0].length;
    if (!commentEnd && (/^ *\t/.test(source) || indentation >= 4)) {
      // Power Tables includes indented pipe rows only while the table is contiguous.
      const continuesTable = inSection && section.at(-1)?.trimStart().startsWith('|') && source.trimStart().startsWith('|');
      if (!continuesTable) {
        if (inSection) section.push('');
        previousLine = '';
        continue;
      }
    }
    if (!commentEnd && listIndent !== undefined && source.trim()) {
      if (indentation >= listIndent) continue;
      listIndent = undefined;
    }
    const list = !commentEnd && /^ {0,3}(?:[-+*]|\d{1,9}[.)]) {1,4}(?=\S)/.exec(source);
    if (list) listIndent = list[0].length;
    if (marker && listIndent === undefined && (marker[1][0] === '~' || !marker[2].includes('`'))) {
      fence = marker[1];
      previousLine = '';
      if (inSection) section.push('');
      continue;
    }

    // A block comment starts at the beginning of a line. Inline comments must close on that line.
    let tail = source;
    let line = '';
    while (tail) {
      if (commentEnd) {
        const end = tail.indexOf(commentEnd);
        if (end === -1) break;
        tail = tail.slice(end + commentEnd.length);
        commentEnd = undefined;
      } else {
        const token = /\\.|(?<!`)(`+)(?!`).*?(?<!`)\1(?!`)|<!--|%%/.exec(tail);
        if (!token) {
          line += tail;
          break;
        }
        line += tail.slice(0, token.index);
        tail = tail.slice(token.index + token[0].length);
        const closer = token[0] === '<!--' ? '-->' : token[0] === '%%' ? '%%' : undefined;
        if (closer && (!line.trim() || tail.includes(closer))) commentEnd = closer;
        else line += token[0];
      }
    }

    const heading = /^ {0,3}(#{1,2})[ \t]+(.*)$/.exec(line);
    const setext = /^ {0,3}(?:=+|-+)[ \t]*$/.test(line) && previousLine &&
      !/^[#>|]/.test(previousLine) && !looksLikeRow(previousLine);
    if (heading || setext) {
      const title = heading ? heading[2].replace(/[ \t]+#+[ \t]*$/, '').trim() : previousLine;
      inSection = title === 'Transactions' && (heading ? heading[1] === '##' : line.trimStart().startsWith('-'));
      if (inSection) {
        if (section) return null;
        section = [];
      }
    } else if (inSection) {
      // A normalized comment line cannot supply safe editor coordinates.
      if (line === source) offsets[section.length] = start;
      section.push(line);
    }
    previousLine = line.trim();
  }
  return section && { lines: section, offsets };
}

function isBalanceFormula(cell) {
  const formula = POWER_TABLES_SPAN.test(cell) ? /\bdata-f="([^"]*)"/.exec(cell)?.[1] : cell;
  return /^=(?:SUM\s*\(\s*C:C\s*\)|ROUND\s*\(\s*SUM\s*\(\s*C:C\s*\)\s*,\s*2\s*\))$/i.test(formula ?? '');
}

function looksLikeRow(line) {
  const text = line.trim();
  return text.startsWith('|') || /^\d{4}-\d{2}-\d{2}[ \t]*\|/.test(text) || (text.match(/\|/g)?.length ?? 0) >= 2;
}

function parseLedger(markdown) {
  const section = transactionSection(markdown.replace(/^\uFEFF/, ''));
  if (!section) return section;
  const { lines, offsets } = section;

  const header = lines.findIndex((line) => line.trim());
  const columns = splitRow(lines[header] ?? '')?.map(cellText);
  const delimiter = splitRow(lines[header + 1] ?? '');
  if (columns?.join('|') !== 'Date|Concept|Amount (€)' ||
      delimiter?.length !== 3 || !delimiter.every((cell) => /^:?-{3,}:?$/.test(cell))) return null;
  const formula = splitRow(lines[header + 2] ?? '');
  if (formula?.length !== 3 || cellText(formula[0]) || cellText(formula[1]) !== 'Balance' ||
      !isBalanceFormula(formula[2])) return null;

  let balance = 0n;
  for (let index = header + 3; index < lines.length; index++) {
    const cells = splitRow(lines[index]);
    if (!cells) {
      if (ISO_DATE.test(lines[index].trim()) || lines.slice(index).some(looksLikeRow)) return null;
      break;
    }
    if (cells.length !== 3) return null;
    const [date, concept, amount] = cells;
    const dateText = cellText(date);
    const conceptText = cellText(concept);
    if (!dateText && !conceptText && !cellText(amount)) continue;

    const cents = amountInCents(amount);
    if (!isDate(dateText) || !conceptText || cents === null) return null;
    balance += cents;
  }
  if (balance < -MAX_CENTS || balance > MAX_CENTS) return null;
  const line = offsets[header + 2];
  return { cents: Number(balance), line, row: lines[header + 2], cell: formula[2] };
}

function readLedger(markdown) {
  const ledger = parseLedger(markdown);
  return ledger && ledger.cents;
}

// Power Tables stores the result as text inside its formula span. Only a
// numeric cache in the validated Balance row is safe to update in place.
function formulaChange(markdown, start, { cents, line, row, cell }) {
  const value = POWER_TABLES_SPAN.exec(cell)?.[1];
  if (!value || !/^-?\d+(?:\.\d+)?$/.test(value) || cell.includes('data-fmt=')) return;
  const insert = String(cents / 100);
  if (insert === value || line === undefined || amountInCents(insert) !== BigInt(cents)) return;
  const from = start + line + row.lastIndexOf(cell) + cell.lastIndexOf('</span>') - value.length;
  if (markdown.slice(from, from + value.length) !== value) return;
  return { from, to: from + value.length, insert };
}

module.exports = { readLedger, parseLedger, formulaChange };
