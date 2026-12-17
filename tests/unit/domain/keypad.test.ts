import {
  EMPTY_KEYPAD_STATE,
  amountFromRaw,
  amountFromState,
  displayFromRaw,
  keypadDisplay,
  keypadStateFromMinor,
  keypadStateFromRaw,
  pressBackspace,
  pressDecimal,
  pressDigit,
  rawFromMinor,
  type KeypadState,
} from '@/domain/keypad';
import { NBSP } from '@/domain/money';
import { minor } from './test-builders';

function typeSequence(keys: string, start: KeypadState = EMPTY_KEYPAD_STATE): KeypadState {
  let state = start;
  for (const key of keys) {
    if (key === '.') state = pressDecimal(state);
    else if (key === '<') state = pressBackspace(state);
    else state = pressDigit(state, key);
  }
  return state;
}

describe('Keypad reducer', () => {
  it('matches the worked conversion table', () => {
    const cases: readonly [string, string, string, number | null][] = [
      ['05', '5', `Rs${NBSP}5`, 500],
      ['0.5', '0.5', `Rs${NBSP}0.5`, 50],
      ['12000.5', '12000.5', `Rs${NBSP}12,000.5`, 1200050],
      ['1.2.34', '1.23', `Rs${NBSP}1.23`, 123],
      ['123456789', '12345678', `Rs${NBSP}1,23,45,678`, 1234567800],
    ];
    for (const [keys, raw, display, parsed] of cases) {
      const state = typeSequence(keys);
      expect(state.raw).toBe(raw);
      expect(keypadDisplay(state)).toBe(display);
      expect(amountFromState(state)).toBe(parsed);
    }
  });

  it('normalises leading zero on first digit', () => {
    expect(typeSequence('0')).toEqual({ raw: '0' });
    expect(typeSequence('00')).toEqual({ raw: '0' });
    expect(typeSequence('005')).toEqual({ raw: '5' });
    expect(typeSequence('0.')).toEqual({ raw: '0.' });
    expect(typeSequence('0.05')).toEqual({ raw: '0.05' });
    expect(typeSequence('0.5')).toEqual({ raw: '0.5' });
  });

  it('allows one decimal point, including after eight integer digits', () => {
    expect(typeSequence('1..5')).toEqual({ raw: '1.5' });
    expect(typeSequence('12345678.')).toEqual({ raw: '12345678.' });
    expect(typeSequence('12345678.99')).toEqual({ raw: '12345678.99' });
    expect(typeSequence('12345678.999')).toEqual({ raw: '12345678.99' });
    expect(typeSequence('12345678.99.5')).toEqual({ raw: '12345678.99' });
    expect(amountFromRaw('12345678.99')).toBe(1_234_567_899);
  });

  it('caps at eight integer digits and two fractional digits', () => {
    expect(typeSequence('123456789').raw).toBe('12345678');
    expect(typeSequence('1.234').raw).toBe('1.23');
    expect(typeSequence('0.001').raw).toBe('0.00');
    expect(typeSequence('0.001').raw).not.toBe('0.001');
  });

  it('ignores non-digit keys', () => {
    expect(pressDigit(EMPTY_KEYPAD_STATE, 'a')).toBe(EMPTY_KEYPAD_STATE);
    expect(pressDigit(EMPTY_KEYPAD_STATE, '12')).toBe(EMPTY_KEYPAD_STATE);
    expect(pressDigit(EMPTY_KEYPAD_STATE, ' ')).toBe(EMPTY_KEYPAD_STATE);
    expect(typeSequence('5x')).toEqual({ raw: '5' });
  });

  it('backspace removes one character and keeps empty empty', () => {
    expect(pressBackspace(EMPTY_KEYPAD_STATE)).toBe(EMPTY_KEYPAD_STATE);
    expect(typeSequence('123<').raw).toBe('12');
    expect(typeSequence('1.5<').raw).toBe('1.');
    expect(typeSequence('1.5<<').raw).toBe('1');
    expect(typeSequence('1.5<<<').raw).toBe('');
    expect(typeSequence('1.5<<<<').raw).toBe('');
  });

  it('preserves trailing dot and typed trailing zeros in display', () => {
    expect(typeSequence('1.').raw).toBe('1.');
    expect(keypadDisplay(typeSequence('1.'))).toBe(`Rs${NBSP}1.`);
    expect(typeSequence('1.00').raw).toBe('1.00');
    expect(keypadDisplay(typeSequence('1.00'))).toBe(`Rs${NBSP}1.00`);
    expect(keypadDisplay(typeSequence('1.0'))).toBe(`Rs${NBSP}1.0`);
    expect(typeSequence('0.').raw).toBe('0.');
    expect(typeSequence('0.0').raw).toBe('0.0');
    expect(keypadDisplay(typeSequence('0.0'))).toBe(`Rs${NBSP}0.0`);
  });

  it('displays empty as Rs 0 and raw variants', () => {
    expect(keypadDisplay(EMPTY_KEYPAD_STATE)).toBe(`Rs${NBSP}0`);
    expect(displayFromRaw('')).toBe(`Rs${NBSP}0`);
    expect(displayFromRaw('5')).toBe(`Rs${NBSP}5`);
    expect(displayFromRaw('1250')).toBe(`Rs${NBSP}1,250`);
    expect(displayFromRaw('0.50')).toBe(`Rs${NBSP}0.50`);
    expect(displayFromRaw('.')).toBe(`Rs${NBSP}0.`);
    expect(displayFromRaw('.5')).toBe(`Rs${NBSP}0.5`);
  });

  it('starts from an existing amount raw string', () => {
    const from125000 = keypadStateFromMinor(minor(125000));
    expect(from125000).toEqual({ raw: '1250' });
    expect(keypadDisplay(from125000)).toBe(`Rs${NBSP}1,250`);
    expect(amountFromState(from125000)).toBe(125000);

    const from50 = keypadStateFromMinor(minor(50));
    expect(from50).toEqual({ raw: '0.50' });
    expect(keypadDisplay(from50)).toBe(`Rs${NBSP}0.50`);
    expect(amountFromState(from50)).toBe(50);

    expect(keypadStateFromRaw('42')).toEqual({ raw: '42' });
    expect(rawFromMinor(minor(125000))).toBe('1250');
  });

  it('treats empty and zero amounts as invalid for saving', () => {
    expect(amountFromRaw('')).toBeNull();
    expect(amountFromRaw('0')).toBeNull();
    expect(amountFromRaw('0.')).toBeNull();
    expect(amountFromRaw('0.00')).toBeNull();
    expect(amountFromRaw('0.0')).toBeNull();
    expect(amountFromRaw('.')).toBeNull();
    expect(amountFromState(EMPTY_KEYPAD_STATE)).toBeNull();
    expect(amountFromState(pressDecimal(EMPTY_KEYPAD_STATE))).toBeNull();
    expect(amountFromRaw('1')).toBe(100);
  });
});
