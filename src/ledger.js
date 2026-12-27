const MAX_CENTS = BigInt(Number.MAX_SAFE_INTEGER);
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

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

function amountInCents(text) {
  const amount = /^([+-]?)(\d+)(?:\.(\d{1,2}))?$/.exec(text);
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
  let inSection = false;
  let previousLine = '';
  for (const source of markdown.split(/\r?\n/)) {
    const marker = !commentEnd && /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(source);
    if (fence) {
      if (marker && marker[1][0] === fence[0] && marker[1].length >= fence.length && !marker[2].trim()) {
        fence = undefined;
      }
      continue;
    }

    const indentation = source.match(/^ */)[0].length;
    if (!commentEnd && (/^ *\t/.test(source) || indentation >= 4)) {
      // Indented code blocks cannot start a ledger.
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
      section.push(line);
    }
    previousLine = line.trim();
  }
  return section;
}

function looksLikeRow(line) {
  const text = line.trim();
  return text.startsWith('|') || /^\d{4}-\d{2}-\d{2}[ \t]*\|/.test(text) || (text.match(/\|/g)?.length ?? 0) >= 2;
}

function invalid(issue) {
  return { cents: null, issue };
}

// An absent section is only an error for a previously tracked note. A valid
// table with no transactions has a real balance of zero.
function parseLedger(markdown) {
  const lines = transactionSection(markdown.replace(/^\uFEFF/, ''));
  if (lines === undefined) return;
  if (lines === null) return invalid('Keep only one Transactions section.');

  const header = lines.findIndex(line => line.trim());
  if (header < 0) return invalid('Transactions table not found.');
  const columns = splitRow(lines[header]);
  if (!columns) return invalid('Transactions table not found.');
  if (columns.join('|') !== 'Date|Concept|Amount (€)') {
    return invalid('Use Date, Concept and Amount (€) as the Transactions columns.');
  }
  const delimiter = splitRow(lines[header + 1] ?? '');
  if (delimiter?.length !== 3 || !delimiter.every(cell => /^:?-{3,}:?$/.test(cell))) {
    return invalid('Check the separator under the Transactions columns.');
  }

  let balance = 0n;
  const first = header + 2;
  for (let index = first; index < lines.length; index++) {
    const row = 'Row ' + (index - first + 1);
    const cells = splitRow(lines[index]);
    if (!cells) {
      if (lines.slice(index).some(line => looksLikeRow(line) || ISO_DATE.test(line.trim()))) {
        return invalid(row + ' breaks the Transactions table. Keep the rows together.');
      }
      break;
    }
    if (cells.length !== 3) return invalid(row + ' needs three cells.');
    const [date, concept, amount] = cells;
    if (!date && !concept && !amount) continue;
    if (!date) return invalid(row + ' has a missing date.');
    if (!isDate(date)) return invalid(row + ' has an invalid date. Use YYYY-MM-DD.');
    if (!concept) return invalid(row + ' has a missing concept.');
    if (!amount) return invalid(row + ' has a missing amount.');

    const cents = amountInCents(amount);
    if (cents === null) return invalid(row + ' has an invalid amount. Use a number like 12.50.');
    balance += cents;
  }
  if (balance < -MAX_CENTS || balance > MAX_CENTS) return invalid('The balance exceeds the safe range for cents.');
  return { cents: Number(balance) };
}

module.exports = { parseLedger, splitRow, amountInCents };
