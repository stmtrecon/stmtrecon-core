export function requireField(condition, message) {
  if (!condition) throw new Error(message);
}

// A common integer scale keeps statement arithmetic exact across input formats.
const scale = 18;
const unit = 10n ** BigInt(scale);

export function decimal(value) {
  requireField(typeof value === 'string' && /^[+-]?\d{1,36}(?:\.\d{0,18})?$/.test(value), 'Invalid decimal amount.');
  const [whole, fraction = ''] = value.replace(/^[+-]/, '').split('.');
  const magnitude = BigInt(whole) * unit + BigInt(fraction.padEnd(scale, '0'));
  return value.startsWith('-') ? -magnitude : magnitude;
}

export function unsigned(value) {
  requireField(typeof value === 'string' && /^\d/.test(value), 'Expected an unsigned amount.');
  return decimal(value);
}

export function minor(value, digits = 2) {
  requireField(typeof value === 'string' && /^[+-]?\d{1,36}$/.test(value), 'Invalid minor-unit amount.');
  return BigInt(value) * 10n ** BigInt(scale - digits);
}

export function currencyDigits(currency) {
  return new Intl.NumberFormat('en', { style: 'currency', currency }).resolvedOptions().maximumFractionDigits;
}

export function display(value, digits) {
  if (value == null) return null;
  const absolute = value < 0n ? -value : value;
  const fraction = (absolute % unit).toString().padStart(scale, '0').replace(/0+$/, '').padEnd(digits, '0');
  return (value < 0n ? '-' : '') + (absolute / unit) + (fraction && '.' + fraction);
}

export function currencyOf(current, next) {
  requireField(/^[A-Z]{3}$/.test(next ?? ''), 'Missing or invalid currency.');
  requireField(!current || current === next, 'Multiple currencies cannot share one reconciliation.');
  return next;
}

export function report(format, header, currency, net, opening = null, closing = null, checks = []) {
  const variance = opening !== null && net !== null && closing !== null ? opening + net - closing : null;
  const digits = currency ? currencyDigits(currency) : 2;
  const money = value => display(value, digits);
  return {
    format, header, currency, opening: money(opening), net: money(net), closing: money(closing),
    balanced: variance === null ? null : variance === 0n, variance: money(variance),
    controls: checks.map(([field, actual, declared]) => ({
      field, actual: money(actual), declared: money(declared),
      variance: money(actual - declared), matched: actual === declared
    }))
  };
}
