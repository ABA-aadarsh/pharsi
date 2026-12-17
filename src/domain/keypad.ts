/**
 * Pure keypad state machine shared by entry and budget amount editors
 * (domain spec §3).
 */
import { groupSouthAsian, NBSP, rawFromMinor, rawToMinor, type MinorUnits } from '@/domain/money';

export interface KeypadState {
  readonly raw: string;
}

export const EMPTY_KEYPAD_STATE: KeypadState = { raw: '' };

export function keypadStateFromRaw(raw: string): KeypadState {
  return { raw };
}

export function keypadStateFromMinor(minor: MinorUnits): KeypadState {
  return { raw: rawFromMinor(minor) };
}

export function pressDigit(state: KeypadState, digit: string): KeypadState {
  if (!/^[0-9]$/.test(digit)) return state;
  const raw = state.raw;
  if (raw === '' || raw === '0') return { raw: digit };
  const dotIndex = raw.indexOf('.');
  if (dotIndex >= 0) {
    const fractionalDigits = raw.length - dotIndex - 1;
    if (fractionalDigits >= 2) return state;
    return { raw: `${raw}${digit}` };
  }
  if (raw.length >= 8) return state;
  return { raw: `${raw}${digit}` };
}

export function pressDecimal(state: KeypadState): KeypadState {
  const raw = state.raw;
  if (raw.includes('.')) return state;
  if (raw === '' || raw === '0') return { raw: '0.' };
  return { raw: `${raw}.` };
}

export function pressBackspace(state: KeypadState): KeypadState {
  if (state.raw.length === 0) return state;
  return { raw: state.raw.slice(0, -1) };
}

/** Display grouped integer part and typed fraction, preserving a trailing dot. */
export function displayFromRaw(raw: string): string {
  if (raw.length === 0) return `Rs${NBSP}0`;
  const dotIndex = raw.indexOf('.');
  const integerRaw = dotIndex >= 0 ? raw.slice(0, dotIndex) : raw;
  const fractionRaw = dotIndex >= 0 ? raw.slice(dotIndex + 1) : null;
  const integerValue = integerRaw.length === 0 ? 0 : Number(integerRaw);
  const base = `Rs${NBSP}${groupSouthAsian(integerValue)}`;
  return fractionRaw === null ? base : `${base}.${fractionRaw}`;
}

export function keypadDisplay(state: KeypadState): string {
  return displayFromRaw(state.raw);
}

/** Valid positive amount in 1..MAX_AMOUNT_MINOR, or null when invalid. */
export function amountFromRaw(raw: string): MinorUnits | null {
  return rawToMinor(raw);
}

export function amountFromState(state: KeypadState): MinorUnits | null {
  return rawToMinor(state.raw);
}

export { rawFromMinor };
