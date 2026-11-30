import { child, children, value } from '../xml.js';
import { currencyOf, report, requireField, unsigned } from '../report.js';

export function camt053(message, transactions) {
  const statement = child(message, 'Stmt');
  requireField(statement, 'Missing camt.053 statement.');
  const header = { messageId: value(child(message, 'GrpHdr'), 'MsgId'), statementId: value(statement, 'Id') };
  let currency = value(child(statement, 'Acct'), 'Ccy');
  if (currency !== undefined) currencyOf(null, currency);

  function bookedAmount(record) {
    const amount = child(record, 'Amt');
    currency = currencyOf(currency, amount?.attributes.Ccy);
    const direction = value(record, 'CdtDbtInd');
    requireField(['CRDT', 'DBIT'].includes(direction), 'Invalid camt.053 credit/debit indicator.');
    return unsigned(value(record, 'Amt')) * (direction === 'CRDT' ? 1n : -1n);
  }

  const balances = new Map();
  for (const balance of children(statement, 'Bal')) {
    const code = value(child(child(balance, 'Tp'), 'CdOrPrtry'), 'Cd');
    if (!['OPBD', 'CLBD'].includes(code)) continue;
    requireField(!balances.has(code), 'Ambiguous camt.053 booked balance.');
    balances.set(code, bookedAmount(balance));
  }
  let net = 0n;
  for (const entry of children(statement, 'Ntry')) {
    const status = child(entry, 'Sts');
    if (status) {
      const code = value(status, 'Cd') ?? status.text.trim();
      requireField(['BOOK', 'PDNG', 'INFO', 'FUTR'].includes(code), 'Unsupported camt.053 booking status.');
      if (code !== 'BOOK') continue;
    }
    const amount = bookedAmount(entry);
    net += amount;
    if (transactions) {
      const details = children(entry, 'NtryDtls').flatMap(group => children(group, 'TxDtls')).map(tx => ({
        endToEndId: value(child(tx, 'Refs'), 'EndToEndId') ?? null,
        remittance: children(child(tx, 'RmtInf'), 'Ustrd').map(line => line.text.trim()),
        returnReason: value(child(child(tx, 'RtrInf'), 'Rsn'), 'Cd') ?? null
      }));
      transactions.push({ amount, details });
    }
  }
  return report('camt.053', header, currency ?? null, net, balances.get('OPBD'), balances.get('CLBD'));
}
