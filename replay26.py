"""Replay 26 synthetic MT940 imports or check your own snapshots. Python 3.10+.

    python replay26.py
    python replay26.py --write-inputs inputs
    python replay26.py --actual actual --json

Without arguments, compare saved SQLite exports from two local runs against
independent expectations. This mode does not run an importer. It exits 0 when
the known differences and passing controls are reproduced.

For each generated directory, use a fresh, disposable EUR account 0000000001
at zero. Import 1.sta, then 2.sta into that account. The second statement
expands the first one on the same day. Record any warnings separately.
Only test systems that support such overlapping snapshots.

Export every row actually stored after the second import to actual/CASE/2.csv.
Use UTF-8 CSV with a header. Required fields are valueDate (YYMMDD), amount
(signed decimal with a dot), currency and ownerReference or bankReference.
Optional account and narrative fields are checked if present. Keep the same
columns across cases. Preserve multiplicity. Omit unobservable columns.

With --actual, exits are 0 for agreement on supplied fields, 1 for invalid
inputs, 2 for observed differences and 3 for insufficient coverage. Only
synthetic case IDs and aggregate results are reported. This fixture assumes
unique, stable references. It does not measure production incident rates.

No third-party packages, network access or real bank details required.
https://github.com/stmtrecon/stmtrecon-core
"""
# MIT License
#
# Copyright (c) 2026 StmtRecon Maintainers
#
# Permission is hereby granted, free of charge, to any person obtaining a copy
# of this software and associated documentation files (the "Software"), to deal
# in the Software without restriction, including without limitation the rights
# to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
# copies of the Software, and to permit persons to whom the Software is
# furnished to do so, subject to the following conditions:
#
# The above copyright notice and this permission notice shall be included in all
# copies or substantial portions of the Software.
#
# THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
# IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
# FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
# AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
# LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
# OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
# SOFTWARE.
from argparse import ArgumentParser, RawDescriptionHelpFormatter
from collections import Counter
import csv
from decimal import Decimal, localcontext
from itertools import permutations
from io import StringIO
import json
from pathlib import Path
import re
import sys

SITE = 'https://stmtrecon.github.io/stmtrecon-core/replay.html'
MATRIX = list(permutations(('31', '32', '33', '34')))
CASES = ['ordered', 'reversed'] + ['p-' + ''.join(p) for p in MATRIX]
CORE = {'amount', 'currency', 'valueDate'}
REFERENCES = {'bankReference', 'ownerReference'}
COLS = CORE | REFERENCES | {'account', 'narrative'}


# Captured after the second import. Values are ownerReference suffixes in
# persisted order, read from the original and the locally patched SQLite DB.
# One pair per input order, including all 4! permutations of the debit case.
SNAPSHOTS = {
    'ordered': ('17 18', '17 18'),
    'reversed': ('17 17', '17 18'),
    'p-31323334': ('32 34 33 34', '32 34 31 33'),
    'p-31323433': ('32 34 34 33', '32 34 31 33'),
    'p-31333234': ('32 34 32 34', '32 34 31 33'),
    'p-31333432': ('32 34 34 32', '32 34 31 33'),
    'p-31343233': ('32 34 32 33', '32 34 31 33'),
    'p-31343332': ('32 34 33 32', '32 34 31 33'),
    'p-32313334': ('32 34 33 34', '32 34 31 33'),
    'p-32313433': ('32 34 34 33', '32 34 31 33'),
    'p-32333134': ('32 34 31 34', '32 34 33 31'),
    'p-32333431': ('32 34 34 31', '32 34 33 31'),
    'p-32343133': ('32 34 31 33', '32 34 31 33'),
    'p-32343331': ('32 34 33 31', '32 34 33 31'),
    'p-33313234': ('32 34 32 34', '32 34 33 31'),
    'p-33313432': ('32 34 34 32', '32 34 33 31'),
    'p-33323134': ('32 34 31 34', '32 34 33 31'),
    'p-33323431': ('32 34 34 31', '32 34 33 31'),
    'p-33343132': ('32 34 31 32', '32 34 33 31'),
    'p-33343231': ('32 34 32 31', '32 34 33 31'),
    'p-34313233': ('32 34 32 33', '32 34 31 33'),
    'p-34313332': ('32 34 33 32', '32 34 31 33'),
    'p-34323133': ('32 34 31 33', '32 34 31 33'),
    'p-34323331': ('32 34 33 31', '32 34 33 31'),
    'p-34333132': ('32 34 31 32', '32 34 33 31'),
    'p-34333231': ('32 34 32 31', '32 34 33 31'),
}


def statement(case, first):
    short = case in ('ordered', 'reversed')
    if short:
        order = ['17'] if first else (['17', '18'] if case == 'ordered' else ['18', '17'])
        seq = 'FIRST' if first else 'FULL'
        opening, date, movement = '261215', '261216', 'C25,00'
        ending = 'C261216EUR' + ('25,00' if first else '50,00')
    else:
        order = ['32', '34'] if first else re.findall('..', case[2:])
        seq = 'EARLY' if first else 'EXPANDED'
        opening, date, movement = '260308', '260309', 'D13,75'
        ending = 'D260309EUR' + ('27,50' if first else '55,00')
    lines = [':20:' + seq, ':25:0000000001', ':28C:00001/001', ':60F:C' + opening + 'EUR0,00']
    for i in order:
        lines.extend([f':61:{date}{date[2:]}{movement}NTRFORDER{i}//BANK0{i}', ':86:FEE'])
    return '\n'.join(lines + [':62F:' + ending, ''])


def recording(case, stage):
    common = '261216,25.00' if case in ('ordered', 'reversed') else '260309,-13.75'
    ids = SNAPSHOTS[case][stage].split()
    return ('valueDate,amount,currency,narrative,ownerReference\n' +
            ''.join(f'{common},EUR,FEE,ORDER{i}\n' for i in ids))


def generate(root):
    root.mkdir(exist_ok=False)
    for case in CASES:
        folder = root / case
        folder.mkdir()
        for index in (1, 2):
            (folder / f'{index}.sta').write_bytes(statement(case, index == 1).encode('ascii'))
    return len(CASES)


def observe_file(file, short):
    if file.is_symlink() or file.parent.is_symlink() or not file.is_file() or file.stat().st_size > 1048576:
        raise ValueError('Expected regular CSV up to 1 MiB')
    with file.open(encoding='utf-8-sig', newline='') as f:
        return observe(f, short)


def observe(f, short):
    # This oracle is independent of the recorded CSVs and of row ordering.
    refs = ('17', '18') if short else ('31', '32', '33', '34')
    date, amount = ('261216', Decimal('25')) if short else ('260309', Decimal('-13.75'))
    with localcontext() as ctx:
        ctx.prec = 70
        rows = csv.DictReader(f, strict=True)
        fields = rows.fieldnames or []
        if not (CORE <= set(fields) <= COLS) or len(set(fields)) != len(fields):
            raise ValueError('Invalid headers')
        def key(row):
            return tuple(row[k] for k in fields)
        expected = Counter(key(dict(
            account='0000000001', valueDate=date, amount=amount, currency='EUR',
            narrative='FEE', ownerReference='ORDER'+i, bankReference='BANK0'+i
        )) for i in refs)
        actual, total, eur = Counter(), Decimal(0), True
        for row in rows:
            if None in row or None in row.values() or not re.fullmatch(r'[0-9]{6}', row['valueDate']):
                raise ValueError('Invalid CSV record')
            if not re.fullmatch(r'[+-]?[0-9]{1,36}(?:\.[0-9]{1,18})?', row['amount']):
                raise ValueError('Invalid amount')
            row['amount'] = Decimal(row['amount'])
            total += row['amount']
            eur = eur and row['currency'] == 'EUR'
            actual[key(row)] += 1
        totals_match = eur and total == amount * len(refs) and sum(actual.values()) == len(refs)
        status = 'DIFFERENT' if actual != expected else 'PASS' if REFERENCES.intersection(fields) else 'REVIEW'
        return status, totals_match, tuple(sorted(fields))


def report(root, stage, label):
    results = {}
    for case in CASES:
        try:
            short = case in ('ordered', 'reversed')
            if root is None:
                results[case] = observe(StringIO(recording(case, stage)), short)
            else:
                results[case] = observe_file(root / case / '2.csv', short)
        except (OSError, ValueError, csv.Error, ArithmeticError):
            results[case] = ('INVALID', False, ())
    states = Counter(v[0] for v in results.values())
    comparable = len({v[2] for v in results.values() if v[0] != 'INVALID'}) == 1
    hidden = [c for c,(status,ok,_) in results.items() if ok and status == 'DIFFERENT']
    witness = None
    for p in MATRIX:
        left = 'p-' + ''.join(p)
        if results[left][0] != 'PASS':
            continue
        for i in range(3):
            swap = list(p)
            swap[i], swap[i+1] = swap[i+1], swap[i]
            right = 'p-' + ''.join(swap)
            if right in hidden and results[left][2] == results[right][2]:
                witness = dict(passing=left, different=right, swapRows=[i+1, i+2])
                break
        if witness:
            break
    code = 1 if states['INVALID'] else 2 if states['DIFFERENT'] else 3 if states['REVIEW'] or not comparable else 0
    return dict(source=label, exit=code, statusCounts=dict(states), consistentColumns=comparable,
                twoRow=[results[c][0] for c in CASES[:2]],
                passingOrders=sum(results[c][0]=='PASS' for c in CASES[2:]),
                countAndTotalMatch=sum(ok for _,ok,_ in results.values()),
                hiddenDifferences=hidden, adjacentSwap=witness,
                nonPassing={k:v[0] for k,v in results.items() if v[0] != 'PASS'})


def markdown(reports):
    lines = ['## StmtRecon Replay · synthetic MT940 checks', '',
             '| Source | Ordered | Reversed | Four debits | Count + EUR total | Differences hidden by totals |',
             '|---|---|---|---:|---:|---:|']
    for r in reports:
        lines.append('| {} | {} | {} | {}/24 | {}/26 | {} |'.format(
            r['source'], *r['twoRow'], r['passingOrders'], r['countAndTotalMatch'], len(r['hiddenDifferences'])))
    for r in reports:
        w = r['adjacentSwap']
        if w:
            def link(key):
                k = w[key]
                return '['+' '.join(re.findall('..', k[2:]))+']('+SITE+'#'+k+'-en)'
            lines.extend(['', '**'+r['source']+'** · Swap rows {} and {}. '.format(*w['swapRows'])+
                          link('passing')+' passes. '+link('different')+' differs with the same count and total.'])
        if r['statusCounts'].get('INVALID') or r['statusCounts'].get('REVIEW') or not r['consistentColumns']:
            lines.extend(['', r['source']+' · Check missing files, inconsistent headers or reference coverage. Use --json for case IDs.'])
    lines.extend(['', 'Links show the built-in example in the browser. Your CSVs stay local. Only supplied fields are checked.',
                  'These related permutations measure one fixture family. They do not estimate incident frequency.'])
    return '\n'.join(lines)


def main():
    parser = ArgumentParser(description=__doc__, formatter_class=RawDescriptionHelpFormatter)
    source = parser.add_mutually_exclusive_group()
    source.add_argument('--write-inputs', type=Path, help='Create 26 cases in a new directory')
    source.add_argument('--actual', type=Path, help='Read one final snapshot per case from ROOT/<case>/2.csv')
    parser.add_argument('--json', action='store_true', help='Print machine-readable verdicts without cell values')
    args = parser.parse_args()
    if args.write_inputs:
        try:
            count = generate(args.write_inputs)
        except OSError:
            print('Use a new directory in a writable location. Existing files are never replaced.', file=sys.stderr)
            return 1
        print(json.dumps({'cases': count, 'files': 2 * count}) if args.json else
              f'Wrote {count} cases. Import 1.sta then 2.sta into a fresh test account for each case.')
        return 0
    if args.actual:
        reports = [report(args.actual, None, 'Your snapshots')]
        code = reports[0]['exit']
    else:
        reports = [report(None, i, name) for i, name in enumerate(('Before', 'After'))]
        before, after = reports
        ok = (before['twoRow'] == ['PASS', 'DIFFERENT'] and before['passingOrders'] == 4
              and before['countAndTotalMatch'] == 26 and len(before['hiddenDifferences']) == 21
              and before['consistentColumns'] and before['adjacentSwap'] and after['exit'] == 0)
        code = 0 if ok else 1
    if hasattr(sys.stdout, 'reconfigure'):
        sys.stdout.reconfigure(errors='replace')
    print(json.dumps(reports, indent=2) if args.json else markdown(reports))
    if not args.actual and not args.json:
        print('\nRecorded results reproduced.' if code == 0 else '\nUnexpected recorded results.')
    return code


if __name__ == '__main__':
    sys.exit(main())
