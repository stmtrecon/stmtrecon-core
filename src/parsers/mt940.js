import { currencyOf, report, requireField, unsigned } from '../report.js';

export function mt940(text) {
  const header = {};
  let opening = null, closing = null, net = 0n, currency;
  for (const line of text.split('\n')) {
    if (/^:20:/.test(line)) {
      requireField(header.reference === undefined, 'Expected one MT940 statement.');
      header.reference = line.slice(4);
    } else if (/^:28C:/.test(line)) {
      header.statementNumber = line.slice(5);
    } else if (/^:(60|62)[FM]:/.test(line)) {
      const fields = /^:(60|62)[FM]:([CD])(\d{6})([A-Z]{3})(\d+,\d*)$/.exec(line);
      requireField(fields, 'Invalid MT940 balance.');
      const [, tag, direction, date, code, amount] = fields;
      currency = currencyOf(currency, code);
      const value = unsigned(amount.replace(',', '.')) * (direction === 'C' ? 1n : -1n);
      if (tag === '60') {
        requireField(opening === null && closing === null, 'Expected one MT940 opening balance.');
        opening = value;
        header.openingDate = date;
      } else {
        requireField(closing === null && opening !== null, 'Unexpected MT940 closing balance.');
        closing = value;
        header.closingDate = date;
      }
    } else if (line.startsWith(':61:')) {
      requireField(opening !== null && closing === null, 'Unexpected MT940 entry.');
      const fields = /^:61:\d{6}(?:\d{4})?(RC|RD|C|D)[A-Z]?(\d+,\d*)(?=[A-Z])/.exec(line);
      requireField(fields, 'Invalid MT940 entry.');
      net += unsigned(fields[2].replace(',', '.')) * (['C', 'RD'].includes(fields[1]) ? 1n : -1n);
    }
  }
  requireField(opening !== null && closing !== null, 'Missing MT940 booked balance.');
  return report('MT940', header, currency, net, opening, closing);
}
