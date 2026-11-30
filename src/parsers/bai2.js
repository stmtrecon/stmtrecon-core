import { currencyDigits, currencyOf, minor, report, requireField } from '../report.js';

function readSummary(fields, digits) {
  const amounts = new Map();
  for (let i = 0; i < fields.length;) {
    if (i === fields.length - 1 && !fields[i]) break;
    const [code, amount, , funds] = fields.slice(i, i + 4);
    requireField(/^\d{3}$/.test(code), 'Invalid BAI2 summary group.');
    if (['010', '015', '100', '400'].includes(code) && amount) {
      requireField(!amounts.has(code), 'Repeated BAI2 ledger balance or total.');
      amounts.set(code, minor(amount, digits));
    }
    i += 4;
    if (funds === 'S') i += 3;
    else if (funds === 'V') i += 2;
    else if (funds === 'D') {
      requireField(/^\d{1,3}$/.test(fields[i] ?? ''), 'Invalid BAI2 availability distribution.');
      i += 1 + 2 * Number(fields[i]);
    } else requireField(!funds || ['0', '1', '2', 'Z'].includes(funds), 'Unsupported BAI2 funds type.');
  }
  return amounts;
}

function textIndex(fields) {
  switch (fields[3]) {
    case 'S': return 9;
    case 'V': return 8;
    case 'D': return /^\d{1,3}$/.test(fields[4]) ? 7 + 2 * Number(fields[4]) : Infinity;
    default: return 6;
  }
}

// Before the text field, a slash ends the current field. Inside text it is literal.
function appendDetail(fields, fragment) {
  const index = textIndex(fields);
  if (fields.length > index) {
    fields[index] += fragment;
    return;
  }
  for (const field of fragment.split(',')) fields.push(field);
  const start = textIndex(fields);
  if (fields.length > start) {
    const text = fields.slice(start).join(',');
    fields.length = start + 1;
    fields[start] = /^\/\s*$/.test(text) ? '' : text;
  } else {
    fields[fields.length - 1] = fields.at(-1).replace(/\/\s*$/, '');
  }
}

export function bai2(text, transactions) {
  const header = {};
  const records = [];
  for (const line of text.split('\n').filter(Boolean)) {
    if (line.startsWith('16,')) {
      const detail = [];
      appendDetail(detail, line);
      records.push(detail);
    } else if (line.startsWith('88,')) {
      const previous = records.at(-1);
      requireField(previous && ['03', '16'].includes(previous[0]), 'Unexpected BAI2 continuation.');
      if (previous[0] === '03') {
        for (const field of line.slice(3).replace(/\/\s*$/, '').split(',')) previous.push(field);
      } else {
        appendDetail(previous, line.slice(3));
      }
    } else records.push(line.replace(/\/\s*$/, '').split(','));
  }
  const types = records.map(fields => fields[0]).join(' ');
  requireField(/^01 02 03(?: 16)* 49 98 99$/.test(types), 'Expected a complete single-account BAI2 file.');
  const [file, group, account] = records;
  requireField(file[8] === '2', 'Expected BAI version 2.');
  header.creationDate = file[3];
  header.asOfDate = group[4];
  const currency = currencyOf(null, account[2] || group[6] || 'USD');
  requireField(Intl.supportedValuesOf('currency').includes(currency), 'Unsupported BAI2 implied currency scale.');
  const digits = currencyDigits(currency);
  const amounts = readSummary(account.slice(3), digits);
  let net = null;
  for (const fields of records) {
    const [type, code, amount] = fields;
    if (type !== '16') continue;
    requireField(/^[1-6]\d\d$/.test(code), 'Unsupported BAI2 detail direction.');
    requireField(/^\d+$/.test(amount), 'Expected unsigned BAI2 transaction amount.');
    const signed = minor(amount, digits) * (Number(code) < 400 ? 1n : -1n);
    net = (net ?? 0n) + signed;
    transactions?.push({ code, amount: signed, remittance: fields[textIndex(fields)] ?? '' });
  }
  if (net === null && amounts.has('100') && amounts.has('400')) net = amounts.get('100') - amounts.get('400');
  return report('BAI2', header, currency, net, amounts.get('010'), amounts.get('015'));
}
