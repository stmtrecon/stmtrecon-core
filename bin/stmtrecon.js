#!/usr/bin/env node
import { readFile } from 'node:fs/promises';
import { inspect } from '../src/index.js';

const usage = 'Usage: stmtrecon inspect <file> [--json]';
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
  const [command, file, option] = args;
  if (command !== 'inspect' || !file || file.startsWith('-') || args.length > 3 || (option && option !== '--json')) {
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
