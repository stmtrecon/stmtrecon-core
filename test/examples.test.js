import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { detectFormat, inspect } from '@stmtrecon/parser';

function example(file, format, count) {
  const input = readFileSync(new URL('../examples/' + file, import.meta.url));
  assert.equal(detectFormat(input), format);
  const { transactions, ...report } = inspect(input, { transactions: true });
  assert.equal(transactions.length, count);
  assert.deepEqual(report, inspect(input));
  const lines = input.toString('ascii').replace(/\r?\n$/, '').split(/\r?\n/);
  return { report, transactions, lines };
}

test('BAI2 rejoins each 88 into its own transaction and reconciles physical trailers', () => {
  const { report, transactions, lines } = example('bai2-multi-continuation.bai2', 'BAI2', 4);
  assert.deepEqual(transactions.map(tx => [tx.code, tx.amount]), [
    ['165', '1250.00'], ['195', '375.50'], ['475', '-250.00'], ['495', '-100.50']
  ]);
  assert.equal(transactions[0].remittance, 'Settlement for fabricated assemblies, invoice SYN/26-00417 installment 2');
  assert.equal(transactions[1].remittance, 'Incoming wire SYN/26-00418');
  assert.deepEqual([report.opening, report.net, report.closing, report.balanced], ['5000.00', '1275.00', '6275.00', true]);
  const fields = lines[2].slice(0, -1).split(',');
  const summary = [3, 7, 11, 15].map(i => [fields[i], Number(fields[i + 1])]);
  assert.deepEqual(summary, [['010', 500000], ['015', 627500], ['100', 162550], ['400', 35050]]);
  const details = lines.filter(line => line.startsWith('16,'));
  const total = summary.reduce((sum, [, amount]) => sum + amount, 0)
    + details.reduce((sum, line) => sum + Number(line.split(',')[2]), 0);
  assert.deepEqual(lines.slice(-3), [
    `49,${total},${lines.length - 4}/`, `98,${total},1,${lines.length - 2}/`, `99,${total},1,${lines.length}/`
  ]);
});

test('MT940 reconstructs ordered SEPA fields, dates and a reversal with a one-cent variance', () => {
  const { report, transactions } = example('mt940-sepa-structured-86.sta', 'MT940', 3);
  assert.deepEqual(transactions.map(tx => [tx.mark, tx.amount]), [['C', '415.75'], ['D', '-90.00'], ['RD', '90.00']]);
  const [first] = transactions;
  assert.deepEqual([first.valueDate, first.bookingDate], ['260128', '0129']);
  const join = pattern => first.subfields.filter(f => pattern.test(f.code)).map(f => f.text).join('');
  assert.equal(join(/^2\d$/), 'EREF+TEST-26-00417/SVWZ+INVOICE LOT-042/03');
  assert.deepEqual(first.subfields.filter(f => /^3/.test(f.code)).map(f => f.text),
    ['TSTXDE00XXX', 'DE00000000000000000002', 'Fictive Alloy', ' Works GmbH']);
  assert.deepEqual([report.net, report.closing, report.balanced, report.variance], ['415.75', '2415.74', false, '0.01']);
});

test('camt.053 groups three original references under two bookings and locates the return', () => {
  const { report, transactions } = example('camt053-iso20022-returns.xml', 'camt.053', 2);
  assert.deepEqual(transactions.map(tx => tx.amount), ['250.25', '-75.00']);
  const details = transactions.flatMap(tx => tx.details);
  assert.equal(details.length, 3);
  assert.deepEqual(details.map(tx => [tx.endToEndId, tx.returnReason]), [
    ['TEST-LOT-417', null], ['TEST-LOT-418', null], ['TEST-DD-052', 'AM04']
  ]);
  assert.deepEqual(details[0].remittance, ['Invoice TEST-417', 'Assembly lot 3']);
  assert.deepEqual([report.net, report.closing, report.balanced], ['175.25', '1175.25', true]);
});

test('NACHA checks the two batches, addenda linkage, entry hashes, block counts and padding', () => {
  const { report, transactions, lines } = example('nacha-ach-batch-returns.ach', 'NACHA', 4);
  assert.deepEqual(transactions.map(tx => [tx.batch, tx.code, tx.amount]), [
    [1, '22', '2345.67'], [1, '27', '-97.25'], [1, '32', '30.00'], [2, '22', '72.50']
  ]);
  assert.deepEqual(transactions.map(tx => tx.addenda), [
    [{ type: '05', data: 'Invoice TEST-417 installment 2' }], [], [],
    [{ type: '05', data: 'Refund for returned goods, credit note TEST-049' }]
  ]);
  assert.equal(report.net, '2350.92');
  assert.deepEqual(report.controls.map(c => [c.field, c.actual, c.matched]), [
    ['batch 1 debits', '97.25', true], ['batch 1 credits', '2375.67', true],
    ['batch 2 debits', '0.00', true], ['batch 2 credits', '72.50', true],
    ['file debits', '97.25', true], ['file credits', '2448.17', true]
  ]);
  assert.ok(lines.every(line => /^[ -~]{94}$/.test(line)));
  let batchHash = 0, batchCount = 0, fileHash = 0, fileCount = 0;
  for (const [i, line] of lines.entries()) {
    if (line[0] === '6') {
      batchHash += Number(line.slice(3, 11));
      batchCount++;
      assert.equal(line[78], lines[i + 1][0] === '7' ? '1' : '0');
    } else if (line[0] === '7') {
      batchCount++;
      assert.equal(line.slice(83), '0001' + lines[i - 1].slice(-7));
    } else if (line[0] === '8') {
      assert.equal(Number(line.slice(4, 10)), batchCount);
      assert.equal(Number(line.slice(10, 20)), batchHash % 1e10);
      fileCount += batchCount;
      fileHash += batchHash;
      batchCount = batchHash = 0;
    }
  }
  const trailerIndex = lines.findIndex(line => line.startsWith('900'));
  const trailer = lines[trailerIndex];
  assert.equal(Number(trailer.slice(1, 7)), 2);
  assert.equal(Number(trailer.slice(7, 13)), lines.length / 10);
  assert.equal(lines.length, Math.ceil((trailerIndex + 1) / 10) * 10);
  assert.ok(lines.slice(trailerIndex + 1).every(line => line === '9'.repeat(94)));
  assert.equal(Number(trailer.slice(13, 21)), fileCount);
  assert.equal(Number(trailer.slice(21, 31)), fileHash % 1e10);
  assert.deepEqual(inspect(lines.join(''), { transactions: true }).transactions, transactions);
});

test('BACS distinguishes offsetting contra records and reconciles UTL1 counts and totals', () => {
  const { report, transactions, lines } = example('bacs18-uk-standard18.txt', 'UK BACS 18', 5);
  const data = lines.filter(line => /^\d/.test(line));
  assert.ok(data.every(line => line.length === 100));
  const labels = lines.filter(line => /^\D/.test(line));
  assert.ok(labels.every(line => line.length === 80));
  assert.deepEqual(labels.map(line => line.slice(0, 4)), ['VOL1', 'HDR1', 'HDR2', 'UHL1', 'EOF1', 'EOF2', 'UTL1']);
  assert.deepEqual(transactions.map(tx => [tx.code, tx.amount, tx.contra]), [
    ['99', '175.35', false], ['17', '-175.35', true], ['01', '-70.50', false],
    ['17', '-23.00', false], ['99', '93.50', true]
  ]);
  assert.equal(transactions[3].reference, 'TEST-MANDATE-52');
  assert.equal(report.net, '0.00');
  assert.deepEqual(report.controls.map(c => [c.field, c.actual, c.matched]),
    [['file debits', '268.85', true], ['file credits', '268.85', true]]);
  const debits = data.filter(line => ['01', '17'].includes(line.slice(15, 17))).length;
  assert.equal(Number(lines.at(-1).slice(30, 37)), debits);
  assert.equal(Number(lines.at(-1).slice(37, 44)), data.length - debits);
});
