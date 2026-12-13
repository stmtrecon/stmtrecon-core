# @stmtrecon/parser

Zero-dependency JavaScript parser and CLI for BAI2, MT940, ISO 20022 camt.053, NACHA and UK BACS Standard 18. Use the ESM SDK in JavaScript or TypeScript to reconcile balances, inspect remittance references and check payment totals on Node.js 20+.

## Quickstart

From the [source checkout](https://github.com/stmtrecon/stmtrecon-core), inspect a synthetic statement without installing anything.

```sh
node bin/stmtrecon.js inspect examples/bai2-multi-continuation.bai2
```

The report shows USD 5,000.00 opening, USD 1,275.00 in net movements and USD 6,275.00 closing. To use the released CLI on your own file, run `npx @stmtrecon/parser inspect statement.bai2 --json`. For offline use, install the package once with `npm install -g @stmtrecon/parser`, then run `stmtrecon inspect <file> [--json]`. File contents stay local.

| Exit | Meaning |
| --- | --- |
| 0 | Inspection succeeded and all applicable checks passed. |
| 2 | Inspection succeeded and found a balance, monetary control or transaction count mismatch. The full report goes to stdout. |
| 1 | Invalid arguments, unreadable input or parsing error. With `--json`, stderr contains a JSON error. |

## Four SDK recipes

In an application, install the SDK with `npm install @stmtrecon/parser`. The six synthetic files ship in the package and in the [examples directory](examples/README.md). To run any snippet below, save it as a `.mjs` file in the checkout root and run it with Node.js. In the checkout the package import resolves locally.

### 1. Recover a BAI2 reference split across two 88 records

```js
import { readFile } from 'node:fs/promises';
import { inspect } from '@stmtrecon/parser';

const data = await readFile('examples/bai2-multi-continuation.bai2');
const { transactions } = inspect(data, { transactions: true });
console.log(transactions.find(tx => tx.code === '165').remittance);
// Settlement for fabricated assemblies, invoice SYN/26-00417 installment 2
```

### 2. Extract SEPA remittance and counterparty from MT940 tag 86

```js
import { readFile } from 'node:fs/promises';
import { inspect } from '@stmtrecon/parser';

const data = await readFile('examples/mt940-sepa-structured-86.sta');
const { transactions, variance } = inspect(data, { transactions: true });
const { subfields } = transactions[0];
const join = pattern => subfields.filter(({ code }) => pattern.test(code)).map(f => f.text).join('');
console.log(join(/^2[0-9]$/));  // EREF+TEST-26-00417/SVWZ+INVOICE LOT-042/03
console.log(join(/^3[23]$/));   // Fictive Alloy Works GmbH
console.log(variance);          // 0.01
```

The first entry has value date `260128` and booking date `0129`. The later `RD` adds back the debit. The computed closing balance is EUR 2,415.75 and tag `:62F:` declares EUR 2,415.74.

### 3. Find a returned camt.053 collection by its original reference

```js
import { readFile } from 'node:fs/promises';
import { inspect } from '@stmtrecon/parser';

const data = await readFile('examples/camt053-iso20022-returns.xml');
const { transactions } = inspect(data, { transactions: true });
for (const detail of transactions.flatMap(entry => entry.details)) {
  if (['AM04', 'AC01'].includes(detail.returnReason)) {
    console.log(detail.endToEndId, detail.returnReason, detail.remittance.join(' '));
  }
}
// TEST-DD-052 AM04 Collection TEST-052 returned
```

Each row represents a booked `Ntry`. A batch booking can contain several `TxDtls`. The entry amount contributes once to the ledger, and each child retains its own references and return reason.

### 4. Verify NACHA batch totals and BACS submission totals

```js
import { readFile } from 'node:fs/promises';
import { inspect } from '@stmtrecon/parser';

for (const file of ['nacha-ach-batch-returns.ach', 'bacs18-uk-standard18.txt']) {
  const { format, net, controls } = inspect(await readFile('examples/' + file));
  for (const { field, actual, declared, matched } of controls) {
    if (!matched) throw new Error(`${format} ${field}: computed ${actual}, declared ${declared}`);
  }
  console.log(format, net, controls.length);
}
// NACHA 2350.92 6
// UK BACS 18 0.00 2
```

The BACS contra entries bring the net to zero. Checking debits and credits independently still detects offsetting errors in a trailer.

## API and reconciliation scope

`detectFormat(input)` identifies one UTF-8 file by its contents. `inspect(input)` returns `format`, `header`, `currency`, `opening`, `net`, `closing`, `balanced`, `variance` and `controls`. Both accept a string, Buffer or Uint8Array and throw on unsupported input. Pass `{ transactions: true }` as the second argument to `inspect` to add ordered transaction rows with signed decimal amounts.

Ledger variance is `opening + net - closing`. Amounts use integer arithmetic with up to 18 fractional places and are returned as decimal strings. Missing operands yield `null` for variance and balance status. For payment instructions, each monetary control reports `field`, `actual`, `declared`, `variance` and `matched`.

| Format | Scope per inspection |
| --- | --- |
| BAI2 | One group and account, one physical record per line. Ledger codes 010/015, signed type 16 details and currency-specific implied decimals. Summary-only net requires both 100 and 400. |
| MT940 | One statement or page. Booked balances 60F/M and 62F/M, signed 61 entries including RC/RD, multiline 86 narratives and ordered `?nn` subfields. |
| camt.053 | One statement and currency. OPBD/CLBD balances and booked entries. Explicit pending, informational and future entries are excluded. Reads default and prefixed XML namespaces. |
| pain.001 | One credit-transfer initiation and instructed currency. Outgoing amounts have negative signs. The parser checks declared control sums and transaction counts for the group and each payment block. |
| NACHA | Domestic USD checking/savings entries and prenotifications in PPD, CCD, WEB, TEL and CTX batches. Reads 94-column records with or without line breaks. Compares debit and credit totals at batch and file level. |
| UK BACS 18 | One GBP submission. Reads 100/106-column details, includes contra entries and compares UTL1 debit and credit totals. |

Inspection checks the financial fields above. The fixture tests also verify BAI2 trailer values, NACHA hashes and record counts. Clearing eligibility and full schema validation are outside the SDK's scope.

### Check a payment batch even when the file total matches

Run `node bin/stmtrecon.js inspect examples/pain001-count-mismatch.xml --json` from this checkout.
The three transfers add up to EUR 100.00. The group count and all monetary sums match. The two
payment blocks have their counts reversed, so the CLI returns 2. Earlier versions checked only the sums.

When a pain.001 file declares `NbOfTxs`, `inspect` adds `transactionCounts` alongside the existing
monetary `controls`. Each count check contains a `field`, integer `actual` and `declared` values,
the signed integer `variance` (actual minus declared) and a boolean `matched`. The parser counts
direct `CdtTrfTxInf` elements per `PmtInf` and their total for `GrpHdr`. It checks only declared
counts. The property is absent when no counts are declared. Invalid counts (anything other than
1–15 digits after trimming) raise a parse error and the CLI returns 1.

## MIT package and Air-Gapped Workspace

| Capability | @stmtrecon/parser | StmtRecon Air-Gapped Workspace |
| --- | --- | --- |
| License | MIT, free CLI and SDK | $39 individual (1 seat) or $149 team (5 seats), one-time |
| Runtime | Local Node.js, scriptable ESM and JSON | 100% browser-based, air-gapped processing after offline activation. Finance users can work without Node.js or cloud uploads. |
| Multiple statements | Call `inspect` once per file in your own loop | Batch import and merge in one workspace |
| Audit-ready export | JSON report for your own pipeline | Multi-sheet `.xlsx` workbook with `1_Executive_Summary`, `2_Transactions`, `3_Reconciliation_Audit` and `4_Raw_Metadata` |
| Reconciliation exceptions | Signed variance, mismatched controls and CLI exit 2 | Review expected and observed controls in the reconciliation audit sheet. [Workbook layout](https://stmtrecon.com/bai2-to-excel/) |

[Open the workspace](https://stmtrecon.com) · [License and pricing](https://stmtrecon.com/pricing/)

**Format guides** · [BAI2 continuation records](https://stmtrecon.com/guides/bai2-88-continuation-records-parsing/) · [MT940 structured tag 86](https://stmtrecon.com/guides/mt940-tag-86-structured-subfields/) · [camt.053 batch bookings](https://stmtrecon.com/guides/camt053-batch-booking-txdtls-guide/) · [NACHA entry hashes](https://stmtrecon.com/guides/nacha-entry-hash-calculation-explained/) · [BACS Standard 18 layout](https://stmtrecon.com/guides/uk-bacs-standard-18-record-layout/)

## Development

Run `npm test` in a checkout with Node.js 20+ to check the public API, CLI and synthetic fixtures.
No install step is needed. See [Contributing](CONTRIBUTING.md) to report a discrepancy with invented data.

Maintainers run `npm run test:release` in the release checkout to run the same suite plus the existing
Git identity, privacy and package checks. The npm `prepublishOnly` hook also runs this command.
Use `npm pack --dry-run` to inspect the npm file list and package size without publishing.
