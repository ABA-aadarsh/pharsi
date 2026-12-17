/**
 * Money domain: integer paisa, keypad conversion, and South Asian formatting
 * (domain spec §1, §2). No floating-point arithmetic is used.
 */

export const MINOR_UNITS_PER_RUPEE = 100;
export const MIN_AMOUNT_MINOR = 1;
export const MAX_AMOUNT_MINOR = 9_999_999_999;
export const MAX_INTEGER_DIGITS = 8;
export const MAX_FRACTIONAL_DIGITS = 2;

/** ISO 8859-1 non-breaking space used between currency/sign and amounts. */
export const NBSP = '\u00A0';
/** Unicode minus sign U+2212 used for expense list amounts. */
export const MINUS_SIGN = '\u2212';

/** Branded integer number of paisa. */
export type MinorUnits = number & { readonly __brand: 'MinorUnits' };

/** Create a MinorUnits value for a positive amount (1..MAX_AMOUNT_MINOR). */
export function toMinorUnits(value: number): MinorUnits | null {
  if (!Number.isSafeInteger(value)) return null;
  if (value < MIN_AMOUNT_MINOR || value > MAX_AMOUNT_MINOR) return null;
  return value as MinorUnits;
}

/**
 * Create a MinorUnits value for a non-negative total (0 is allowed; sums may
 * exceed the single-amount maximum while staying safe integers).
 */
export function toTotalMinorUnits(value: number): MinorUnits | null {
  if (!Number.isSafeInteger(value) || value < 0) return null;
  return value as MinorUnits;
}

/** The zero total value. */
export const ZERO_MINOR: MinorUnits = 0 as MinorUnits;

/** True when value is a safe integer in 1..MAX_AMOUNT_MINOR. */
export function isValidAmountMinor(value: number): value is MinorUnits {
  return Number.isSafeInteger(value) && value >= MIN_AMOUNT_MINOR && value <= MAX_AMOUNT_MINOR;
}

/**
 * Parse a keypad raw string into amount paisa.
 * Raw strings are digits with at most one dot and at most two fractional
 * digits, at most eight integer digits. Empty, "." alone, zero, malformed,
 * or out-of-range input returns null.
 */
export function rawToMinor(raw: string): MinorUnits | null {
  if (!/^\d{0,8}(?:\.\d{0,2})?$/.test(raw)) return null;
  const dotIndex = raw.indexOf('.');
  const integerPart = dotIndex === -1 ? raw : raw.slice(0, dotIndex);
  const fractionPart = dotIndex === -1 ? '' : raw.slice(dotIndex + 1);
  if (integerPart.length === 0 && fractionPart.length === 0) return null;
  const fractionPadded = fractionPart.padEnd(2, '0');
  const integerValue = integerPart.length === 0 ? 0 : Number(integerPart);
  const fractionValue = Number(fractionPadded);
  const minor = integerValue * MINOR_UNITS_PER_RUPEE + fractionValue;
  return toMinorUnits(minor);
}

/** Convert a positive amount into its keypad raw string. */
export function rawFromMinor(minor: MinorUnits): string {
  const integerPart = Math.floor(minor / MINOR_UNITS_PER_RUPEE);
  const fractionPart = minor % MINOR_UNITS_PER_RUPEE;
  if (fractionPart === 0) return String(integerPart);
  return `${String(integerPart)}.${String(fractionPart).padStart(2, '0')}`;
}

/** Group an integer digit string using South Asian grouping. */
function groupIntegerDigits(digits: string): string {
  const trimmed = digits.replace(/^0+(?=\d)/, '');
  if (trimmed.length <= 3) return trimmed;
  const lastThree = trimmed.slice(-3);
  const rest = trimmed.slice(0, -3);
  const groups: string[] = [];
  let remaining = rest;
  while (remaining.length > 2) {
    groups.unshift(remaining.slice(-2));
    remaining = remaining.slice(0, -2);
  }
  groups.unshift(remaining);
  return `${groups.join(',')},${lastThree}`;
}

/** Format a non-negative integer with South Asian grouping (no currency). */
export function groupSouthAsian(value: number): string {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new RangeError('groupSouthAsian expects a non-negative safe integer');
  }
  return groupIntegerDigits(String(value));
}

/**
 * Format paisa as `Rs` + NBSP + grouped rupees + optional `.dd` when the paisa
 * fraction is non-zero.
 */
export function formatMoney(minor: MinorUnits): string {
  const integerPart = Math.floor(minor / MINOR_UNITS_PER_RUPEE);
  const fractionPart = minor % MINOR_UNITS_PER_RUPEE;
  const base = `Rs${NBSP}${groupSouthAsian(integerPart)}`;
  if (fractionPart === 0) return base;
  return `${base}.${String(fractionPart).padStart(2, '0')}`;
}

/** Format a whole-rupee integer as `Rs` + NBSP + grouped rupees, no paisa. */
export function formatPlainRupees(rupeesInteger: number): string {
  const grouped = groupSouthAsian(rupeesInteger);
  return `Rs${NBSP}${grouped}`;
}

/** Signed expense list format: U+2212 + NBSP + formatted amount. */
export function formatSignedExpense(minor: MinorUnits): string {
  return `${MINUS_SIGN}${NBSP}${formatMoney(minor)}`;
}

/** Signed income list format: `+` + NBSP + formatted amount. */
export function formatSignedIncome(minor: MinorUnits): string {
  return `+${NBSP}${formatMoney(minor)}`;
}

/**
 * Round a non-negative rational numerator/denominator to the nearest integer,
 * halves up. Pure integer arithmetic: floor((2*num + den) / (2*den)).
 */
export function divRoundHalfUp(numerator: number, denominator: number): number {
  if (!Number.isSafeInteger(numerator) || numerator < 0) {
    throw new RangeError('divRoundHalfUp expects a non-negative safe integer numerator');
  }
  if (!Number.isSafeInteger(denominator) || denominator <= 0) {
    throw new RangeError('divRoundHalfUp expects a positive safe integer denominator');
  }
  return Math.floor((2 * numerator + denominator) / (2 * denominator));
}
