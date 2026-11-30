import { child, children, value } from '../xml.js';
import { currencyOf, report, requireField, unsigned } from '../report.js';

export function pain001(message, transactions) {
  const group = child(message, 'GrpHdr');
  requireField(group, 'Missing pain.001 group header.');
  const header = { messageId: value(group, 'MsgId'), creationDateTime: value(group, 'CreDtTm') };
  const payments = children(message, 'PmtInf');
  requireField(payments.length, 'Missing pain.001 payment information.');
  let currency, total = 0n;
  const checks = [];
  for (const [index, payment] of payments.entries()) {
    const transfers = children(payment, 'CdtTrfTxInf');
    requireField(transfers.length, 'Missing pain.001 transfer.');
    let subtotal = 0n;
    for (const transfer of transfers) {
      const amount = child(transfer, 'Amt');
      const instructed = child(amount, 'InstdAmt');
      requireField(instructed, 'Expected pain.001 instructed amount.');
      currency = currencyOf(currency, instructed.attributes.Ccy);
      const instructedAmount = unsigned(value(amount, 'InstdAmt'));
      subtotal += instructedAmount;
      transactions?.push({ amount: -instructedAmount,
        endToEndId: value(child(transfer, 'PmtId'), 'EndToEndId') ?? null });
    }
    const declared = value(payment, 'CtrlSum');
    if (declared !== undefined) checks.push(['payment ' + (index + 1) + ' control sum', subtotal, unsigned(declared)]);
    total += subtotal;
  }
  const declared = value(group, 'CtrlSum');
  if (declared !== undefined) checks.push(['group control sum', total, unsigned(declared)]);
  return report('pain.001', header, currency, -total, null, null, checks);
}
