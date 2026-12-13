#!/usr/bin/env node
import { readFile } from 'node:fs/promises';
import { inspect } from '../src/index.js';

const examples = new Map([
  ['bai2', 'bai2-multi-continuation.bai2'],
  ['mt940', 'mt940-sepa-structured-86.sta'],
  ['camt053', 'camt053-iso20022-returns.xml'],
  ['pain001', 'pain001-count-mismatch.xml'],
  ['nacha', 'nacha-ach-batch-returns.ach'],
  ['bacs', 'bacs18-uk-standard18.txt']
]);
const usage = [
  'Usage: stmtrecon inspect <file> [--json]',
  '       stmtrecon demo [format] [--json]',
  '',
  'Synthetic examples (default bai2): ' + [...examples.keys()].join(', '),
  'mt940 and pain001 intentionally report a mismatch (exit 2).'
].join('\n');
const args = process.argv.slice(2);
const json = args.includes('--json');

function table(result) {
  const rows = [
    ['Format', result.format], ['Currency', result.currency], ['Opening balance', result.opening],
    ['Net movements', result.net], ['Closing balance', result.closing], ['Variance', result.variance],
    ['Balanced', result.balanced]
  ];
  for (const check of result.controls) {
    rows.push([check.field, check.matched ? 'matched' : 'mismatch (variance ' + check.variance + ')']);
  }
  for (const check of result.transactionCounts ?? []) {
    const status = check.matched ? 'matched' : 'mismatch';
    rows.push([check.field, status + ' (actual ' + check.actual + ', declared ' + check.declared + ')']);
  }
  const width = rows.reduce((longest, [label]) => Math.max(longest, label.length), 0);
  return rows.map(([label, value]) => label.padEnd(width) + '  ' + (value ?? 'N/A')).join('\n') +
    '\n\nMulti-tab Excel and batch processing: https://stmtrecon.com';
}

async function main() {
  if (args.length === 1 && ['--help', '-h'].includes(args[0])) {
    console.log(usage);
    return;
  }
  const [command, ...parameters] = args;
  if (parameters.at(-1) === '--json') parameters.pop();
  if (parameters.length > 1) throw new Error(usage);
  let [file] = parameters;
  if (command === 'demo') {
    const example = examples.get(file ?? 'bai2');
    if (!example) throw new Error(usage);
    file = new URL('../examples/' + example, import.meta.url);
  } else if (command !== 'inspect' || !file || file.startsWith('-')) {
    throw new Error(usage);
  }
  let data;
  try {
    data = await readFile(file);
  } catch {
    throw new Error('Cannot read the input file.');
  }
  const result = inspect(data);
  console.log(json ? JSON.stringify(result, null, 2) : table(result));
  if (result.balanced === false || result.controls.some(check => !check.matched) ||
      result.transactionCounts?.some(check => !check.matched)) process.exitCode = 2;
}

main().catch(error => {
  console.error(json ? JSON.stringify({ error: error.message }) : error.message);
  process.exitCode = 1;
});
