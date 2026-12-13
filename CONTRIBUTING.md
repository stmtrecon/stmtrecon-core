# Contributing to StmtRecon Core

The parser and its tests run locally with Node.js 20 or newer. From a Git checkout, run `npm test`.
You can also run one file with `node --test test/pain-counts.test.js`. No dependencies or network access are needed.

## Report a discrepancy

Start from an [invented example](examples/README.md). Replace just enough fields to reproduce the behavior.
Do not post real statements, screenshots of banking systems, customer data, account numbers or production logs.
Changing a name in a real file may leave sensitive details in references and free text.

1. State the format, the version of the parser and the Node.js version.
2. Describe the minimum synthetic change. Include the expected calculation and the observed result.
3. For CLI reports, include the exit code and just the relevant fields from the synthetic output.
4. For fixed-width records preserve spaces. For XML keep the namespace and nesting.

For example, the synthetic pain.001 fixture has two batches with counts of one and two. Swap their
declared counts to one and two to obtain a matching control. Now change only the group declaration from
three to four. The amounts still match, but the group count should have variance −1 and the CLI should exit 2.

## Propose a change

Add a failing example first. Keep amount arithmetic exact, cover both the SDK and CLI when relevant,
and check that existing inputs still work. Keep your own Git identity. A normal contribution never needs
a release account or publishing credentials.

The maintainer-only audit verifies the release checkout, its history and the npm package contents.
Do not impersonate a release author or bypass an audit failure. If outside commits affect the release
policy, the maintainer must resolve the policy before publishing.
