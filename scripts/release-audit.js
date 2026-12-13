import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { homedir } from 'node:os';
import { spawnSync } from 'node:child_process';

const root = fileURLToPath(new URL('../', import.meta.url));

test('OPSEC: release identity, Git configuration and history, npm dry-run and package contents', () => {
  const brand = 'StmtRecon Maintainers';
  const email = 'support@stmtrecon.com';
  const repo = 'https://github.com/stmtrecon/stmtrecon-core';
  const manifest = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
  assert.deepEqual(manifest.repository, { type: 'git', url: 'git+' + repo + '.git' });
  assert.ok(manifest.author === brand + ' <' + email + '>' && manifest.bugs.url === repo + '/issues' &&
    manifest.homepage === 'https://stmtrecon.com' && !manifest.contributors && !manifest.maintainers,
    'Unexpected package identity');

  // Never echo a value that triggered the privacy audit into the build log.
  const localNames = [homedir(), root].map(path => /(?:^|[\\/])(?:Users|home)[\\/]([^\\/]+)/i.exec(path)?.[1])
    .filter(name => name && !['runner', 'user', 'node', 'test', 'admin', 'public'].includes(name.toLowerCase()));
  function audit(text) {
    assert.ok(!/(?:[A-Z]:[\\/](?:Users|Documents and Settings)[\\/]|\/(?:home|Users)\/)[^\s\\/]+/i.test(text),
      'Local profile path detected');
    const words = new Set(text.toLowerCase().split(/[^a-z0-9_-]+/));
    assert.ok(localNames.every(name => !words.has(name.toLowerCase())), 'Local profile name detected');
    const emails = text.match(/[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/gi) ?? [];
    assert.ok(emails.every(item => item === email), 'Unexpected email address detected');
  }
  function command(file, args) {
    const result = spawnSync(file, args, { cwd: root, encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 });
    assert.ok(result.status === 0, 'Audit subprocess failed');
    audit(result.stderr);
    audit(result.stdout);
    return result.stdout;
  }
  const config = command('git', ['config', '--local', '--null', '--list']);
  for (const entry of config.split('\0').filter(Boolean)) {
    const split = entry.indexOf('\n');
    const key = entry.slice(0, split);
    const value = entry.slice(split + 1);
    if (/^(?:user|author|committer)\.name$/i.test(key)) assert.ok(value === brand, 'Unexpected Git identity');
    if (/^(?:user|author|committer)\.email$/i.test(key)) assert.ok(value === email, 'Unexpected Git email');
  }
  const history = command('git', ['log', '--all', '--no-notes', '--format=%an%x00%ae%x00%cn%x00%ce']);
  for (const line of history.trimEnd().split(/\r?\n/).filter(Boolean)) {
    assert.ok(line === [brand, email, brand, email].join('\0'), 'Unexpected commit author or committer');
  }
  command('git', ['log', '--all', '--format=full', '--name-only']);
  const files = command('git', ['ls-files', '--cached', '--others', '--exclude-standard', '-z']);
  for (const path of files.split('\0').filter(Boolean)) audit(readFileSync(join(root, path), 'utf8'));

  const npm = process.env.npm_execpath;
  const fallback = join(dirname(process.execPath), 'node_modules/npm/bin/npm-cli.js');
  const listing = command(process.execPath, [npm || fallback, 'pack', '--dry-run', '--json', '--ignore-scripts']);
  const [pack] = JSON.parse(listing);
  assert.equal(pack.id, '@stmtrecon/parser@1.0.1');
  const allowed = ['LICENSE', 'README.md', 'package.json', 'bin/stmtrecon.js', 'src/index.js', 'src/report.js',
    'src/xml.js', ...['bacs', 'bai2', 'camt053', 'mt940', 'nacha', 'pain001'].map(name => 'src/parsers/' + name + '.js'),
    ...['README.md', 'bai2-multi-continuation.bai2', 'mt940-sepa-structured-86.sta', 'camt053-iso20022-returns.xml', 'pain001-count-mismatch.xml',
      'nacha-ach-batch-returns.ach', 'bacs18-uk-standard18.txt'].map(name => 'examples/' + name)];
  assert.ok(pack.files.length === allowed.length && allowed.every(path => pack.files.some(item => item.path === path)),
    'Unexpected package contents');
  for (const path of allowed) audit(readFileSync(join(root, path), 'utf8'));
  assert.equal(pack.bundled.length, 0);
});
