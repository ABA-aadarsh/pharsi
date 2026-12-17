import {
  createEntry,
  deleteEntry,
  getDayTotals,
  getEntryById,
  getEntryDateRange,
  getMonthSummary,
  listEntriesForDate,
  listEntriesForMonth,
  listEntriesInRange,
  updateEntry,
  type CreateEntryInput,
  type UpdateEntryInput,
} from '@/db/repositories/entries-repo';
import { archiveCategory } from '@/db/repositories/categories-repo';
import { IncidentCode, isValidationError, type ValidationError } from '@/domain/errors';
import { isDbFailure, type DbFailure } from '@/db/errors';
import {
  createTestDatabase,
  expectErr,
  expectOk,
  type TestSqlJsDatabase,
} from './helpers/sqljs-harness';
import {
  CURRENT_MONTH,
  ENTRY_CLOCK,
  ENTRY_CLOCK_2,
  ENTRY_CLOCK_3,
  ENTRY_CLOCK_LATER,
  ENTRY_UUID_1,
  ENTRY_UUID_2,
  ENTRY_UUID_3,
  ENTRY_UUID_4,
  FIXED_NOW,
  PRESET_FOOD,
  PRESET_INCOME_OTHER,
  PRESET_SALARY,
  PRESET_TRANSPORT,
  TODAY,
  YESTERDAY,
  mk,
  uuid,
} from './helpers/fixtures';

let testDb: TestSqlJsDatabase;

beforeEach(async () => {
  testDb = await createTestDatabase();
});

afterEach(() => {
  testDb.close();
});

function requireDbFailure(error: unknown): DbFailure {
  if (!isDbFailure(error)) {
    throw new Error(`Expected DbFailure, got ${JSON.stringify(error)}`);
  }
  return error;
}

function requireValidationError(error: unknown): ValidationError {
  if (!isValidationError(error)) {
    throw new Error(`Expected ValidationError, got ${JSON.stringify(error)}`);
  }
  return error;
}

function baseCreate(overrides: Partial<CreateEntryInput> = {}): CreateEntryInput {
  return {
    id: ENTRY_UUID_1,
    kind: 'expense',
    amountMinor: 25000,
    categoryId: PRESET_FOOD,
    note: null,
    occurredOn: TODAY,
    today: TODAY,
    nowUtc: ENTRY_CLOCK,
    ...overrides,
  };
}

function createValid(overrides: Partial<CreateEntryInput> = {}): ReturnType<typeof createEntry> {
  return createEntry(testDb.db, baseCreate(overrides));
}

function baseUpdate(overrides: Partial<UpdateEntryInput> = {}): UpdateEntryInput {
  return {
    id: ENTRY_UUID_1,
    kind: 'expense',
    amountMinor: 25000,
    categoryId: PRESET_FOOD,
    note: null,
    occurredOn: TODAY,
    today: TODAY,
    nowUtc: ENTRY_CLOCK_LATER,
    ...overrides,
  };
}

describe('entries-repo create, update, delete', () => {
  it('creates an entry with normalized text, persists it, and reads it back', () => {
    const created = expectOk(createValid({ note: '  Hello \n  world  ', amountMinor: 125050 }));
    expect(created).toMatchObject({
      id: ENTRY_UUID_1,
      kind: 'expense',
      amountMinor: 125050,
      categoryId: PRESET_FOOD,
      note: 'Hello world',
      occurredOn: TODAY,
      createdAt: ENTRY_CLOCK,
      updatedAt: ENTRY_CLOCK,
    });
    expect(expectOk(getEntryById(testDb.db, ENTRY_UUID_1))).toEqual(created);
    expect(expectOk(getEntryById(testDb.db, 'missing'))).toBeNull();

    const emptyNote = expectOk(
      createValid({
        id: ENTRY_UUID_2,
        note: '   ',
        nowUtc: ENTRY_CLOCK_2,
        occurredOn: YESTERDAY,
      }),
    );
    expect(emptyNote.note).toBeNull();
  });

  it('validates new entries before SQL and rejects invalid states', () => {
    const badInputs: Record<string, unknown>[] = [
      { ...baseCreate(), today: 'bad-date' },
      { ...baseCreate(), id: 'not-a-uuid' },
      { ...baseCreate(), kind: 'other' },
      { ...baseCreate(), amountMinor: 0 },
      { ...baseCreate(), amountMinor: -1 },
      { ...baseCreate(), amountMinor: 10_000_000_000 },
      { ...baseCreate(), categoryId: 'missing' },
      { ...baseCreate(), categoryId: PRESET_SALARY },
      { ...baseCreate(), note: 'x'.repeat(201) },
      { ...baseCreate(), occurredOn: '2026-02-30' },
      { ...baseCreate(), occurredOn: '1999-12-31' },
      { ...baseCreate(), occurredOn: '2030-01-02' },
      { ...baseCreate(), nowUtc: 'bad' },
    ];
    for (const bad of badInputs) {
      const result = createEntry(testDb.db, bad as unknown as CreateEntryInput);
      expect(requireValidationError(expectErr(result)).kind).toBe('validation');
    }
    expect(expectOk(getEntryDateRange(testDb.db))).toEqual({ min: null, max: null });

    // Archived categories are rejected for new entries by domain validation.
    expectOk(
      archiveCategory(testDb.db, {
        categoryId: PRESET_TRANSPORT,
        currentMonth: CURRENT_MONTH,
        nowUtc: FIXED_NOW,
        newBudgetVersionId: uuid(900),
      }),
    );
    const archived = requireValidationError(
      expectErr(createValid({ categoryId: PRESET_TRANSPORT })),
    );
    expect(archived.code).toBe('category_archived');

    // SQL failure on duplicate primary key maps to typed write failure.
    expectOk(createValid());
    const duplicate = requireDbFailure(expectErr(createValid()));
    expect(duplicate.code).toBe(IncidentCode.DB_WRITE_FAILED);
    expect(duplicate.context.phase).toBe('write');
    expect(duplicate.context.reason).toBe('constraint');
  });

  it('updates entries, preserves createdAt, treats no-op edits as unchanged, and handles archived categories', () => {
    const created = expectOk(createValid({ note: 'first' }));
    const updated = expectOk(
      updateEntry(
        testDb.db,
        baseUpdate({
          amountMinor: 30000,
          note: 'second',
          nowUtc: ENTRY_CLOCK_LATER,
        }),
      ),
    );
    expect(updated.changed).toBe(true);
    expect(updated.entry).toMatchObject({
      id: created.id,
      amountMinor: 30000,
      note: 'second',
      createdAt: created.createdAt,
      updatedAt: ENTRY_CLOCK_LATER,
    });

    const noop = expectOk(
      updateEntry(
        testDb.db,
        baseUpdate({
          amountMinor: 30000,
          note: 'second',
          nowUtc: '2030-01-02T10:00:00.000Z',
        }),
      ),
    );
    expect(noop.changed).toBe(false);
    expect(noop.entry).toEqual(updated.entry);
    expect(expectOk(getEntryById(testDb.db, ENTRY_UUID_1))?.updatedAt).toBe(ENTRY_CLOCK_LATER);
  });

  it('allows editing an old entry whose category is archived only when category and kind stay valid', () => {
    // Insert via SQL to model an entry that existed before its category was archived.
    testDb.connection.run(
      `INSERT INTO entries (id, kind, amount_minor, category_id, note, occurred_on, created_at, updated_at)
       VALUES (?, 'expense', 1500, ?, NULL, ?, ?, ?)`,
      [ENTRY_UUID_1, PRESET_TRANSPORT, TODAY, ENTRY_CLOCK, ENTRY_CLOCK],
    );
    expectOk(
      archiveCategory(testDb.db, {
        categoryId: PRESET_TRANSPORT,
        currentMonth: CURRENT_MONTH,
        nowUtc: FIXED_NOW,
        newBudgetVersionId: uuid(901),
      }),
    );

    const unchangedCategory = expectOk(
      updateEntry(
        testDb.db,
        baseUpdate({
          categoryId: PRESET_TRANSPORT,
          amountMinor: 2000,
          nowUtc: ENTRY_CLOCK_LATER,
        }),
      ),
    );
    expect(unchangedCategory.entry.categoryId).toBe(PRESET_TRANSPORT);

    const changedCategory = expectOk(
      updateEntry(
        testDb.db,
        baseUpdate({
          categoryId: PRESET_FOOD,
          amountMinor: 2500,
          nowUtc: ENTRY_CLOCK_LATER,
        }),
      ),
    );
    expect(changedCategory.entry.categoryId).toBe(PRESET_FOOD);

    // Reject an archived category when switching category back to it.
    const rejected = requireValidationError(
      expectErr(
        updateEntry(
          testDb.db,
          baseUpdate({
            categoryId: PRESET_TRANSPORT,
            amountMinor: 2500,
            nowUtc: ENTRY_CLOCK_LATER,
          }),
        ),
      ),
    );
    expect(rejected.code).toBe('category_archived');

    // Kind change with a matching active category works.
    const kindChanged = expectOk(
      updateEntry(
        testDb.db,
        baseUpdate({
          kind: 'income',
          categoryId: PRESET_SALARY,
          amountMinor: 2500,
          nowUtc: ENTRY_CLOCK_LATER,
        }),
      ),
    );
    expect(kindChanged.entry.kind).toBe('income');

    expectOk(
      updateEntry(
        testDb.db,
        baseUpdate({
          kind: 'income',
          categoryId: PRESET_SALARY,
          amountMinor: 2500,
          occurredOn: YESTERDAY,
          nowUtc: ENTRY_CLOCK_LATER,
        }),
      ),
    );
  });

  it('maps update validation errors and missing entries', () => {
    expectOk(createValid());
    const missing = requireValidationError(
      expectErr(updateEntry(testDb.db, baseUpdate({ id: uuid(999) }))),
    );
    expect(missing.code).toBe('input_invalid');

    const invalidToday = requireValidationError(
      expectErr(
        updateEntry(testDb.db, {
          ...baseUpdate(),
          today: 'bad' as unknown as typeof TODAY,
        }),
      ),
    );
    expect(invalidToday.code).toBe('date_invalid');

    const domainError = requireValidationError(
      expectErr(updateEntry(testDb.db, baseUpdate({ amountMinor: 0 }))),
    );
    expect(domainError.code).toBe('amount_invalid');

    const oldNow = requireValidationError(
      expectErr(
        updateEntry(
          testDb.db,
          baseUpdate({
            amountMinor: 26000,
            nowUtc: '2020-01-01T00:00:00.000Z',
          }),
        ),
      ),
    );
    expect(oldNow.code).toBe('input_invalid');
  });

  it('deletes entries idempotently', () => {
    expectOk(createValid());
    expect(expectOk(deleteEntry(testDb.db, ENTRY_UUID_1))).toEqual({ deleted: true });
    expect(expectOk(getEntryById(testDb.db, ENTRY_UUID_1))).toBeNull();
    expect(expectOk(deleteEntry(testDb.db, ENTRY_UUID_1))).toEqual({ deleted: false });
  });
});

describe('entries-repo Today, History, summaries, and range queries', () => {
  beforeEach(() => {
    expectOk(
      createValid({
        id: ENTRY_UUID_1,
        kind: 'expense',
        amountMinor: 25000,
        categoryId: PRESET_FOOD,
        occurredOn: TODAY,
        nowUtc: ENTRY_CLOCK,
      }),
    );
    expectOk(
      createValid({
        id: ENTRY_UUID_2,
        kind: 'expense',
        amountMinor: 5000,
        categoryId: PRESET_TRANSPORT,
        occurredOn: TODAY,
        nowUtc: ENTRY_CLOCK_2,
      }),
    );
    expectOk(
      createValid({
        id: ENTRY_UUID_3,
        kind: 'income',
        amountMinor: 100000,
        categoryId: PRESET_SALARY,
        occurredOn: TODAY,
        nowUtc: ENTRY_CLOCK_3,
      }),
    );
    expectOk(
      createValid({
        id: ENTRY_UUID_4,
        kind: 'expense',
        amountMinor: 1000,
        categoryId: PRESET_FOOD,
        occurredOn: YESTERDAY,
        nowUtc: ENTRY_CLOCK,
      }),
    );
    expectOk(
      createValid({
        id: uuid(40),
        kind: 'income',
        amountMinor: 5000,
        categoryId: PRESET_INCOME_OTHER,
        occurredOn: '2029-12-01',
        nowUtc: ENTRY_CLOCK,
      }),
    );
  });

  it('lists Today entries in created-desc order and computes day totals', () => {
    const todayEntries = expectOk(listEntriesForDate(testDb.db, { occurredOn: TODAY }));
    expect(todayEntries.map((entry) => entry.id)).toEqual([
      ENTRY_UUID_3,
      ENTRY_UUID_2,
      ENTRY_UUID_1,
    ]);
    expect(expectOk(getDayTotals(testDb.db, { occurredOn: TODAY }))).toEqual({
      spent: 30000,
      received: 100000,
    });
    expect(expectOk(getDayTotals(testDb.db, { occurredOn: '2029-12-05' }))).toEqual({
      spent: 0,
      received: 0,
    });
    expect(
      requireValidationError(expectErr(listEntriesForDate(testDb.db, { occurredOn: 'bad' }))).code,
    ).toBe('date_invalid');
    expect(
      requireValidationError(expectErr(getDayTotals(testDb.db, { occurredOn: '2026-02-30' }))).code,
    ).toBe('date_invalid');
  });

  it('computes full-month summary independent of filters', () => {
    expect(expectOk(getMonthSummary(testDb.db, { monthKey: CURRENT_MONTH }))).toEqual({
      spent: 30000,
      received: 100000,
    });
    expect(expectOk(getMonthSummary(testDb.db, { monthKey: mk(202912) }))).toEqual({
      spent: 1000,
      received: 5000,
    });
    expect(
      requireValidationError(
        expectErr(
          getMonthSummary(testDb.db, {
            monthKey: 203013 as unknown as typeof CURRENT_MONTH,
          }),
        ),
      ).code,
    ).toBe('input_invalid');
  });

  it('lists History entries with combined filters and orders newest date/created first', () => {
    const allThisMonth = expectOk(listEntriesForMonth(testDb.db, { monthKey: CURRENT_MONTH }));
    expect(allThisMonth.map((entry) => entry.id)).toEqual([
      ENTRY_UUID_3,
      ENTRY_UUID_2,
      ENTRY_UUID_1,
    ]);
    const expenses = expectOk(
      listEntriesForMonth(testDb.db, { monthKey: CURRENT_MONTH, kind: 'expense' }),
    );
    expect(expenses.map((entry) => entry.id)).toEqual([ENTRY_UUID_2, ENTRY_UUID_1]);
    const income = expectOk(
      listEntriesForMonth(testDb.db, { monthKey: CURRENT_MONTH, kind: 'income' }),
    );
    expect(income.map((entry) => entry.id)).toEqual([ENTRY_UUID_3]);
    const food = expectOk(
      listEntriesForMonth(testDb.db, {
        monthKey: CURRENT_MONTH,
        kind: 'expense',
        categoryId: PRESET_FOOD,
      }),
    );
    expect(food.map((entry) => entry.id)).toEqual([ENTRY_UUID_1]);
    const previousMonth = expectOk(listEntriesForMonth(testDb.db, { monthKey: mk(202912) }));
    expect(previousMonth.map((entry) => entry.id)).toEqual([ENTRY_UUID_4, uuid(40)]);
    const filteredEmpty = expectOk(
      listEntriesForMonth(testDb.db, {
        monthKey: CURRENT_MONTH,
        kind: 'income',
        categoryId: PRESET_FOOD,
      }),
    );
    expect(filteredEmpty).toEqual([]);
    expect(
      requireValidationError(
        expectErr(
          listEntriesForMonth(testDb.db, {
            monthKey: CURRENT_MONTH,
            kind: 'other' as unknown as 'expense',
          }),
        ),
      ).code,
    ).toBe('kind_invalid');
    expect(
      requireValidationError(
        expectErr(
          listEntriesForMonth(testDb.db, { monthKey: 0 as unknown as typeof CURRENT_MONTH }),
        ),
      ).code,
    ).toBe('input_invalid');
  });

  it('lists entries in a date range with filters and reads date range', () => {
    const range = expectOk(
      listEntriesInRange(testDb.db, {
        fromDate: YESTERDAY,
        toDate: TODAY,
        kind: 'expense',
        categoryId: PRESET_FOOD,
      }),
    );
    expect(range.map((entry) => entry.id)).toEqual([ENTRY_UUID_4, ENTRY_UUID_1]);
    const reversed = expectOk(
      listEntriesInRange(testDb.db, { fromDate: TODAY, toDate: YESTERDAY }),
    );
    expect(reversed).toEqual([]);
    expect(
      requireValidationError(
        expectErr(
          listEntriesInRange(testDb.db, {
            fromDate: 'bad' as unknown as typeof TODAY,
            toDate: TODAY,
          }),
        ),
      ).field,
    ).toBe('fromDate');
    expect(
      requireValidationError(
        expectErr(
          listEntriesInRange(testDb.db, {
            fromDate: TODAY,
            toDate: 'bad' as unknown as typeof TODAY,
          }),
        ),
      ).field,
    ).toBe('toDate');
    expect(
      requireValidationError(
        expectErr(
          listEntriesInRange(testDb.db, {
            fromDate: YESTERDAY,
            toDate: TODAY,
            kind: 'bad' as unknown as 'expense',
          }),
        ),
      ).code,
    ).toBe('kind_invalid');

    expect(expectOk(getEntryDateRange(testDb.db))).toEqual({
      min: '2029-12-01',
      max: TODAY,
    });
  });

  it('maps malformed entry rows and schema failures to typed query failures', () => {
    testDb.connection.exec('PRAGMA ignore_check_constraints = ON');
    testDb.connection.run('UPDATE entries SET occurred_on = ? WHERE id = ?', ['bad', ENTRY_UUID_1]);
    testDb.connection.exec('PRAGMA ignore_check_constraints = OFF');
    const malformed = requireDbFailure(expectErr(getEntryById(testDb.db, ENTRY_UUID_1)));
    expect(malformed.code).toBe(IncidentCode.DB_QUERY_FAILED);

    testDb.connection.exec('DROP TABLE entries');
    const dropped = requireDbFailure(
      expectErr(listEntriesForDate(testDb.db, { occurredOn: TODAY })),
    );
    expect(dropped.code).toBe(IncidentCode.DB_QUERY_FAILED);
    expect(dropped.context.sqliteMessage).toContain('no such table');
  });
});
