import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { tmpdir, homedir } from 'node:os';
import { spawnSync } from 'node:child_process';
import { detectFormat, inspect } from '@stmtrecon/parser';

const root = fileURLToPath(new URL('../', import.meta.url));
const bai = [
  '01,SENDER,RECEIVER,260101,0900,1,,,2/', '02,RECEIVER,SENDER,1,260101,0900,USD,2/',
  '03,0001,,010,10000,,,015,11250,,/', '16,195,1500,Z,,,/', '16,475,250,Z,,,/',
  '49,23000,4/', '98,23000,1,6/', '99,23000,1,8/'
].join('\n');
const mt = [
  ':20:SYNTHETIC', ':25:0000', ':28C:1/1', ':60F:D260101EUR10,00',
  ':61:2601020102RD1,10NTRFREF', ':61:260102RCE0,20NTRFREF', ':62F:D260102EUR9,10'
].join('\r\n');

function xml(message, ns, body) {
  return '<?xml version="1.0"?><Document xmlns="urn:iso:std:iso:20022:tech:xsd:' + ns + '"><' + message + '>' +
    body + '</' + message + '></Document>';
}
function balance(code, amount, sign = 'CRDT') {
  return '<Bal><Tp><CdOrPrtry><Cd>' + code + '</Cd></CdOrPrtry></Tp><Amt Ccy="EUR">' + amount +
    '</Amt><CdtDbtInd>' + sign + '</CdtDbtInd></Bal>';
}
const camt = xml('BkToCstmrStmt', 'camt.053.001.08',
  '<GrpHdr><MsgId>TEST</MsgId></GrpHdr><Stmt><Id>1</Id>' + balance('OPBD', '0.10') + balance('CLBD', '0.30') +
  '<Ntry><Amt Ccy="EUR">0.20</Amt><CdtDbtInd>CRDT</CdtDbtInd><Sts><Cd>BOOK</Cd></Sts>' +
  '<NtryDtls><TxDtls><Amt Ccy="EUR">0.20</Amt></TxDtls></NtryDtls></Ntry>' +
  '<Ntry><Amt Ccy="EUR">10</Amt><CdtDbtInd>DBIT</CdtDbtInd><Sts>PDNG</Sts></Ntry></Stmt>');
const transfer = '<CdtTrfTxInf><Amt><InstdAmt Ccy="KWD">3.005</InstdAmt></Amt></CdtTrfTxInf>';
const pain = xml('CstmrCdtTrfInitn', 'pain.001.001.09', '<GrpHdr><MsgId>T&amp;1</MsgId>' +
  '<NbOfTxs>2</NbOfTxs><CtrlSum>6.010</CtrlSum></GrpHdr><PmtInf><CtrlSum>3.005</CtrlSum>' + transfer +
  '</PmtInf><PmtInf>' + transfer + '</PmtInf>');

function fixed(length, fields) {
  const chars = Array(length).fill(' ');
  for (const [start, value] of fields) chars.splice(start - 1, value.length, ...value);
  return chars.join('');
}
const ach = [
  fixed(94, [[1, '101'], [24, '2601010900A094101']]),
  fixed(94, [[1, '5200'], [51, 'CCD']]),
  fixed(94, [[1, '622'], [30, '0000003100']]), fixed(94, [[1, '7']]),
  fixed(94, [[1, '637'], [30, '0000000200']]),
  fixed(94, [[1, '8200'], [21, '000000000200000000003100']]),
  fixed(94, [[1, '9000001'], [32, '000000000200000000003100']]),
  ...Array(3).fill('9'.repeat(94))
].join('\n');

const bacs = [
  'VOL1'.padEnd(80), 'HDR1'.padEnd(80), 'HDR2'.padEnd(80),
  fixed(80, [[1, 'UHL1 26001'], [21, '00']]),
  fixed(100, [[1, '00000000000000099'], [36, '00000001001']]),
  fixed(100, [[1, '00000000000000017'], [36, '00000000021']]),
  'EOF1'.padEnd(80), 'EOF2'.padEnd(80), 'UTL10000000000021000000000100100000010000001'.padEnd(80)
].join('\r\n');

for (const [format, content, currency, net, balanced, variance] of [
  ['BAI2', bai, 'USD', '12.50', true, '0.00'],
  ['MT940', mt, 'EUR', '0.90', true, '0.00'],
  ['camt.053', camt, 'EUR', '0.20', true, '0.00'],
  ['pain.001', pain, 'KWD', '-6.010', null, null],
  ['NACHA', ach, 'USD', '29.00', null, null],
  ['UK BACS 18', bacs, 'GBP', '9.80', null, null]
]) {
  test(format + ' detection, header, amounts and reconciliation', () => {
    const bytes = Buffer.from('\uFEFF' + content + '\r\n');
    assert.equal(detectFormat(bytes), format);
    const result = inspect(bytes);
    assert.deepEqual([result.format, result.currency, result.net, result.balanced, result.variance],
      [format, currency, net, balanced, variance]);
    assert.ok(Object.values(result.header).some(Boolean));
    if (balanced === null) {
      assert.equal(result.opening, null);
      assert.equal(result.closing, null);
      assert.ok(result.controls.length >= 2 && result.controls.every(check => check.matched));
    }
  });
}

test('ledger variance retains its sign and large exact decimals', () => {
  const mismatch = inspect(bai.replace('015,11250', '015,11249'));
  assert.deepEqual([mismatch.balanced, mismatch.variance], [false, '0.01']);
  const large = camt.replace('0.10', '9007199254740993.1001').replace('0.30', '9007199254740993.3002');
  assert.equal(inspect(large).variance, '-0.0001');
});

test('BAI2 summary continuations, implied currency scale and missing net', () => {
  const summary = bai.replace('USD', 'JPY').replace('010,10000,,,015,11250,,/', '010,10000,,,015,11250,,/\n88,100,1500,,,400,250,,/')
    .split('\n').filter(line => !line.startsWith('16,')).join('\n');
  assert.equal(inspect(summary).net, '1250');
  assert.equal(inspect(summary).balanced, true);
  assert.equal(inspect(summary.replace('400,250', '470,250')).net, null);
  assert.equal(inspect(summary.replace('010,10000', '040,10000')).balanced, null);
  assert.throws(() => inspect(bai.replace('16,195', '16,999')), /direction/);
});

test('BAI2 detail continuations respect availability fields and literal punctuation in text', () => {
  const data = bai.replace('16,195,1500,Z,,,/', '16,195/\n88,1500,D,1,2,1500,BANK/\n88,REF,Lot/\n88,42, part 2/');
  const { transactions, ...summary } = inspect(data, { transactions: true });
  assert.deepEqual(summary, inspect(bai));
  assert.deepEqual(summary, inspect(data));
  assert.deepEqual(transactions.map(tx => tx.remittance), ['Lot/42, part 2/', '']);
});

test('XML namespaces, scoped amounts, optional controls and unsupported input', () => {
  const prefixed = camt.replace(/<(\/?)([A-Za-z])/g, '<$1iso:$2').replace('xmlns=', 'xmlns:iso=');
  assert.deepEqual(inspect(prefixed), inspect(camt));
  assert.equal(inspect(pain).header.messageId, 'T&1');
  assert.deepEqual(inspect(pain, { transactions: true }).transactions.map(tx => tx.amount), ['-3.005', '-3.005']);
  assert.equal(inspect(pain.replaceAll(/<CtrlSum>.*?<\/CtrlSum>/g, '')).controls.length, 0);
  assert.equal(inspect(pain.replace('6.010', '6.020')).controls.at(-1).variance, '-0.010');
  assert.equal(inspect(camt.replace(balance('OPBD', '0.10'), '')).balanced, null);
  assert.throws(() => inspect(pain.replace('Ccy="KWD"', 'Ccy="JPY"')), /currencies/);
  assert.throws(() => inspect(camt.replace('<Document', '<!DOCTYPE Document><Document')), /XML/);
  assert.throws(() => inspect(camt.replace('</Stmt>', '</Other>')), /XML/);
  assert.throws(() => inspect(camt.replace('</Stmt>', '</Stmt><Stmt/>')), /Repeated/);
  assert.throws(() => detectFormat('format: BAI2'), /Unrecognized/);
});

test('independent payment controls detect offsetting errors, including packed ACH records', () => {
  assert.deepEqual(inspect(ach.replaceAll('\n', '')), inspect(ach));
  const damaged = ach.replace('9000001' + ' '.repeat(24) + '000000000200000000003100',
    '9000001' + ' '.repeat(24) + '000000000210000000003110');
  assert.deepEqual(inspect(damaged).controls.slice(-2).map(check => check.variance), ['-0.10', '-0.10']);
  assert.equal(inspect(bacs.replace('UTL10000000000021', 'UTL10000000000000')).controls[0].variance, '0.21');
  assert.throws(() => inspect(ach.replace('622', '699')), /transaction code/);
  assert.throws(() => inspect(bacs.replace('00000000000000099', '000000000000000ZZ')), /transaction code/);
});

test('CLI emits the documented table, JSON and exit codes', t => {
  const dir = mkdtempSync(join(tmpdir(), 'stmtrecon-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, 'example.dat');
  const run = (...args) => spawnSync(process.execPath, [join(root, 'bin/stmtrecon.js'), 'inspect', ...args], { encoding: 'utf8' });
  writeFileSync(path, bai);
  const human = run(path);
  assert.equal(human.status, 0);
  assert.match(human.stdout, /^Opening balance\s+100\.00$/m);
  assert.match(human.stdout, /^Closing balance\s+112\.50$/m);
  assert.match(human.stdout, /^Balanced\s+true$/m);
  const json = run(path, '--json');
  assert.equal(json.status, 0);
  assert.deepEqual(JSON.parse(json.stdout), inspect(bai));
  writeFileSync(path, bai.replace('015,11250', '015,11249'));
  const mismatch = run(path, '--json');
  assert.equal(mismatch.status, 2);
  assert.equal(JSON.parse(mismatch.stdout).variance, '0.01');
  writeFileSync(path, pain.replace('6.010', '6.020'));
  assert.equal(run(path).status, 2);
  assert.equal(run(path, path).status, 1);
  const missing = run(join(dir, 'missing'), '--json');
  assert.equal(missing.status, 1);
  assert.equal(missing.stdout, '');
  assert.ok(JSON.parse(missing.stderr).error);
  assert.ok(!missing.stderr.includes(dir));
});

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
    ...['README.md', 'bai2-multi-continuation.bai2', 'mt940-sepa-structured-86.sta', 'camt053-iso20022-returns.xml',
      'nacha-ach-batch-returns.ach', 'bacs18-uk-standard18.txt'].map(name => 'examples/' + name)];
  assert.ok(pack.files.length === allowed.length && allowed.every(path => pack.files.some(item => item.path === path)),
    'Unexpected package contents');
  for (const path of allowed) audit(readFileSync(join(root, path), 'utf8'));
  assert.equal(pack.bundled.length, 0);
});
