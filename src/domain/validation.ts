/**
 * Text normalisation, identifiers, fixed key sets, and timestamp validation
 * (domain spec §5, UX spec §4.1 and §4.4).
 */
import { compareLocalDates, isValidLocalDate, type LocalDate } from '@/domain/dates';
import { err, ok, type Result } from '@/domain/result';
import { validationError, type ValidationError } from '@/domain/errors';

export const MAX_NOTE_CODE_POINTS = 200;
export const MAX_CATEGORY_NAME_CODE_POINTS = 30;
export const MAX_NAME_KEY_CODE_POINTS = 60;
export const MIN_ENTRY_DATE_TEXT = '2000-01-01';

export type Kind = 'expense' | 'income';
export const KINDS = ['expense', 'income'] as const;

export function isKind(value: unknown): value is Kind {
  return value === 'expense' || value === 'income';
}

export const ICON_KEYS = [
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
] as const;

export type IconKey = (typeof ICON_KEYS)[number];

export const COLOR_KEYS = [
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
] as const;

export type ColorKey = (typeof COLOR_KEYS)[number];

const ICON_KEY_SET: ReadonlySet<string> = new Set<string>(ICON_KEYS);
const COLOR_KEY_SET: ReadonlySet<string> = new Set<string>(COLOR_KEYS);

export function isIconKey(value: unknown): value is IconKey {
  return typeof value === 'string' && ICON_KEY_SET.has(value);
}

export function isColorKey(value: unknown): value is ColorKey {
  return typeof value === 'string' && COLOR_KEY_SET.has(value);
}

/** Collapse Unicode whitespace to single spaces, trim, and apply NFC. */
export function normalizeText(input: string): string {
  return input.replace(/\s+/gu, ' ').trim().normalize('NFC');
}

export function countCodePoints(text: string): number {
  return Array.from(text).length;
}

export function hasControlCharacters(text: string): boolean {
  return /[\u0000-\u001F\u007F-\u009F]/u.test(text);
}

export function deriveNameKey(name: string): string {
  return name.toLowerCase();
}

export interface NormalizedCategoryName {
  readonly name: string;
  readonly nameKey: string;
}

/** Normalise and validate a category name (1..30 code points, no controls). */
export function validateCategoryName(
  input: string,
): Result<NormalizedCategoryName, ValidationError> {
  const name = normalizeText(input);
  if (name.length === 0) {
    return err(validationError('name_required', { field: 'name' }));
  }
  if (hasControlCharacters(name)) {
    return err(validationError('name_invalid', { field: 'name' }));
  }
  const nameKey = deriveNameKey(name);
  if (
    countCodePoints(name) > MAX_CATEGORY_NAME_CODE_POINTS ||
    countCodePoints(nameKey) > MAX_NAME_KEY_CODE_POINTS
  ) {
    return err(validationError('name_too_long', { field: 'name' }));
  }
  return ok({ name, nameKey });
}

/** Normalise an optional note; empty becomes null, max 200 code points. */
export function validateNote(input: string | null): Result<string | null, ValidationError> {
  if (input === null) return ok(null);
  const note = normalizeText(input);
  if (note.length === 0) return ok(null);
  if (hasControlCharacters(note) || countCodePoints(note) > MAX_NOTE_CODE_POINTS) {
    return err(validationError('note_invalid', { field: 'note' }));
  }
  return ok(note);
}

/** True when text is already normalised and contains no control characters. */
export function isNormalizedText(text: string): boolean {
  return normalizeText(text) === text && !hasControlCharacters(text);
}

const UUID_V4_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const PRESET_STYLE_ID_PATTERN = /^preset_[a-z0-9_]+$/;
const UTC_TIMESTAMP_PATTERN = /^(\d{4}-\d{2}-\d{2})T(\d{2}):(\d{2}):(\d{2})\.(\d{3})Z$/;

export function isUuidV4(value: string): boolean {
  return UUID_V4_PATTERN.test(value);
}

export function isPresetStyleId(value: string): boolean {
  return PRESET_STYLE_ID_PATTERN.test(value);
}

export function isValidEntryId(value: string): boolean {
  return isUuidV4(value);
}

export function isValidBudgetVersionId(value: string): boolean {
  return isUuidV4(value);
}

/** Valid ISO 8601 utility timestamp with exactly three fractional digits and Z. */
export function isValidUtcTimestamp(text: string): boolean {
  if (UTC_TIMESTAMP_PATTERN.exec(text) === null) return false;
  if (!isValidLocalDate(text.slice(0, 10))) return false;
  const hour = Number(text.slice(11, 13));
  const minute = Number(text.slice(14, 16));
  const second = Number(text.slice(17, 19));
  if (hour < 0 || hour > 23) return false;
  if (minute < 0 || minute > 59) return false;
  if (second < 0 || second > 59) return false;
  return true;
}

/** Compare two validated UTC timestamps by their canonical string order. */
export function compareUtcTimestamps(a: string, b: string): -1 | 0 | 1 {
  if (a < b) return -1;
  if (a > b) return 1;
  return 0;
}

/** Both timestamps valid and updatedAt >= createdAt. */
export function isValidTimestampOrder(createdAt: string, updatedAt: string): boolean {
  return (
    isValidUtcTimestamp(createdAt) &&
    isValidUtcTimestamp(updatedAt) &&
    compareUtcTimestamps(createdAt, updatedAt) <= 0
  );
}

/** True when a valid local date lies between min and max inclusive. */
export function isLocalDateInRange(date: LocalDate, min: LocalDate, max: LocalDate): boolean {
  return compareLocalDates(date, min) >= 0 && compareLocalDates(date, max) <= 0;
}
