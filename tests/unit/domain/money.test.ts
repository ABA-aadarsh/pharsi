import {
  MAX_AMOUNT_MINOR,
  MAX_FRACTIONAL_DIGITS,
  MAX_INTEGER_DIGITS,
  MIN_AMOUNT_MINOR,
  MINOR_UNITS_PER_RUPEE,
  MINUS_SIGN,
  NBSP,
  ZERO_MINOR,
  divRoundHalfUp,
  formatMoney,
  formatPlainRupees,
  formatSignedExpense,
  formatSignedIncome,
  groupSouthAsian,
  isValidAmountMinor,
  rawFromMinor,
  rawToMinor,
  toMinorUnits,
  toTotalMinorUnits,
} from '@/domain/money';
import { minor, total } from './test-builders';

describe('Money constants', () => {
  it('matches domain spec constants', () => {
    expect(MINOR_UNITS_PER_RUPEE).toBe(100);
    expect(MAX_AMOUNT_MINOR).toBe(9_999_999_999);
    expect(MIN_AMOUNT_MINOR).toBe(1);
    expect(MAX_INTEGER_DIGITS).toBe(8);
    expect(MAX_FRACTIONAL_DIGITS).toBe(2);
    expect(NBSP).toBe('\u00A0');
    expect(MINUS_SIGN).toBe('\u2212');
    expect(ZERO_MINOR).toBe(0);
  });
});

describe('MinorUnits constructors', () => {
  it('accepts positive safe integer amounts in range', () => {
    expect(toMinorUnits(1)).toBe(1);
    expect(toMinorUnits(MAX_AMOUNT_MINOR)).toBe(MAX_AMOUNT_MINOR);
    expect(toMinorUnits(25000)).toBe(25000);
    expect(isValidAmountMinor(1)).toBe(true);
    expect(isValidAmountMinor(MAX_AMOUNT_MINOR)).toBe(true);
  });

  it('rejects zero, negative, non-integer, out-of-range, and unsafe numbers', () => {
    for (const value of [
      0,
      -1,
      1.5,
      NaN,
      Infinity,
      -Infinity,
      MAX_AMOUNT_MINOR + 1,
      Number.MAX_SAFE_INTEGER + 1,
    ]) {
      expect(toMinorUnits(value)).toBeNull();
      expect(isValidAmountMinor(value)).toBe(false);
    }
  });

  it('creates non-negative totals including zero and sums above single max', () => {
    expect(toTotalMinorUnits(0)).toBe(0);
    expect(toTotalMinorUnits(MAX_AMOUNT_MINOR + 1)).toBe(MAX_AMOUNT_MINOR + 1);
    expect(toTotalMinorUnits(-1)).toBeNull();
    expect(toTotalMinorUnits(0.5)).toBeNull();
    expect(toTotalMinorUnits(Number.MAX_SAFE_INTEGER + 1)).toBeNull();
  });
});

describe('South Asian money formatting', () => {
  it('formats the required grouping table', () => {
    const table: readonly [number, string][] = [
      [0, `Rs${NBSP}0`],
      [99900, `Rs${NBSP}999`],
      [100000, `Rs${NBSP}1,000`],
      [9999900, `Rs${NBSP}99,999`],
      [10000000, `Rs${NBSP}1,00,000`],
      [12500000, `Rs${NBSP}1,25,000`],
      [9999999900, `Rs${NBSP}9,99,99,999`],
    ];
    for (const [paise, expected] of table) {
      expect(formatMoney(total(paise))).toBe(expected);
    }
    expect(groupSouthAsian(125000)).toBe('1,25,000');
    expect(groupSouthAsian(100000)).toBe('1,00,000');
    expect(groupSouthAsian(99999999)).toBe('9,99,99,999');
  });

  it('shows paisa only when non-zero, with two digits', () => {
    expect(formatMoney(minor(5))).toBe(`Rs${NBSP}0.05`);
    expect(formatMoney(minor(50))).toBe(`Rs${NBSP}0.50`);
    expect(formatMoney(minor(99))).toBe(`Rs${NBSP}0.99`);
    expect(formatMoney(minor(100))).toBe(`Rs${NBSP}1`);
    expect(formatMoney(minor(125050))).toBe(`Rs${NBSP}1,250.50`);
    expect(formatMoney(minor(12500050))).toBe(`Rs${NBSP}1,25,000.50`);
    expect(formatMoney(minor(MAX_AMOUNT_MINOR))).toBe(`Rs${NBSP}9,99,99,999.99`);
  });

  it('uses NBSP between Rs and number in every formatter', () => {
    const formatted = formatMoney(minor(25000));
    expect(formatted).toBe(`Rs${NBSP}250`);
    expect(formatted).not.toContain('Rs 250');
    expect(formatPlainRupees(125000)).toBe(`Rs${NBSP}1,25,000`);
    expect(formatPlainRupees(0)).toBe(`Rs${NBSP}0`);
  });

  it('formats signed expenses with U+2212 and income with plus', () => {
    expect(formatSignedExpense(minor(25000))).toBe(`${MINUS_SIGN}${NBSP}Rs${NBSP}250`);
    expect(formatSignedIncome(minor(200000))).toBe(`+${NBSP}Rs${NBSP}2,000`);
    expect(formatSignedExpense(minor(125050))).toBe(`${MINUS_SIGN}${NBSP}Rs${NBSP}1,250.50`);
  });

  it('rejects invalid grouping inputs', () => {
    expect(() => groupSouthAsian(-1)).toThrow(RangeError);
    expect(() => groupSouthAsian(1.5)).toThrow(RangeError);
    expect(() => formatPlainRupees(-5)).toThrow(RangeError);
  });
});

describe('Raw keypad string conversion', () => {
  it('parses the worked examples and valid raw forms', () => {
    const table: readonly [string, number | null][] = [
      ['', null],
      ['.', null],
      ['0', null],
      ['0.00', null],
      ['0.0', null],
      ['.5', 50],
      ['0.5', 50],
      ['05', 500],
      ['000005', 500],
      ['5', 500],
      ['5.', 500],
      ['5.0', 500],
      ['5.00', 500],
      ['12000.5', 1200050],
      ['12345678.99', 1_234_567_899],
      ['99999999.99', MAX_AMOUNT_MINOR],
      ['1250', 125000],
    ];
    for (const [raw, expected] of table) {
      expect(rawToMinor(raw)).toBe(expected);
    }
  });

  it('rejects malformed or out-of-range raw strings', () => {
    for (const raw of [
      '1.234',
      '123456789',
      '123456789.00',
      '.123',
      '1..2',
      '..',
      'abc',
      '-1',
      '+1',
      '1 2',
      ' 1',
      '1 ',
      '１',
    ]) {
      expect(rawToMinor(raw)).toBeNull();
    }
  });

  it('converts minor back to raw strings', () => {
    expect(rawFromMinor(minor(125000))).toBe('1250');
    expect(rawFromMinor(minor(50))).toBe('0.50');
    expect(rawFromMinor(minor(5))).toBe('0.05');
    expect(rawFromMinor(minor(100))).toBe('1');
    expect(rawFromMinor(minor(125050))).toBe('1250.50');
    expect(rawFromMinor(minor(MAX_AMOUNT_MINOR))).toBe('99999999.99');
  });

  it('has no floating-point drift for decimal strings', () => {
    expect(rawToMinor('0.29')).toBe(29);
    expect(rawToMinor('0.57')).toBe(57);
    expect(rawToMinor('1.15')).toBe(115);
    expect(rawToMinor('19.99')).toBe(1999);
    expect(Number.isInteger(rawToMinor('19.99'))).toBe(true);
  });
});

describe('Integer rounding helper', () => {
  it('rounds halves up and rejects invalid arguments', () => {
    expect(divRoundHalfUp(0, 1)).toBe(0);
    expect(divRoundHalfUp(49, 100)).toBe(0);
    expect(divRoundHalfUp(50, 100)).toBe(1);
    expect(divRoundHalfUp(149, 100)).toBe(1);
    expect(divRoundHalfUp(150, 100)).toBe(2);
    expect(() => divRoundHalfUp(-1, 1)).toThrow(RangeError);
    expect(() => divRoundHalfUp(1, 0)).toThrow(RangeError);
    expect(() => divRoundHalfUp(1, -2)).toThrow(RangeError);
    expect(() => divRoundHalfUp(1.5, 1)).toThrow(RangeError);
  });
});
