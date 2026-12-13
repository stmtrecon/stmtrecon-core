import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { inspect } from '@stmtrecon/parser';

const xml = readFileSync(new URL('../examples/pain001-count-mismatch.xml', import.meta.url), 'utf8');
const correct = xml.replace('<NbOfTxs>1<', '<NbOfTxs>2<').replace('<NbOfTxs>2<', '<NbOfTxs>1<');
const noCounts = xml.replaceAll(/<NbOfTxs>.*?<\/NbOfTxs>/g, '');

test('pain.001 checks batches independently even when money and group counts match', () => {
  const { transactions, ...summary } = inspect(Buffer.from(xml), { transactions: true });
  assert.deepEqual(summary, inspect(xml));
  assert.equal(summary.net, '-100.00');
  assert.deepEqual(transactions.map(t => t.amount), ['-60.00', '-15.00', '-25.00']);
  assert.deepEqual(summary.controls.map(c => c.matched), [true, true, true]);
  assert.deepEqual(summary.transactionCounts, [
    { field: 'payment 1 transactions', actual: 1, declared: 2, variance: -1, matched: false },
    { field: 'payment 2 transactions', actual: 2, declared: 1, variance: 1, matched: false },
    { field: 'group transactions', actual: 3, declared: 3, variance: 0, matched: true }
  ]);
});

test('pain.001 checks only declared counts in their own namespace and scope', () => {
  assert.ok(!Object.hasOwn(inspect(noCounts), 'transactionCounts'));
  const onlyGroup = noCounts.replace('</GrpHdr>', '<NbOfTxs>4</NbOfTxs></GrpHdr>')
    .replace('<PmtInf>', '<PmtInf><other:NbOfTxs xmlns:other="urn:demo">5</other:NbOfTxs>');
  assert.deepEqual(inspect(onlyGroup).transactionCounts, [
    { field: 'group transactions', actual: 3, declared: 4, variance: -1, matched: false }
  ]);
  const onlyBatch = noCounts.replace('<PmtInf>', '<PmtInf><NbOfTxs>0001</NbOfTxs>');
  assert.deepEqual(inspect(onlyBatch).transactionCounts, [
    { field: 'payment 1 transactions', actual: 1, declared: 1, variance: 0, matched: true }
  ]);
});

test('pain.001 distinguishes malformed counts from valid but inconsistent integers', () => {
  const change = value => xml.replace('<NbOfTxs>3<', '<NbOfTxs>' + value + '<');
  for (const bad of ['', '3.0', '3e0', '+3', '-1', '1234567890123456', 'X']) {
    assert.throws(() => inspect(change(bad)), /NbOfTxs/);
  }
  assert.throws(() => inspect(change('3</NbOfTxs><NbOfTxs>3')), /Repeated XML field NbOfTxs/);
  assert.equal(inspect(change('999999999999999')).transactionCounts.at(-1).variance, -999999999999996);
  assert.equal(inspect(change('0')).transactionCounts.at(-1).matched, false);
});

test('CLI reports counts separately, returns 2 on mismatch and 1 on invalid input', t => {
  const dir = mkdtempSync(join(tmpdir(), 'counts-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, 'input.xml');
  const cli = fileURLToPath(new URL('../bin/stmtrecon.js', import.meta.url));
  function run(input, ...flags) {
    writeFileSync(file, input);
    return spawnSync(process.execPath, [cli, 'inspect', file, ...flags], { encoding: 'utf8' });
  }
  const mismatch = run(xml, '--json');
  assert.equal(mismatch.status, 2);
  assert.equal(mismatch.stderr, '');
  assert.deepEqual(JSON.parse(mismatch.stdout), inspect(xml));
  assert.match(run(xml).stdout, /payment 1 transactions\s+mismatch.*1.*2/);
  assert.equal(run(correct).status, 0);
  assert.equal(run(noCounts).status, 0);
  assert.equal(run(correct.replace('>3</NbOfTxs>', '>4</NbOfTxs>')).status, 2);
  assert.equal(run(correct.replace('100.00', '100.01')).status, 2);
  const invalid = run(xml.replace('>3</NbOfTxs>', '>3.0</NbOfTxs>'), '--json');
  assert.equal(invalid.status, 1);
  assert.equal(invalid.stdout, '');
  assert.match(JSON.parse(invalid.stderr).error, /NbOfTxs/);
});
