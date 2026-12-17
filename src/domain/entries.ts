/**
 * Entry validation, create/update rules, and summary helpers
 * (domain spec §8.2, testing spec §3.1).
 */
import {
  MIN_LOCAL_DATE,
  compareLocalDates,
  monthKeyFromDate,
  toLocalDate,
  type LocalDate,
  type MonthKey,
} from '@/domain/dates';
import { err, ok, type Result } from '@/domain/result';
import { validationError, type ValidationError } from '@/domain/errors';
import {
  compareUtcTimestamps,
  isKind,
  isValidEntryId,
  isValidUtcTimestamp,
  validateNote,
  type Kind,
} from '@/domain/validation';
import {
  formatSignedExpense,
  formatSignedIncome,
  toMinorUnits,
  type MinorUnits,
} from '@/domain/money';
import type { Category } from '@/domain/categories';

export type EntryKind = Kind;

export interface Entry {
  readonly id: string;
  readonly kind: EntryKind;
  readonly amountMinor: MinorUnits;
  readonly categoryId: string;
  readonly note: string | null;
  readonly occurredOn: LocalDate;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface EntryInput {
  readonly kind: string;
  readonly amountMinor: number;
  readonly categoryId: string;
  readonly note: string | null;
  readonly occurredOn: string;
}

export interface EntryValidationContext {
  readonly categories: readonly Category[];
  readonly today: LocalDate;
}

export interface ValidatedEntryFields {
  readonly kind: EntryKind;
  readonly amountMinor: MinorUnits;
  readonly categoryId: string;
  readonly note: string | null;
  readonly occurredOn: LocalDate;
}

interface BasicEntryFields {
  readonly kind: EntryKind;
  readonly amountMinor: MinorUnits;
  readonly note: string | null;
  readonly occurredOn: LocalDate;
}

function validateBasicFields(
  input: EntryInput,
  today: LocalDate,
): Result<BasicEntryFields, ValidationError> {
  if (!isKind(input.kind)) {
    return err(validationError('kind_invalid', { field: 'kind' }));
  }
  const amountMinor = toMinorUnits(input.amountMinor);
  if (amountMinor === null) {
    return err(validationError('amount_invalid', { field: 'amountMinor' }));
  }
  const noteResult = validateNote(input.note);
  if (!noteResult.ok) return noteResult;
  const occurredOn = toLocalDate(input.occurredOn);
  if (
    occurredOn === null ||
    compareLocalDates(occurredOn, MIN_LOCAL_DATE) < 0 ||
    compareLocalDates(occurredOn, today) > 0
  ) {
    return err(validationError('date_invalid', { field: 'occurredOn' }));
  }
  return ok({
    kind: input.kind,
    amountMinor,
    note: noteResult.value,
    occurredOn,
  });
}

function findCategory(categories: readonly Category[], categoryId: string): Category | undefined {
  return categories.find((category) => category.id === categoryId);
}

/** Validate a new entry: active category of the same kind, valid amount/note/date. */
export function validateNewEntry(
  input: EntryInput,
  context: EntryValidationContext,
): Result<ValidatedEntryFields, ValidationError> {
  const basics = validateBasicFields(input, context.today);
  if (!basics.ok) return basics;
  const category = findCategory(context.categories, input.categoryId);
  if (category === undefined) {
    return err(validationError('category_not_found', { field: 'categoryId' }));
  }
  if (category.kind !== basics.value.kind) {
    return err(validationError('kind_mismatch', { field: 'categoryId' }));
  }
  if (category.isArchived) {
    return err(validationError('category_archived', { field: 'categoryId' }));
  }
  return ok({
    ...basics.value,
    categoryId: category.id,
  });
}

export interface EntryUpdateValidation {
  readonly fields: ValidatedEntryFields;
  readonly changed: boolean;
}

/**
 * Validate an edit. An unchanged archived category stays valid only while the
 * entry's kind is unchanged; a changed category or kind requires an active
 * category matching the final kind. Reports whether any field actually changed.
 */
export function validateEntryUpdate(
  existing: Entry,
  input: EntryInput,
  context: EntryValidationContext,
): Result<EntryUpdateValidation, ValidationError> {
  const basics = validateBasicFields(input, context.today);
  if (!basics.ok) return basics;
  const category = findCategory(context.categories, input.categoryId);
  if (category === undefined) {
    return err(validationError('category_not_found', { field: 'categoryId' }));
  }
  if (category.kind !== basics.value.kind) {
    return err(validationError('kind_mismatch', { field: 'categoryId' }));
  }
  const categoryChanged = input.categoryId !== existing.categoryId;
  const kindChanged = basics.value.kind !== existing.kind;
  if ((categoryChanged || kindChanged) && category.isArchived) {
    return err(validationError('category_archived', { field: 'categoryId' }));
  }
  const fields: ValidatedEntryFields = {
    ...basics.value,
    categoryId: category.id,
  };
  const changed =
    fields.kind !== existing.kind ||
    fields.amountMinor !== existing.amountMinor ||
    fields.categoryId !== existing.categoryId ||
    fields.note !== existing.note ||
    fields.occurredOn !== existing.occurredOn;
  return ok({ fields, changed });
}

export interface CreateEntryRecordInput {
  readonly id: string;
  readonly input: EntryInput;
  readonly context: EntryValidationContext;
  readonly nowUtc: string;
}

export function createEntryRecord(args: CreateEntryRecordInput): Result<Entry, ValidationError> {
  if (!isValidEntryId(args.id)) {
    return err(validationError('input_invalid', { field: 'id' }));
  }
  if (!isValidUtcTimestamp(args.nowUtc)) {
    return err(validationError('input_invalid', { field: 'nowUtc' }));
  }
  const validated = validateNewEntry(args.input, args.context);
  if (!validated.ok) return validated;
  const fields = validated.value;
  return ok({
    id: args.id,
    kind: fields.kind,
    amountMinor: fields.amountMinor,
    categoryId: fields.categoryId,
    note: fields.note,
    occurredOn: fields.occurredOn,
    createdAt: args.nowUtc,
    updatedAt: args.nowUtc,
  });
}

export interface UpdateEntryRecordInput {
  readonly existing: Entry;
  readonly input: EntryInput;
  readonly context: EntryValidationContext;
  readonly nowUtc: string;
}

export interface UpdateEntryRecordResult {
  readonly entry: Entry;
  readonly changed: boolean;
}

export function updateEntryRecord(
  args: UpdateEntryRecordInput,
): Result<UpdateEntryRecordResult, ValidationError> {
  const validated = validateEntryUpdate(args.existing, args.input, args.context);
  if (!validated.ok) return validated;
  if (!validated.value.changed) {
    return ok({ entry: args.existing, changed: false });
  }
  if (
    !isValidUtcTimestamp(args.nowUtc) ||
    compareUtcTimestamps(args.nowUtc, args.existing.createdAt) < 0
  ) {
    return err(validationError('input_invalid', { field: 'nowUtc' }));
  }
  const fields = validated.value.fields;
  return ok({
    entry: {
      ...args.existing,
      kind: fields.kind,
      amountMinor: fields.amountMinor,
      categoryId: fields.categoryId,
      note: fields.note,
      occurredOn: fields.occurredOn,
      updatedAt: args.nowUtc,
    },
    changed: true,
  });
}

export interface EntryTotals {
  readonly spent: MinorUnits;
  readonly received: MinorUnits;
}

/** Sum expenses and income separately; empty totals are zero. */
export function summarizeEntries(
  entries: readonly Pick<Entry, 'kind' | 'amountMinor'>[],
): EntryTotals {
  let spent = 0;
  let received = 0;
  for (const entry of entries) {
    if (entry.kind === 'expense') {
      spent += entry.amountMinor;
    } else {
      received += entry.amountMinor;
    }
  }
  return { spent: spent as MinorUnits, received: received as MinorUnits };
}

/** Signed list amount: − Rs ... for expenses, + Rs ... for income. */
export function signedEntryAmountText(entry: Pick<Entry, 'kind' | 'amountMinor'>): string {
  return entry.kind === 'expense'
    ? formatSignedExpense(entry.amountMinor)
    : formatSignedIncome(entry.amountMinor);
}

export function entriesOnDate<T extends { readonly occurredOn: LocalDate }>(
  entries: readonly T[],
  date: LocalDate,
): readonly T[] {
  return entries.filter((entry) => entry.occurredOn === date);
}

export function entriesInMonth<T extends { readonly occurredOn: LocalDate }>(
  entries: readonly T[],
  monthKey: MonthKey,
): readonly T[] {
  return entries.filter((entry) => monthKeyFromDate(entry.occurredOn) === monthKey);
}

/**
 * Earliest selectable History month: min of tracking-start month and the month
 * of the earliest recorded entry (backdated entries stay reachable).
 */
export function earliestHistoryMonth(
  trackingStartedOn: LocalDate,
  entries: readonly { readonly occurredOn: LocalDate }[],
): MonthKey {
  const trackingKey = monthKeyFromDate(trackingStartedOn);
  let earliestKey = trackingKey;
  for (const entry of entries) {
    const key = monthKeyFromDate(entry.occurredOn);
    if (key < earliestKey) earliestKey = key;
  }
  return earliestKey;
}
