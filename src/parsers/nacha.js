import { minor, report, requireField } from '../report.js';

function cents(field) {
  requireField(/^\d+$/.test(field), 'Invalid NACHA amount.');
  return minor(field);
}

export function nacha(text, transactions) {
  const records = text.includes('\n') ? text.split('\n') : text.match(/.{1,94}/g);
  requireField(records.every(line => /^[\x20-\x7e]{94}$/.test(line)), 'Expected 94-column ASCII NACHA records.');
  const types = records.map(line => /^9{94}$/.test(line) ? 'P' : line[0]).join('');
  requireField(/^1(?:5(?:67*)+8)+9P*$/.test(types), 'Incomplete or unsupported NACHA file structure.');
  requireField(records[0].slice(34, 40) === '094101', 'Invalid NACHA file header.');
  const header = { creationDate: records[0].slice(23, 29), fileIdModifier: records[0][33] };
  let debits = 0n, credits = 0n, batchDebits = 0n, batchCredits = 0n, batch = 0;
  const checks = [];
  for (const line of records) {
    if (line[0] === '5') {
      requireField(['PPD', 'CCD', 'WEB', 'TEL', 'CTX'].includes(line.slice(50, 53)), 'Unsupported NACHA entry class.');
      batch++;
      batchCredits = 0n;
      batchDebits = 0n;
    } else if (line[0] === '6') {
      const code = line.slice(1, 3);
      const amount = cents(line.slice(29, 39));
      requireField(['22', '23', '27', '28', '32', '33', '37', '38'].includes(code), 'Unsupported NACHA transaction code.');
      if (code.endsWith('3') || code.endsWith('8')) requireField(amount === 0n, 'Non-zero NACHA prenotification.');
      const credit = ['22', '23', '32', '33'].includes(code);
      if (credit) batchCredits += amount;
      else batchDebits += amount;
      transactions?.push({ batch, code, amount: credit ? amount : -amount,
        trace: line.slice(79), addenda: [] });
    } else if (transactions && line[0] === '7') {
      const type = line.slice(1, 3);
      const data = type === '05' ? line.slice(3, 83).trimEnd() : line.slice(3);
      transactions.at(-1).addenda.push({ type, data });
    } else if (line[0] === '8') {
      debits += batchDebits;
      credits += batchCredits;
      checks.push(['batch ' + batch + ' debits', batchDebits, cents(line.slice(20, 32))],
        ['batch ' + batch + ' credits', batchCredits, cents(line.slice(32, 44))]);
    } else if (line[0] === '9' && !line.startsWith('9'.repeat(94))) {
      checks.push(['file debits', debits, cents(line.slice(31, 43))], ['file credits', credits, cents(line.slice(43, 55))]);
    }
  }
  return report('NACHA', header, 'USD', credits - debits, null, null, checks);
}
