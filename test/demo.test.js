import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';

const cli = fileURLToPath(new URL('../bin/stmtrecon.js', import.meta.url));
const run = (...args) => spawnSync(process.execPath, [cli, ...args], { cwd: tmpdir(), encoding: 'utf8' });

test('demo reads bundled examples regardless of the working directory', () => {
  for (const [name, format, status] of [
    ['bai2', 'BAI2', 0], ['mt940', 'MT940', 2], ['camt053', 'camt.053', 0],
    ['pain001', 'pain.001', 2], ['nacha', 'NACHA', 0], ['bacs', 'UK BACS 18', 0]
  ]) {
    const result = run('demo', name, '--json');
    assert.equal(result.status, status, name);
    assert.equal(result.stderr, '');
    const report = JSON.parse(result.stdout);
    assert.equal(report.format, format);
    if (name === 'pain001') assert.deepEqual(report.transactionCounts.map(c => c.variance), [-1, 1, 0]);
  }
  assert.equal(JSON.parse(run('demo', '--json').stdout).closing, '6275.00');
  assert.match(run('demo').stdout, /Balanced\s+true/);
  assert.match(run('--help').stdout, /demo \[format\]/);
});

test('demo accepts only sample names and preserves inspect argument checks', () => {
  for (const args of [['demo', '../package.json'], ['demo', 'constructor'], ['demo', 'bai2', 'extra'],
    ['inspect'], ['demo', '--json'], ['inspect', 'input', 'unexpected']]) {
    const result = run(...args, '--json');
    assert.equal(result.status, 1);
    assert.equal(result.stdout, '');
    assert.match(JSON.parse(result.stderr).error, /^Usage:/);
  }
});
