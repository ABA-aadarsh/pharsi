import {
  createEntryRecord,
  earliestHistoryMonth,
  entriesInMonth,
  entriesOnDate,
  signedEntryAmountText,
  summarizeEntries,
  updateEntryRecord,
  validateEntryUpdate,
  validateNewEntry,
  type Entry,
  type EntryInput,
  type EntryValidationContext,
} from '@/domain/entries';
import { NBSP } from '@/domain/money';
import { expectErrValue, expectOkValue, TS, category, entry, ld, minor, mk } from './test-builders';

const food = category({ id: 'preset_expense_food_drink' });
const archivedFood = category({
  id: 'archived_food',
  name: 'Old Food',
  nameKey: 'old food',
  isArchived: true,
  archivedAt: TS,
});
const salary = category({
  id: 'preset_income_salary',
  kind: 'income',
  name: 'Salary',
  nameKey: 'salary',
  iconKey: 'briefcase',
  colorKey: 'blue',
});
const archivedSalary = category({
  id: 'archived_salary',
  kind: 'income',
  name: 'Old Salary',
  nameKey: 'old salary',
  iconKey: 'briefcase',
  colorKey: 'blue',
  isArchived: true,
  archivedAt: TS,
});
const context: EntryValidationContext = {
  categories: [food, archivedFood, salary, archivedSalary],
  today: ld('2026-12-17'),
};
const entryId = '8f0a7b0e-5a5e-4f1c-9a67-3a2f0d6f7c11';

function input(overrides: Partial<EntryInput> = {}): EntryInput {
  return {
    kind: 'expense',
    amountMinor: 25000,
    categoryId: food.id,
    note: null,
    occurredOn: '2026-12-17',
    ...overrides,
  };
}

describe('Create entry validation', () => {
  it('accepts valid expense and income entries with normalised note and date limits', () => {
    expect(expectOkValue(validateNewEntry(input(), context))).toEqual({
      kind: 'expense',
      amountMinor: 25000,
      categoryId: food.id,
      note: null,
      occurredOn: ld('2026-12-17'),
    });
    expect(
      expectOkValue(
        validateNewEntry(
          input({
            kind: 'income',
            amountMinor: 200000,
            categoryId: salary.id,
            note: '  Bonus   pay ',
            occurredOn: '2000-01-01',
          }),
          context,
        ),
      ),
    ).toEqual({
      kind: 'income',
      amountMinor: 200000,
      categoryId: salary.id,
      note: 'Bonus pay',
      occurredOn: ld('2000-01-01'),
    });
    expect(expectOkValue(validateNewEntry(input({ note: '   ' }), context)).note).toBeNull();
    expect(
      expectOkValue(validateNewEntry(input({ occurredOn: '2026-12-16' }), context)).occurredOn,
    ).toBe(ld('2026-12-16'));
  });

  it('rejects invalid kind, amount, note, date, and category', () => {
    expect(expectErrValue(validateNewEntry(input({ kind: 'transfer' }), context))).toMatchObject({
      code: 'kind_invalid',
      field: 'kind',
    });
    for (const amountMinor of [0, -1, 1.5, NaN, 10_000_000_000]) {
      expect(expectErrValue(validateNewEntry(input({ amountMinor }), context))).toMatchObject({
        code: 'amount_invalid',
        field: 'amountMinor',
      });
    }
    expect(
      expectErrValue(validateNewEntry(input({ note: 'Bad\u0000note' }), context)),
    ).toMatchObject({ code: 'note_invalid', field: 'note' });
    expect(
      expectErrValue(validateNewEntry(input({ note: 'n'.repeat(201) }), context)),
    ).toMatchObject({ code: 'note_invalid', field: 'note' });
    for (const occurredOn of ['2026-12-18', '1999-12-31', '2026-02-30', 'not-a-date']) {
      expect(expectErrValue(validateNewEntry(input({ occurredOn }), context))).toMatchObject({
        code: 'date_invalid',
        field: 'occurredOn',
      });
    }
    expect(
      expectErrValue(validateNewEntry(input({ categoryId: 'missing' }), context)),
    ).toMatchObject({ code: 'category_not_found', field: 'categoryId' });
    expect(
      expectErrValue(validateNewEntry(input({ categoryId: salary.id }), context)),
    ).toMatchObject({ code: 'kind_mismatch', field: 'categoryId' });
    expect(
      expectErrValue(validateNewEntry(input({ categoryId: archivedFood.id }), context)),
    ).toMatchObject({ code: 'category_archived', field: 'categoryId' });
  });
});

describe('Update entry validation', () => {
  const existing: Entry = entry({
    id: entryId,
    note: 'old note',
    occurredOn: ld('2026-12-16'),
  });

  it('reports unchanged when fields are equal after normalisation', () => {
    const result = expectOkValue(
      validateEntryUpdate(
        existing,
        input({ note: '  old   note ', occurredOn: '2026-12-16' }),
        context,
      ),
    );
    expect(result.changed).toBe(false);
    expect(result.fields).toEqual({
      kind: 'expense',
      amountMinor: 25000,
      categoryId: food.id,
      note: 'old note',
      occurredOn: ld('2026-12-16'),
    });
    const noNote: Entry = entry({ id: entryId, note: null });
    expect(expectOkValue(validateEntryUpdate(noNote, input({ note: '  ' }), context)).changed).toBe(
      false,
    );
  });

  it('detects changed fields and kind change to an active category of the new kind', () => {
    const result = expectOkValue(
      validateEntryUpdate(
        existing,
        input({
          kind: 'income',
          amountMinor: 500000,
          categoryId: salary.id,
          note: 'Raise',
          occurredOn: '2026-12-17',
        }),
        context,
      ),
    );
    expect(result.changed).toBe(true);
    expect(result.fields).toEqual({
      kind: 'income',
      amountMinor: 500000,
      categoryId: salary.id,
      note: 'Raise',
      occurredOn: ld('2026-12-17'),
    });
  });

  it('allows an archived category when unchanged and kind unchanged', () => {
    const archivedEntry: Entry = entry({
      id: entryId,
      categoryId: archivedFood.id,
      note: 'old note',
      occurredOn: ld('2026-12-16'),
    });
    const unchanged = expectOkValue(
      validateEntryUpdate(
        archivedEntry,
        input({
          categoryId: archivedFood.id,
          note: 'old note',
          occurredOn: '2026-12-16',
        }),
        context,
      ),
    );
    expect(unchanged.changed).toBe(false);

    const changedAmount = expectOkValue(
      validateEntryUpdate(
        archivedEntry,
        input({
          categoryId: archivedFood.id,
          amountMinor: 30000,
          note: 'old note',
          occurredOn: '2026-12-16',
        }),
        context,
      ),
    );
    expect(changedAmount.changed).toBe(true);
    expect(changedAmount.fields.amountMinor).toBe(30000);
  });

  it('rejects changing category to archived or changing kind with archived/mismatched category', () => {
    expect(
      expectErrValue(
        validateEntryUpdate(existing, input({ categoryId: archivedFood.id }), context),
      ),
    ).toMatchObject({ code: 'category_archived', field: 'categoryId' });

    const archivedEntry: Entry = entry({
      id: entryId,
      categoryId: archivedFood.id,
      note: 'old note',
    });
    expect(
      expectErrValue(
        validateEntryUpdate(
          archivedEntry,
          input({ categoryId: archivedFood.id, kind: 'income' }),
          context,
        ),
      ),
    ).toMatchObject({ code: 'kind_mismatch' });

    const archivedIncomeEntry: Entry = entry({
      id: entryId,
      kind: 'income',
      categoryId: archivedSalary.id,
    });
    expect(
      expectErrValue(
        validateEntryUpdate(
          archivedIncomeEntry,
          input({ kind: 'expense', categoryId: archivedSalary.id }),
          context,
        ),
      ),
    ).toMatchObject({ code: 'kind_mismatch' });

    expect(
      expectErrValue(validateEntryUpdate(existing, input({ categoryId: 'missing' }), context)),
    ).toMatchObject({ code: 'category_not_found' });
  });

  it('propagates basic field validation failures', () => {
    expect(
      expectErrValue(validateEntryUpdate(existing, input({ amountMinor: 0 }), context)),
    ).toMatchObject({ code: 'amount_invalid' });
    expect(
      expectErrValue(validateEntryUpdate(existing, input({ occurredOn: '2026-12-18' }), context)),
    ).toMatchObject({ code: 'date_invalid' });
    expect(
      expectErrValue(validateEntryUpdate(existing, input({ note: 'x'.repeat(201) }), context)),
    ).toMatchObject({ code: 'note_invalid' });
    expect(
      expectErrValue(validateEntryUpdate(existing, input({ kind: 'other' }), context)),
    ).toMatchObject({ code: 'kind_invalid' });
  });
});

describe('Entry record builders', () => {
  it('creates an entry record with id and matching timestamps', () => {
    const created = expectOkValue(
      createEntryRecord({
        id: entryId,
        input: input({ note: '  lunch ' }),
        context,
        nowUtc: TS,
      }),
    );
    expect(created).toEqual({
      id: entryId,
      kind: 'expense',
      amountMinor: minor(25000),
      categoryId: food.id,
      note: 'lunch',
      occurredOn: ld('2026-12-17'),
      createdAt: TS,
      updatedAt: TS,
    });
  });

  it('rejects invalid id or timestamp and propagates validation errors', () => {
    expect(
      expectErrValue(createEntryRecord({ id: 'bad-id', input: input(), context, nowUtc: TS })),
    ).toMatchObject({ code: 'input_invalid', field: 'id' });
    expect(
      expectErrValue(
        createEntryRecord({ id: entryId, input: input(), context, nowUtc: 'not-a-timestamp' }),
      ),
    ).toMatchObject({ code: 'input_invalid', field: 'nowUtc' });
    expect(
      expectErrValue(
        createEntryRecord({ id: entryId, input: input({ amountMinor: 0 }), context, nowUtc: TS }),
      ),
    ).toMatchObject({ code: 'amount_invalid' });
  });

  it('returns existing entry unchanged on no-op update', () => {
    const existing = entry({
      id: entryId,
      categoryId: archivedFood.id,
      occurredOn: ld('2026-12-16'),
    });
    const result = expectOkValue(
      updateEntryRecord({
        existing,
        input: input({ categoryId: archivedFood.id, occurredOn: '2026-12-16' }),
        context,
        nowUtc: '2026-12-17T11:00:00.000Z',
      }),
    );
    expect(result.changed).toBe(false);
    expect(result.entry).toBe(existing);
  });

  it('updates changed fields preserving id and createdAt', () => {
    const existing = entry({ id: entryId, createdAt: TS, updatedAt: TS });
    const later = '2026-12-17T11:00:00.000Z';
    const result = expectOkValue(
      updateEntryRecord({
        existing,
        input: input({ amountMinor: 40000, note: 'new' }),
        context,
        nowUtc: later,
      }),
    );
    expect(result.changed).toBe(true);
    expect(result.entry).toEqual({
      ...existing,
      amountMinor: 40000,
      note: 'new',
      updatedAt: later,
    });
    expect(result.entry.id).toBe(entryId);
    expect(result.entry.createdAt).toBe(TS);
  });

  it('rejects invalid or earlier updatedAt for a changed update', () => {
    const existing = entry({ id: entryId, createdAt: TS });
    expect(
      expectErrValue(
        updateEntryRecord({
          existing,
          input: input({ amountMinor: 30000 }),
          context,
          nowUtc: 'bad',
        }),
      ),
    ).toMatchObject({ code: 'input_invalid', field: 'nowUtc' });
    expect(
      expectErrValue(
        updateEntryRecord({
          existing,
          input: input({ amountMinor: 30000 }),
          context,
          nowUtc: '2026-12-17T09:59:59.999Z',
        }),
      ),
    ).toMatchObject({ code: 'input_invalid', field: 'nowUtc' });
    expect(
      expectErrValue(
        updateEntryRecord({
          existing,
          input: input({ amountMinor: 0 }),
          context,
          nowUtc: '2026-12-17T11:00:00.000Z',
        }),
      ),
    ).toMatchObject({ code: 'amount_invalid' });
  });
});

describe('Entry summaries and filters', () => {
  const entries: Entry[] = [
    entry({ id: 'e1', amountMinor: minor(10000), occurredOn: ld('2026-12-17') }),
    entry({
      id: 'e2',
      kind: 'income',
      amountMinor: minor(200000),
      categoryId: salary.id,
      occurredOn: ld('2026-12-17'),
    }),
    entry({ id: 'e3', amountMinor: minor(5000), occurredOn: ld('2026-12-01') }),
    entry({ id: 'e4', amountMinor: minor(7000), occurredOn: ld('2026-11-30') }),
  ];

  it('summarises spent and received separately with zero defaults', () => {
    expect(summarizeEntries([])).toEqual({ spent: 0, received: 0 });
    expect(summarizeEntries(entries)).toEqual({ spent: 22000, received: 200000 });
    expect(summarizeEntries(entries.slice(0, 1))).toEqual({ spent: 10000, received: 0 });
    expect(summarizeEntries(entries.slice(1, 2))).toEqual({ spent: 0, received: 200000 });
  });

  it('formats signed list amounts by kind', () => {
    expect(signedEntryAmountText(entries[0] as Entry)).toBe(`\u2212${NBSP}Rs${NBSP}100`);
    expect(signedEntryAmountText(entries[1] as Entry)).toBe(`+${NBSP}Rs${NBSP}2,000`);
  });

  it('filters entries by local date and month key', () => {
    expect(entriesOnDate(entries, ld('2026-12-17')).map((item) => item.id)).toEqual(['e1', 'e2']);
    expect(entriesOnDate(entries, ld('2026-12-16'))).toEqual([]);
    expect(entriesInMonth(entries, mk(202612)).map((item) => item.id)).toEqual(['e1', 'e2', 'e3']);
    expect(entriesInMonth(entries, mk(202611)).map((item) => item.id)).toEqual(['e4']);
    expect(entriesInMonth(entries, mk(202701))).toEqual([]);
  });

  it('computes earliest history month from tracking start and backdated entries', () => {
    expect(earliestHistoryMonth(ld('2026-12-17'), [])).toBe(mk(202612));
    expect(earliestHistoryMonth(ld('2026-12-17'), entries)).toBe(mk(202611));
    expect(
      earliestHistoryMonth(ld('2026-12-17'), [
        entry({ id: 'x', occurredOn: ld('2026-12-02') }),
        entry({ id: 'y', occurredOn: ld('2026-10-15') }),
        entry({ id: 'z', occurredOn: ld('2026-11-20') }),
      ]),
    ).toBe(mk(202610));
    expect(
      earliestHistoryMonth(ld('2026-12-17'), [entry({ id: 'x', occurredOn: ld('2027-01-02') })]),
    ).toBe(mk(202612));
  });
});
