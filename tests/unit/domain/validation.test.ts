import {
  COLOR_KEYS,
  ICON_KEYS,
  MAX_CATEGORY_NAME_CODE_POINTS,
  MAX_NAME_KEY_CODE_POINTS,
  MAX_NOTE_CODE_POINTS,
  MIN_ENTRY_DATE_TEXT,
  compareUtcTimestamps,
  countCodePoints,
  deriveNameKey,
  hasControlCharacters,
  isColorKey,
  isIconKey,
  isKind,
  isLocalDateInRange,
  isNormalizedText,
  isPresetStyleId,
  isValidBudgetVersionId,
  isValidEntryId,
  isValidTimestampOrder,
  isValidUtcTimestamp,
  isUuidV4,
  normalizeText,
  validateCategoryName,
  validateNote,
} from '@/domain/validation';
import { expectErrValue, expectOkValue, ld } from './test-builders';

describe('Text normalisation', () => {
  it('collapses Unicode whitespace runs, trims, and applies NFC', () => {
    expect(normalizeText('  Food   &  Drink  ')).toBe('Food & Drink');
    expect(normalizeText('a\u00A0\u00A0b')).toBe('a b');
    expect(normalizeText('a\n\tb')).toBe('a b');
    expect(normalizeText(' Cafe\u0301 ')).toBe('Café');
    expect(normalizeText('')).toBe('');
    expect(normalizeText('   \u00A0\n ')).toBe('');
  });

  it('counts Unicode code points rather than UTF-16 units', () => {
    expect(countCodePoints('😀')).toBe(1);
    expect(countCodePoints('a😀é')).toBe(3);
    expect(countCodePoints('Café')).toBe(4);
    expect(MAX_NOTE_CODE_POINTS).toBe(200);
    expect(MAX_CATEGORY_NAME_CODE_POINTS).toBe(30);
    expect(MAX_NAME_KEY_CODE_POINTS).toBe(60);
    expect(MIN_ENTRY_DATE_TEXT).toBe('2000-01-01');
  });

  it('detects control characters and normalised text', () => {
    expect(hasControlCharacters('a\u0000b')).toBe(true);
    expect(hasControlCharacters('a\u007Fb')).toBe(true);
    expect(hasControlCharacters('a\u0085b')).toBe(true);
    expect(hasControlCharacters('plain text')).toBe(false);
    expect(isNormalizedText('Food & Drink')).toBe(true);
    expect(isNormalizedText(' Food  & Drink')).toBe(false);
    expect(isNormalizedText('a\u0000b')).toBe(false);
    expect(isNormalizedText('Cafe\u0301')).toBe(false);
  });

  it('derives lowercased name keys including Unicode case expansion', () => {
    expect(deriveNameKey('Food & Drink')).toBe('food & drink');
    expect(deriveNameKey('HEALTH')).toBe('health');
    expect(deriveNameKey('İ')).toBe('i\u0307');
    expect(countCodePoints(deriveNameKey('İ'))).toBe(2);
  });
});

describe('Category name validation', () => {
  it('normalises and returns name plus nameKey', () => {
    const value = expectOkValue(validateCategoryName('  Food  &   Drink '));
    expect(value).toEqual({ name: 'Food & Drink', nameKey: 'food & drink' });
  });

  it('rejects empty, too long, and control-character names', () => {
    expect(expectErrValue(validateCategoryName('   '))).toMatchObject({
      kind: 'validation',
      code: 'name_required',
      field: 'name',
    });
    expect(expectErrValue(validateCategoryName(''))).toMatchObject({ code: 'name_required' });
    expect(expectErrValue(validateCategoryName('a'.repeat(31)))).toMatchObject({
      code: 'name_too_long',
      field: 'name',
    });
    expect(expectErrValue(validateCategoryName('bad\u0000name'))).toMatchObject({
      code: 'name_invalid',
      field: 'name',
    });
  });

  it('counts code points for emoji and multibyte names', () => {
    expect(expectOkValue(validateCategoryName('😀'.repeat(30))).name).toBe('😀'.repeat(30));
    expect(expectErrValue(validateCategoryName('😀'.repeat(31)))).toMatchObject({
      code: 'name_too_long',
    });
    expect(expectOkValue(validateCategoryName('é'.repeat(30))).name).toBe('é'.repeat(30));
  });

  it('allows 30 expanding characters with a 60 code point nameKey', () => {
    const name = 'İ'.repeat(30);
    const value = expectOkValue(validateCategoryName(name));
    expect(countCodePoints(value.name)).toBe(30);
    expect(countCodePoints(value.nameKey)).toBe(60);
    expect(expectErrValue(validateCategoryName('İ'.repeat(31)))).toMatchObject({
      code: 'name_too_long',
    });
  });
});

describe('Note validation', () => {
  it('normalises notes and converts empty to null', () => {
    expect(expectOkValue(validateNote(null))).toBeNull();
    expect(expectOkValue(validateNote(''))).toBeNull();
    expect(expectOkValue(validateNote('   \u00A0 '))).toBeNull();
    expect(expectOkValue(validateNote('  lunch   with\tteam '))).toBe('lunch with team');
  });

  it('enforces the 200 code point limit including emoji', () => {
    const note = '😀'.repeat(200);
    expect(expectOkValue(validateNote(note))).toBe(note);
    expect(expectErrValue(validateNote('😀'.repeat(201)))).toMatchObject({
      code: 'note_invalid',
      field: 'note',
    });
    expect(expectErrValue(validateNote('a'.repeat(201)))).toMatchObject({ code: 'note_invalid' });
  });

  it('rejects control characters in notes', () => {
    expect(expectErrValue(validateNote('bad\u0000note'))).toMatchObject({
      code: 'note_invalid',
      field: 'note',
    });
  });
});

describe('Kinds, key sets, and identifiers', () => {
  it('validates entry/category kinds', () => {
    expect(isKind('expense')).toBe(true);
    expect(isKind('income')).toBe(true);
    expect(isKind('other')).toBe(false);
    expect(isKind(null)).toBe(false);
    expect(isKind(1)).toBe(false);
  });

  it('defines exactly 30 icon keys and 12 colour keys', () => {
    expect(ICON_KEYS).toHaveLength(30);
    expect(COLOR_KEYS).toHaveLength(12);
    expect(new Set(ICON_KEYS).size).toBe(30);
    expect(new Set(COLOR_KEYS).size).toBe(12);
    expect(ICON_KEYS).toEqual([
      'utensils',
      'shopping-basket',
      'bus',
      'house',
      'receipt-text',
      'smartphone',
      'heart-pulse',
      'graduation-cap',
      'shopping-bag',
      'clapperboard',
      'gift',
      'plane',
      'shirt',
      'coffee',
      'dumbbell',
      'book-open',
      'car',
      'fuel',
      'paw-print',
      'baby',
      'wrench',
      'music',
      'briefcase',
      'store',
      'laptop',
      'hand-coins',
      'trending-up',
      'wallet',
      'piggy-bank',
      'ellipsis',
    ]);
    expect(COLOR_KEYS).toEqual([
      'blue',
      'sky',
      'teal',
      'green',
      'lime',
      'yellow',
      'orange',
      'red',
      'pink',
      'purple',
      'brown',
      'slate',
    ]);
    for (const key of ICON_KEYS) expect(isIconKey(key)).toBe(true);
    for (const key of COLOR_KEYS) expect(isColorKey(key)).toBe(true);
    expect(isIconKey('unknown')).toBe(false);
    expect(isColorKey('unknown')).toBe(false);
    expect(isIconKey(123)).toBe(false);
    expect(isColorKey(null)).toBe(false);
  });

  it('validates lowercase UUID v4 and preset-style IDs', () => {
    const valid = '8f0a7b0e-5a5e-4f1c-9a67-3a2f0d6f7c11';
    expect(isUuidV4(valid)).toBe(true);
    expect(isValidEntryId(valid)).toBe(true);
    expect(isValidBudgetVersionId(valid)).toBe(true);
    expect(isUuidV4('8F0A7B0E-5A5E-4F1C-9A67-3A2F0D6F7C11')).toBe(false);
    expect(isUuidV4('8f0a7b0e-5a5e-1f1c-9a67-3a2f0d6f7c11')).toBe(false);
    expect(isUuidV4('8f0a7b0e-5a5e-4f1c-7a67-3a2f0d6f7c11')).toBe(false);
    expect(isUuidV4('8f0a7b0e-5a5e-4f1c-ca67-3a2f0d6f7c11')).toBe(false);
    expect(isUuidV4('8f0a7b0e5a5e4f1c9a673a2f0d6f7c11')).toBe(false);
    expect(isPresetStyleId('preset_expense_food_drink')).toBe(true);
    expect(isPresetStyleId('preset_income_other')).toBe(true);
    expect(isPresetStyleId('preset_')).toBe(false);
    expect(isPresetStyleId('preset_Upper')).toBe(false);
    expect(isPresetStyleId('other')).toBe(false);
  });
});

describe('Timestamp validation', () => {
  it('accepts exact ISO utility timestamps', () => {
    expect(isValidUtcTimestamp('2026-12-17T15:31:02.123Z')).toBe(true);
    expect(isValidUtcTimestamp('2000-01-01T00:00:00.000Z')).toBe(true);
    expect(isValidUtcTimestamp('9999-12-31T23:59:59.999Z')).toBe(true);
  });

  it('rejects malformed timestamps, offsets, and impossible dates/times', () => {
    for (const value of [
      '2026-12-17T15:31:02Z',
      '2026-12-17T15:31:02.12Z',
      '2026-12-17T15:31:02.1234Z',
      '2026-12-17T15:31:02.123+05:45',
      '2026-12-17T15:31:02.123z',
      '2026-12-17 15:31:02.123Z',
      '2026-02-30T15:31:02.123Z',
      '2026-12-17T24:00:00.000Z',
      '2026-12-17T15:60:00.000Z',
      '2026-12-17T15:31:60.000Z',
      '0000-01-01T00:00:00.000Z',
      'not-a-timestamp',
    ]) {
      expect(isValidUtcTimestamp(value)).toBe(false);
    }
  });

  it('compares timestamps and verifies updatedAt >= createdAt', () => {
    const earlier = '2026-12-17T10:00:00.000Z';
    const later = '2026-12-17T10:00:00.001Z';
    expect(compareUtcTimestamps(earlier, later)).toBe(-1);
    expect(compareUtcTimestamps(earlier, earlier)).toBe(0);
    expect(compareUtcTimestamps(later, earlier)).toBe(1);
    expect(isValidTimestampOrder(earlier, later)).toBe(true);
    expect(isValidTimestampOrder(earlier, earlier)).toBe(true);
    expect(isValidTimestampOrder(later, earlier)).toBe(false);
    expect(isValidTimestampOrder('bad', later)).toBe(false);
    expect(isValidTimestampOrder(earlier, 'bad')).toBe(false);
  });
});

describe('Local date range helper', () => {
  it('checks inclusive ranges', () => {
    expect(isLocalDateInRange(ld('2026-12-17'), ld('2000-01-01'), ld('2026-12-17'))).toBe(true);
    expect(isLocalDateInRange(ld('2000-01-01'), ld('2000-01-01'), ld('2026-12-17'))).toBe(true);
    expect(isLocalDateInRange(ld('1999-12-31'), ld('2000-01-01'), ld('2026-12-17'))).toBe(false);
    expect(isLocalDateInRange(ld('2026-12-18'), ld('2000-01-01'), ld('2026-12-17'))).toBe(false);
  });
});
