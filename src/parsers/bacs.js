import { minor, report, requireField } from '../report.js';

export function bacs(text, transactions) {
  const records = text.split('\n');
  const types = records.map(line => /^\d/.test(line) ? 'data' : line.slice(0, 4)).join(' ');
  requireField(/^(?:VOL1 )?(?:HDR1 )?(?:HDR2 )?UHL1 (?:data )+(?:EOF1 )?(?:EOF2 )?UTL1$/.test(types),
    'Expected a single UK BACS 18 submission with a UTL1 trailer.');
  const userHeader = records.find(line => line.startsWith('UHL1'));
  requireField(userHeader.slice(20, 22) === '00', 'Unsupported BACS currency code.');
  const header = { processingDay: userHeader.slice(4, 10).trim() };
  let credits = 0n, debits = 0n;
  for (const line of records) {
    if (!/^\d/.test(line)) continue;
    requireField([100, 106].includes(line.length) && /^\d{14}/.test(line), 'Invalid BACS standard record.');
    const code = line.slice(15, 17);
    const field = line.slice(35, 46);
    requireField(/^\d{11}$/.test(field), 'Invalid BACS amount.');
    const amount = minor(field);
    const credit = ['99', 'Z4', 'Z5'].includes(code);
    if (credit) credits += amount;
    else if (['01', '17', '18', '19'].includes(code)) debits += amount;
    else if (['0N', '0C', '0S'].includes(code)) requireField(amount === 0n, 'Non-zero BACS mandate instruction.');
    else throw new Error('Unsupported BACS transaction code.');
    if (transactions) {
      const reference = line.slice(64, 82).trimEnd();
      transactions.push({ code, amount: credit ? amount : -amount, reference,
        contra: reference === 'CONTRA' && line.slice(0, 14) === line.slice(17, 31) });
    }
  }
  const trailer = records.at(-1);
  requireField(/^UTL1\d{26}/.test(trailer), 'Invalid BACS monetary controls.');
  return report('UK BACS 18', header, 'GBP', credits - debits, null, null, [
    ['file debits', debits, minor(trailer.slice(4, 17))], ['file credits', credits, minor(trailer.slice(17, 30))]
  ]);
}
