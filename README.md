# @stmtrecon/parser

Looking for a zero-install, air-gapped browser workspace to merge multiple statements and export audit-ready multi-tab Excel (.xlsx) workbooks? Use StmtRecon at https://stmtrecon.com

```sh
npx @stmtrecon/parser inspect statement.bai2
```

Inspect one local file from Node.js 20 or later. The MIT CLI and ESM SDK detect BAI2, MT940, camt.053, pain.001, NACHA and UK BACS 18 from their contents. Parsing runs in memory with zero external dependencies. The first npm installation needs access to the package or a local cache. Once installed, inspection runs offline.

## CLI

For a persistent installation, run `npm install -g @stmtrecon/parser`. Run `stmtrecon inspect <file>` for a table or append `--json` for a machine-readable report.

Try this synthetic fixture as `statement.bai2`:

```text
01,SENDER,RECEIVER,260101,0900,1,,,2/
02,RECEIVER,SENDER,1,260101,0900,USD,2/
03,0001,,010,10000,,,015,11250,,/
16,195,1500,Z,,,/
16,475,250,Z,,,/
49,23000,4/
98,23000,1,6/
99,23000,1,8/
```

```text
Format           BAI2
Currency         USD
Opening balance  100.00
Net movements    12.50
Closing balance  112.50
Variance         0.00
Balanced         true

Multi-tab Excel and batch processing: https://stmtrecon.com
```

Changing the declared closing balance from `11250` to `11249` yields `"balanced": false` and `"variance": "0.01"`. The CLI writes a complete report for a mismatch. Exit status **0** means inspection succeeded with all applicable checks passing, **2** means a balance or monetary control differs, and **1** means invalid arguments, unreadable input or a parsing error. With `--json`, errors go to stderr as JSON and reports go to stdout.

## JavaScript SDK

```sh
npm install @stmtrecon/parser
```

```js
import { readFile } from 'node:fs/promises';
import { detectFormat, inspect } from '@stmtrecon/parser';

const data = await readFile('statement.bai2');
const format = detectFormat(data); // "BAI2"
const report = inspect(data);      // Detects the format itself
console.log(report.balanced, report.variance);
```

Both functions accept a string, Buffer or Uint8Array containing one UTF-8 file. They throw an Error for unsupported input. Format detection identifies the record signature or XML message. Calling `inspect` also reads the financial fields.

```json
{
  "format": "BAI2",
  "header": { "creationDate": "260101", "asOfDate": "260101" },
  "currency": "USD",
  "opening": "100.00",
  "net": "12.50",
  "closing": "112.50",
  "balanced": true,
  "variance": "0.00",
  "controls": []
}
```

## Interpreting a report

`variance = opening + net - closing`. Positive variance means the computed closing balance exceeds the declaration. Amounts are decimal strings calculated with integer arithmetic. The parser preserves up to 18 fractional digits. A missing operand yields `null` for both `balanced` and `variance`. Payment instructions have no opening or closing ledger balance. Their `controls` array compares each available monetary total with its declaration and reports `actual`, `declared`, `variance` (actual minus declared) and `matched`.

| Format | Header and monetary fields inspected |
| --- | --- |
| BAI2 | One group and account. Creation and as-of dates, account or group currency (default USD), opening and closing ledger codes 010/015, signed net from 16 details. With summary-only files, both 100 and 400 are needed for net. Handles 03/88 continuation and currency-specific implied decimals. One physical record per line. |
| MT940 | One statement or page. Reference, statement number, booked balances 60F/M and 62F/M, and signed 61 entries including RC and RD reversals. |
| camt.053 | One statement. Group message ID, statement ID, account or amount currency, OPBD/CLBD booked balances and signed entry amounts. Transactions nested within an entry contribute through their parent entry. Explicit pending, informational and future entries are excluded. |
| pain.001 | One credit-transfer initiation, one instructed currency. Message ID, creation timestamp and outgoing instructed amounts (negative net). Group and payment-information control sums are checked when present. |
| NACHA | Domestic USD checking/savings entries in PPD, CCD, WEB, TEL or CTX batches. Creation date, file ID modifier, credits minus debits from the receiver perspective, including offset entries. Batch and file debit/credit totals are checked separately. Supports 94-column ASCII records with or without line breaks and standard padding. |
| UK BACS 18 | One domestic GBP submission. Processing day, 100/106-column detail records, credits minus debits at destination accounts, including contra entries. Checks UTL1 debit and credit totals separately. |

Amounts of different currencies cannot share a report. XML input accepts default and prefixed ISO 20022 namespaces and unqualified Document elements. Inspection covers the listed financial fields. Full schema validation, clearing eligibility, hash verification and transaction settlement are outside its scope.

## MIT CLI vs. StmtRecon Web

| Capability | MIT CLI / SDK | StmtRecon Web ($39 lifetime) |
| --- | --- | --- |
| Inspect a local file and check its arithmetic | Yes | Yes |
| Scriptable Node.js CLI, ESM API and JSON output | Included | Browser workspace |
| Zero-install, air-gapped browser workflow | — | Included |
| Merge files and detect cross-file duplicates | — | Included |
| Export audit-ready multi-tab Excel (.xlsx) workbooks | — | Included |

For batch processing and Excel exports, use [StmtRecon Web](https://stmtrecon.com).

## Development

Run `npm test` in the Git checkout to exercise the SDK, CLI and package identity audit. The audit reads local Git configuration, reachable commit history and the files listed by `npm pack --dry-run`.

Format references include the [SWIFT MT940 guide](https://www2.swift.com/knowledgecentre/rest/v1/publications/us9m_20190719/2.0/us9m_20190719.pdf), [ISO 20022 catalogue](https://www.iso20022.org/iso-20022-message-definitions), [ACH file layout](https://achdevguide.nacha.org/ach-file-details), [Bacs file layout](https://traded.enfield.gov.uk/public-assets/attach/6497/File-Upload-Format-Guide-BACs-Standard-18-FMS-.pdf) and [BAI2 record guide](https://www.nbc.ca/content/dam/bnc/outils-apps/entreprises/guides/guide-releve-compte-bai-en.pdf).
