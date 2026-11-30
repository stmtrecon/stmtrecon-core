import { bai2 } from './parsers/bai2.js';
import { mt940 } from './parsers/mt940.js';
import { camt053 } from './parsers/camt053.js';
import { pain001 } from './parsers/pain001.js';
import { nacha } from './parsers/nacha.js';
import { bacs } from './parsers/bacs.js';
import { child, readXml } from './xml.js';
import { currencyDigits, display, requireField } from './report.js';

function identify(input) {
  requireField(typeof input === 'string' || input instanceof Uint8Array, 'Expected text or UTF-8 bytes.');
  const decoded = typeof input === 'string' ? input : new TextDecoder('utf-8', { fatal: true }).decode(input);
  const text = decoded.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').replace(/^\n+|\n+$/g, '');
  if (text.trimStart().startsWith('<')) {
    const root = readXml(text);
    requireField(root.name === 'Document', 'Expected an ISO 20022 Document.');
    for (const [format, tag, parse] of [
      ['camt.053', 'BkToCstmrStmt', camt053], ['pain.001', 'CstmrCdtTrfInitn', pain001]
    ]) {
      const message = child(root, tag);
      if (!message) continue;
      requireField(root.children.length === 1, 'Expected one ISO 20022 message.');
      const prefix = 'urn:iso:std:iso:20022:tech:xsd:' + format + '.';
      requireField(!root.namespace || (root.namespace.startsWith(prefix) &&
        /^\d{3}\.\d{2}$/.test(root.namespace.slice(prefix.length))), 'Unexpected ISO 20022 namespace.');
      return { format, parse, body: message };
    }
  } else {
    if (/^01,/.test(text)) return { format: 'BAI2', parse: bai2, body: text };
    if (/^(?:VOL1|HDR1|UHL1)/.test(text)) return { format: 'UK BACS 18', parse: bacs, body: text };
    if (/^101/.test(text)) return { format: 'NACHA', parse: nacha, body: text };
    if (/^:60[FM]:/m.test(text) && /^(?:\{[124]:|:(?:20|25|28C|60[FM]):)/.test(text)) {
      const swiftType = /\{2:[IO](\d{3})/.exec(text);
      requireField(!swiftType || swiftType[1] === '940', 'Unsupported SWIFT message type.');
      return { format: 'MT940', parse: mt940, body: text };
    }
  }
  throw new Error('Unrecognized file format.');
}

export function detectFormat(input) {
  return identify(input).format;
}

export function inspect(input, options) {
  const { parse, body } = identify(input);
  if (options?.transactions !== true) return parse(body);
  const transactions = [];
  const summary = parse(body, transactions);
  const digits = summary.currency ? currencyDigits(summary.currency) : 2;
  for (const row of transactions) row.amount = display(row.amount, digits);
  return { ...summary, transactions };
}
