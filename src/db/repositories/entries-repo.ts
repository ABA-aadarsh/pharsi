/**
 * Entries repository (domain spec §6.3, §8.2).
 */
import { and, asc, desc, eq, gte, lte, sql, type SQL } from 'drizzle-orm';
import { validationError } from '@/domain/errors';
import { ok, err } from '@/domain/result';
import {
  compareLocalDates,
  isValidLocalDate,
  monthEndDate,
  monthStartDate,
  parseMonthKey,
  toLocalDate,
  type LocalDate,
  type MonthKey,
} from '@/domain/dates';
import { isKind } from '@/domain/validation';
import {
  createEntryRecord,
  updateEntryRecord,
  type Entry,
  type EntryKind,
  type EntryTotals,
} from '@/domain/entries';
import type { AppDatabase, AppDatabaseExecutor } from '@/db/database';
import { runQuery, runWrite, type DbResult } from '@/db/errors';
import { mapCategoryRow, mapEntryRow, requireTotalMinorUnits } from '@/db/repositories/mappers';
import { budgetVersions, categories, entries } from '@/db/schema';

export interface CreateEntryInput {
  readonly id: string;
  readonly kind: string;
  readonly amountMinor: number;
  readonly categoryId: string;
  readonly note: string | null;
  readonly occurredOn: string;
  readonly today: LocalDate;
  readonly nowUtc: string;
}

export interface UpdateEntryInput {
  readonly id: string;
  readonly kind: string;
  readonly amountMinor: number;
  readonly categoryId: string;
  readonly note: string | null;
  readonly occurredOn: string;
  readonly today: LocalDate;
  readonly nowUtc: string;
}

export interface UpdateEntryOutcome {
  readonly entry: Entry;
  readonly changed: boolean;
}

export interface ListEntriesForMonthInput {
  readonly monthKey: MonthKey;
  readonly kind?: EntryKind;
  readonly categoryId?: string;
}

export interface ListEntriesInRangeInput {
  readonly fromDate: LocalDate;
  readonly toDate: LocalDate;
  readonly kind?: EntryKind;
  readonly categoryId?: string;
}

export interface EntryDateRange {
  readonly min: LocalDate | null;
  readonly max: LocalDate | null;
}

function parseLocalDateInput(date: string): LocalDate | null {
  return isValidLocalDate(date) ? date : null;
}

function parseMonthInput(monthKey: number): MonthKey | null {
  return parseMonthKey(monthKey);
}

function requireNumber(value: unknown, label: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new RangeError(`Could not read ${label} from database query`);
  }
  return value;
}

async function queryTotals(db: AppDatabaseExecutor, condition: SQL): Promise<EntryTotals> {
  const rows = await db.values<[unknown, unknown]>(
    sql`SELECT
      COALESCE(SUM(CASE WHEN kind = 'expense' THEN amount_minor ELSE 0 END), 0) AS "spent",
      COALESCE(SUM(CASE WHEN kind = 'income' THEN amount_minor ELSE 0 END), 0) AS "received"
    FROM entries WHERE ${condition}`,
  );
  const row = rows[0];
  if (row === undefined) throw new RangeError('Could not compute entry totals');
  return {
    spent: requireTotalMinorUnits(requireNumber(row[0], 'spent total')),
    received: requireTotalMinorUnits(requireNumber(row[1], 'received total')),
  };
}

function monthRange(monthKey: MonthKey): { start: LocalDate; end: LocalDate } {
  return { start: monthStartDate(monthKey), end: monthEndDate(monthKey) };
}

export async function getEntryById(db: AppDatabase, id: string): Promise<DbResult<Entry | null>> {
  return runQuery('entries.getById', async () => {
    const row = await db.select().from(entries).where(eq(entries.id, id)).get();
    return ok(row === undefined ? null : mapEntryRow(row));
  });
}

export async function createEntry(
  db: AppDatabase,
  input: CreateEntryInput,
): Promise<DbResult<Entry>> {
  if (!isValidLocalDate(input.today)) {
    return err(validationError('date_invalid', { field: 'today' }));
  }
  return runWrite('entries.create', async () =>
    db.transaction(async (tx) => {
      const categoriesList = (await tx.select().from(categories).all()).map(mapCategoryRow);
      const created = createEntryRecord({
        id: input.id,
        input: {
          kind: input.kind,
          amountMinor: input.amountMinor,
          categoryId: input.categoryId,
          note: input.note,
          occurredOn: input.occurredOn,
        },
        context: { categories: categoriesList, today: input.today },
        nowUtc: input.nowUtc,
      });
      if (!created.ok) return created;
      const entry = created.value;
      const row = (
        await tx
          .insert(entries)
          .values({
            id: entry.id,
            kind: entry.kind,
            amountMinor: entry.amountMinor,
            categoryId: entry.categoryId,
            note: entry.note,
            occurredOn: entry.occurredOn,
            createdAt: entry.createdAt,
            updatedAt: entry.updatedAt,
          })
          .returning()
          .all()
      )[0];
      if (row === undefined) throw new RangeError('Entry insert returned no row');
      return ok(mapEntryRow(row));
    }),
  );
}

export async function updateEntry(
  db: AppDatabase,
  input: UpdateEntryInput,
): Promise<DbResult<UpdateEntryOutcome>> {
  if (!isValidLocalDate(input.today)) {
    return err(validationError('date_invalid', { field: 'today' }));
  }
  return runWrite('entries.update', async () =>
    db.transaction(async (tx): Promise<DbResult<UpdateEntryOutcome>> => {
      const existingRow = await tx.select().from(entries).where(eq(entries.id, input.id)).get();
      if (existingRow === undefined) {
        return err(validationError('input_invalid', { field: 'id' }));
      }
      const existing = mapEntryRow(existingRow);
      const categoriesList = (await tx.select().from(categories).all()).map(mapCategoryRow);
      const updated = updateEntryRecord({
        existing,
        input: {
          kind: input.kind,
          amountMinor: input.amountMinor,
          categoryId: input.categoryId,
          note: input.note,
          occurredOn: input.occurredOn,
        },
        context: { categories: categoriesList, today: input.today },
        nowUtc: input.nowUtc,
      });
      if (!updated.ok) return updated;
      if (!updated.value.changed) {
        return ok({ entry: existing, changed: false });
      }
      const entry = updated.value.entry;
      const row = (
        await tx
          .update(entries)
          .set({
            kind: entry.kind,
            amountMinor: entry.amountMinor,
            categoryId: entry.categoryId,
            note: entry.note,
            occurredOn: entry.occurredOn,
            updatedAt: entry.updatedAt,
          })
          .where(eq(entries.id, input.id))
          .returning()
          .all()
      )[0];
      if (row === undefined) throw new RangeError('Entry update returned no row');
      return ok({ entry: mapEntryRow(row), changed: true });
    }),
  );
}

export async function deleteEntry(
  db: AppDatabase,
  id: string,
): Promise<DbResult<{ readonly deleted: boolean }>> {
  return runWrite('entries.delete', async () => {
    const rows = await db
      .delete(entries)
      .where(eq(entries.id, id))
      .returning({ id: entries.id })
      .all();
    return ok({ deleted: rows.length > 0 });
  });
}

export async function listEntriesForDate(
  db: AppDatabase,
  input: { readonly occurredOn: string },
): Promise<DbResult<Entry[]>> {
  const occurredOn = parseLocalDateInput(input.occurredOn);
  if (occurredOn === null) {
    return err(validationError('date_invalid', { field: 'occurredOn' }));
  }
  return runQuery('entries.listForDate', async () => {
    const rows = await db
      .select()
      .from(entries)
      .where(eq(entries.occurredOn, occurredOn))
      .orderBy(desc(entries.createdAt), desc(entries.id))
      .all();
    return ok(rows.map(mapEntryRow));
  });
}

export async function getDayTotals(
  db: AppDatabase,
  input: { readonly occurredOn: string },
): Promise<DbResult<EntryTotals>> {
  const occurredOn = parseLocalDateInput(input.occurredOn);
  if (occurredOn === null) {
    return err(validationError('date_invalid', { field: 'occurredOn' }));
  }
  return runQuery('entries.dayTotals', async () =>
    ok(await queryTotals(db, eq(entries.occurredOn, occurredOn))),
  );
}

export async function getMonthSummary(
  db: AppDatabase,
  input: { readonly monthKey: MonthKey },
): Promise<DbResult<EntryTotals>> {
  const monthKey = parseMonthInput(input.monthKey);
  if (monthKey === null) {
    return err(validationError('input_invalid', { field: 'monthKey' }));
  }
  return runQuery('entries.monthSummary', async () => {
    const range = monthRange(monthKey);
    const conditions: SQL[] = [
      gte(entries.occurredOn, range.start),
      lte(entries.occurredOn, range.end),
    ];
    return ok(await queryTotals(db, and(...conditions) as SQL));
  });
}

export async function listEntriesForMonth(
  db: AppDatabase,
  input: ListEntriesForMonthInput,
): Promise<DbResult<Entry[]>> {
  const monthKey = parseMonthInput(input.monthKey);
  if (monthKey === null) {
    return err(validationError('input_invalid', { field: 'monthKey' }));
  }
  if (input.kind !== undefined && !isKind(input.kind)) {
    return err(validationError('kind_invalid', { field: 'kind' }));
  }
  return runQuery('entries.listForMonth', async () => {
    const range = monthRange(monthKey);
    const conditions: SQL[] = [
      gte(entries.occurredOn, range.start),
      lte(entries.occurredOn, range.end),
    ];
    if (input.kind !== undefined) conditions.push(eq(entries.kind, input.kind));
    if (input.categoryId !== undefined) conditions.push(eq(entries.categoryId, input.categoryId));
    const rows = await db
      .select()
      .from(entries)
      .where(and(...conditions))
      .orderBy(desc(entries.occurredOn), desc(entries.createdAt), desc(entries.id))
      .all();
    return ok(rows.map(mapEntryRow));
  });
}

export async function listEntriesInRange(
  db: AppDatabase,
  input: ListEntriesInRangeInput,
): Promise<DbResult<Entry[]>> {
  const fromDate = parseLocalDateInput(input.fromDate);
  const toDate = parseLocalDateInput(input.toDate);
  if (fromDate === null) return err(validationError('date_invalid', { field: 'fromDate' }));
  if (toDate === null) return err(validationError('date_invalid', { field: 'toDate' }));
  if (input.kind !== undefined && !isKind(input.kind)) {
    return err(validationError('kind_invalid', { field: 'kind' }));
  }
  if (compareLocalDates(fromDate, toDate) > 0) return ok([]);
  return runQuery('entries.listInRange', async () => {
    const conditions: SQL[] = [gte(entries.occurredOn, fromDate), lte(entries.occurredOn, toDate)];
    if (input.kind !== undefined) conditions.push(eq(entries.kind, input.kind));
    if (input.categoryId !== undefined) conditions.push(eq(entries.categoryId, input.categoryId));
    const rows = await db
      .select()
      .from(entries)
      .where(and(...conditions))
      .orderBy(asc(entries.occurredOn), asc(entries.createdAt), asc(entries.id))
      .all();
    return ok(rows.map(mapEntryRow));
  });
}

/** True when at least one entry or budget version exists (restore preview). */
export async function hasUserData(db: AppDatabase): Promise<DbResult<boolean>> {
  return runQuery('backup.hasUserData', async () => {
    const entry = await db.select({ id: entries.id }).from(entries).limit(1).get();
    if (entry !== undefined) return ok(true);
    const version = await db.select({ id: budgetVersions.id }).from(budgetVersions).limit(1).get();
    return ok(version !== undefined);
  });
}

export async function getEntryDateRange(db: AppDatabase): Promise<DbResult<EntryDateRange>> {
  return runQuery('entries.dateRange', async () => {
    const rows = await db.values<[unknown, unknown]>(
      sql`SELECT MIN(occurred_on) AS "minDate", MAX(occurred_on) AS "maxDate" FROM entries`,
    );
    const row = rows[0];
    if (row === undefined) throw new RangeError('Could not read entry date range');
    const readDate = (value: unknown, label: string): LocalDate | null => {
      if (value === null || value === undefined) return null;
      if (typeof value !== 'string') throw new RangeError(`Invalid ${label} value`);
      const parsed = toLocalDate(value);
      if (parsed === null) throw new RangeError(`Invalid ${label} value`);
      return parsed;
    };
    return ok({
      min: readDate(row[0], 'min date'),
      max: readDate(row[1], 'max date'),
    });
  });
}
