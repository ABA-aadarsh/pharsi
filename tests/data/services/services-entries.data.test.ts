import { IncidentCode } from '@/domain/errors';
import type { EntryKind } from '@/domain/entries';
import {
  createServiceEnv,
  serviceFailure,
  serviceValidation,
  type ServiceTestEnvironment,
} from './helpers';

const FOOD = 'preset_expense_food_drink';
const GROCERIES = 'preset_expense_groceries';
const TRANSPORT = 'preset_expense_transport';
const SALARY = 'preset_income_salary';

function rawValues(env: ServiceTestEnvironment, sql: string): unknown[][] {
  const result = env.raw.exec(sql);
  return result[0]?.values ?? [];
}

describe('entry service (data, sql.js)', () => {
  let env: ServiceTestEnvironment;

  beforeEach(async () => {
    env = await createServiceEnv();
  });

  afterEach(() => {
    env.close();
  });

  it('creates entries with validation, normalisation, and a success trace', async () => {
    env.clock.setNow('2030-01-01T10:00:00.000Z');
    const created = await env.services.entries.createEntry({
      kind: 'expense',
      amountMinor: 25_000,
      categoryId: FOOD,
      note: '  lunch   with friends  ',
      occurredOn: '2030-01-01',
      source: 'add',
    });
    if (!created.ok) throw new Error('expected entry create');
    expect(created.value).toMatchObject({
      kind: 'expense',
      amountMinor: 25_000,
      categoryId: FOOD,
      note: 'lunch with friends',
      occurredOn: '2030-01-01',
      createdAt: '2030-01-01T10:00:00.000Z',
      updatedAt: '2030-01-01T10:00:00.000Z',
    });

    const emptyNote = await env.services.entries.createEntry({
      kind: 'income',
      amountMinor: 200_000,
      categoryId: SALARY,
      note: '   ',
      occurredOn: '2030-01-01',
    });
    if (!emptyNote.ok) throw new Error('expected income create');
    expect(emptyNote.value.note).toBeNull();

    const logs = await env.logger.readLogs();
    expect(logs.incidents).toHaveLength(0);
    const completion = logs.traces.find(
      (trace) => trace.operation === 'entry.create' && trace.event === 'operation',
    );
    expect(completion?.outcome).toBe('ok');
    expect(completion?.context.source).toBe('add');
    expect(completion?.context.trigger).toBe('mutation');
  });

  it('returns validation errors for invalid create input without incidents or traces', async () => {
    env.clock.setNow('2030-01-01T10:00:00.000Z');
    const input = {
      kind: 'expense',
      amountMinor: 1000,
      categoryId: FOOD,
      note: null,
      occurredOn: '2030-01-01',
    };
    expect(
      serviceValidation(await env.services.entries.createEntry({ ...input, amountMinor: 0 })),
    ).toMatchObject({ code: 'amount_invalid', field: 'amountMinor' });
    expect(
      serviceValidation(await env.services.entries.createEntry({ ...input, amountMinor: 10.5 })),
    ).toMatchObject({ code: 'amount_invalid' });
    expect(
      serviceValidation(await env.services.entries.createEntry({ ...input, kind: 'other' })),
    ).toMatchObject({ code: 'kind_invalid', field: 'kind' });
    expect(
      serviceValidation(await env.services.entries.createEntry({ ...input, categoryId: SALARY })),
    ).toMatchObject({ code: 'kind_mismatch', field: 'categoryId' });
    expect(
      serviceValidation(
        await env.services.entries.createEntry({
          ...input,
          categoryId: '00000000-0000-4000-8000-00000000ffff',
        }),
      ),
    ).toMatchObject({ code: 'category_not_found' });
    expect(
      serviceValidation(
        await env.services.entries.createEntry({ ...input, occurredOn: '2030-01-02' }),
      ),
    ).toMatchObject({ code: 'date_invalid', field: 'occurredOn' });
    expect(
      serviceValidation(
        await env.services.entries.createEntry({ ...input, occurredOn: '1999-12-31' }),
      ),
    ).toMatchObject({ code: 'date_invalid' });
    expect(
      serviceValidation(
        await env.services.entries.createEntry({ ...input, occurredOn: '2030-02-30' }),
      ),
    ).toMatchObject({ code: 'date_invalid' });
    expect(
      serviceValidation(
        await env.services.entries.createEntry({ ...input, note: 'n'.repeat(201) }),
      ),
    ).toMatchObject({ code: 'note_invalid', field: 'note' });

    const archivedFood = await env.services.categories.archiveCategory(FOOD);
    if (!archivedFood.ok) throw new Error('expected archive');
    expect(serviceValidation(await env.services.entries.createEntry(input))).toMatchObject({
      code: 'category_archived',
      field: 'categoryId',
    });

    const logs = await env.logger.readLogs();
    expect(logs.incidents).toHaveLength(0);
    // Only the successful category archive wrote a trace.
    expect(logs.traces.filter((trace) => trace.operation === 'entry.create')).toHaveLength(0);
    expect(rawValues(env, 'SELECT COUNT(*) FROM entries')).toEqual([[0]]);
  });

  it('updates entries preserving identity/createdAt, handles no-ops and archived categories', async () => {
    env.clock.setNow('2030-01-01T10:00:00.000Z');
    const created = await env.services.entries.createEntry({
      kind: 'expense',
      amountMinor: 10_000,
      categoryId: FOOD,
      note: 'lunch',
      occurredOn: '2030-01-01',
    });
    if (!created.ok) throw new Error('expected entry create');
    const entry = created.value;

    env.clock.advance(60_000);
    const unchanged = await env.services.entries.updateEntry({
      id: entry.id,
      kind: 'expense',
      amountMinor: 10_000,
      categoryId: FOOD,
      note: '  lunch ',
      occurredOn: '2030-01-01',
    });
    if (!unchanged.ok) throw new Error('expected unchanged update');
    expect(unchanged.value.changed).toBe(false);
    expect(unchanged.value.entry).toEqual(entry);

    env.clock.advance(60_000);
    const updated = await env.services.entries.updateEntry({
      id: entry.id,
      kind: 'expense',
      amountMinor: 12_500,
      categoryId: FOOD,
      note: 'lunch updated',
      occurredOn: '2029-12-31',
      source: 'edit',
    });
    if (!updated.ok) throw new Error('expected entry update');
    expect(updated.value.changed).toBe(true);
    expect(updated.value.entry).toMatchObject({
      id: entry.id,
      createdAt: entry.createdAt,
      updatedAt: '2030-01-01T10:02:00.000Z',
      amountMinor: 12_500,
      note: 'lunch updated',
      occurredOn: '2029-12-31',
    });

    // Archived category stays valid for an entry when left unchanged.
    if (!(await env.services.categories.archiveCategory(FOOD)).ok) {
      throw new Error('expected food archive');
    }
    if (!(await env.services.categories.archiveCategory(TRANSPORT)).ok) {
      throw new Error('expected transport archive');
    }
    env.clock.advance(60_000);
    const archivedUnchanged = await env.services.entries.updateEntry({
      id: entry.id,
      kind: 'expense',
      amountMinor: 13_000,
      categoryId: FOOD,
      note: 'lunch updated',
      occurredOn: '2029-12-31',
    });
    if (!archivedUnchanged.ok) throw new Error('expected archived category edit');
    expect(archivedUnchanged.value.changed).toBe(true);
    expect(archivedUnchanged.value.entry.amountMinor).toBe(13_000);

    const archivedChanged = await env.services.entries.updateEntry({
      id: entry.id,
      kind: 'expense',
      amountMinor: 13_500,
      categoryId: TRANSPORT,
      note: null,
      occurredOn: '2029-12-31',
    });
    expect(serviceValidation(archivedChanged)).toMatchObject({
      code: 'category_archived',
      field: 'categoryId',
    });

    // Changing kind requires an active category of the new kind.
    env.clock.advance(60_000);
    const kindChanged = await env.services.entries.updateEntry({
      id: entry.id,
      kind: 'income',
      amountMinor: 20_000,
      categoryId: SALARY,
      note: null,
      occurredOn: '2030-01-01',
    });
    if (!kindChanged.ok) throw new Error('expected kind change');
    expect(kindChanged.value.changed).toBe(true);
    expect(kindChanged.value.entry).toMatchObject({
      id: entry.id,
      kind: 'income',
      categoryId: SALARY,
      createdAt: entry.createdAt,
    });

    const missing = await env.services.entries.updateEntry({
      id: '00000000-0000-4000-8000-00000000ffff',
      kind: 'expense',
      amountMinor: 1000,
      categoryId: FOOD,
      note: null,
      occurredOn: '2030-01-01',
    });
    expect(serviceValidation(missing)).toMatchObject({ code: 'input_invalid', field: 'id' });

    const badAmount = await env.services.entries.updateEntry({
      id: entry.id,
      kind: 'income',
      amountMinor: 0,
      categoryId: SALARY,
      note: null,
      occurredOn: '2030-01-01',
    });
    expect(serviceValidation(badAmount)).toMatchObject({ code: 'amount_invalid' });

    const logs = await env.logger.readLogs();
    expect(logs.incidents).toHaveLength(0);
    expect(
      logs.traces.filter((trace) => trace.operation === 'entry.update' && trace.outcome === 'ok')
        .length,
    ).toBeGreaterThanOrEqual(4);
  });

  it('deletes idempotently and returns missing entries as null', async () => {
    env.clock.setNow('2030-01-01T10:00:00.000Z');
    const created = await env.services.entries.createEntry({
      kind: 'expense',
      amountMinor: 1000,
      categoryId: FOOD,
      note: null,
      occurredOn: '2030-01-01',
    });
    if (!created.ok) throw new Error('expected entry create');
    const id = created.value.id;

    const view = await env.services.entries.getEntry(id);
    if (!view.ok) throw new Error('expected entry view');
    expect(view.value?.entry.id).toBe(id);
    expect(view.value?.category.id).toBe(FOOD);

    const deleted = await env.services.entries.deleteEntry(id);
    if (!deleted.ok) throw new Error('expected delete');
    expect(deleted.value).toEqual({ deleted: true });

    const deletedAgain = await env.services.entries.deleteEntry(id, {
      source: 'edit',
      trigger: 'user_retry',
    });
    if (!deletedAgain.ok) throw new Error('expected idempotent delete');
    expect(deletedAgain.value).toEqual({ deleted: false });

    const missingView = await env.services.entries.getEntry(id);
    if (!missingView.ok) throw new Error('expected missing view');
    expect(missingView.value).toBeNull();

    const logs = await env.logger.readLogs();
    expect(logs.incidents).toHaveLength(0);
    expect(
      logs.traces.filter((trace) => trace.operation === 'entry.delete' && trace.outcome === 'ok'),
    ).toHaveLength(2);
  });

  it('builds Today view with local date, category views, totals, and newest-first order', async () => {
    env.clock.setNow('2030-01-01T20:00:00.000Z');
    const expense = await env.services.entries.createEntry({
      kind: 'expense',
      amountMinor: 25_000,
      categoryId: FOOD,
      note: null,
      occurredOn: '2030-01-02',
    });
    if (!expense.ok) throw new Error('expected expense');
    env.clock.advance(60_000);
    const income = await env.services.entries.createEntry({
      kind: 'income',
      amountMinor: 200_000,
      categoryId: SALARY,
      note: null,
      occurredOn: '2030-01-02',
    });
    if (!income.ok) throw new Error('expected income');
    const yesterday = await env.services.entries.createEntry({
      kind: 'expense',
      amountMinor: 9_000,
      categoryId: FOOD,
      note: null,
      occurredOn: '2030-01-01',
    });
    if (!yesterday.ok) throw new Error('expected yesterday entry');

    const today = await env.services.entries.getTodayView({ source: 'today' });
    if (!today.ok) throw new Error('expected today view');
    expect(today.value.localDate).toBe('2030-01-02');
    expect(today.value.entries.map((view) => view.entry.id)).toEqual([
      income.value.id,
      expense.value.id,
    ]);
    expect(today.value.entries[0]?.category.name).toBe('Salary');
    expect(today.value.totals).toEqual({ spent: 25_000, received: 200_000 });
    const trace = (await env.logger.readLogs()).traces.find(
      (item) => item.operation === 'db.query' && item.outcome === 'ok',
    );
    expect(trace?.context.source).toBe('today');
  });

  it('builds History view with backdated earliest month, summary independent of filters, and ordered category options', async () => {
    env.clock.setNow('2030-03-15T10:00:00.000Z');
    const onboarded = await env.services.settings.completeOnboarding({
      themeMode: 'system',
      reminderEnabled: true,
      reminderHour: 21,
      reminderMinute: 0,
    });
    if (!onboarded.ok) throw new Error('expected onboarding');

    const seed = async (
      categoryId: string,
      kind: EntryKind,
      amountMinor: number,
      occurredOn: string,
      advanceMs: number,
    ) => {
      const result = await env.services.entries.createEntry({
        kind,
        amountMinor,
        categoryId,
        note: null,
        occurredOn,
      });
      if (!result.ok) throw new Error('expected entry seed');
      env.clock.advance(advanceMs);
      return result.value;
    };

    const groceries = await seed(GROCERIES, 'expense', 3_000, '2030-03-09', 1000);
    const food = await seed(FOOD, 'expense', 10_000, '2030-03-10', 1000);
    const salary = await seed(SALARY, 'income', 50_000, '2030-03-11', 1000);
    const transport = await seed(TRANSPORT, 'expense', 5_000, '2030-03-12', 1000);
    const backdated = await seed(FOOD, 'expense', 7_000, '2030-01-20', 1000);
    if (!(await env.services.categories.archiveCategory(GROCERIES)).ok) {
      throw new Error('expected groceries archive');
    }

    const march = await env.services.entries.getHistoryView({ monthKey: 203003 });
    if (!march.ok) throw new Error('expected march history');
    expect(march.value).toMatchObject({
      localDate: '2030-03-15',
      monthKey: 203003,
      monthLabelLong: 'March 2030',
      currentMonthKey: 203003,
      earliestMonthKey: 203001,
      canGoPrevious: true,
      canGoNext: false,
      summary: { spent: 18_000, received: 50_000 },
      kind: null,
      categoryId: null,
    });
    expect(march.value.entries.map((view) => view.entry.id)).toEqual([
      transport.id,
      salary.id,
      food.id,
      groceries.id,
    ]);
    expect(march.value.categoryOptions.map((category) => category.id)).toEqual([
      FOOD,
      TRANSPORT,
      GROCERIES,
      SALARY,
    ]);

    const filtered = await env.services.entries.getHistoryView({
      monthKey: 203003,
      kind: 'expense',
      categoryId: FOOD,
    });
    if (!filtered.ok) throw new Error('expected filtered history');
    expect(filtered.value.entries.map((view) => view.entry.id)).toEqual([food.id]);
    expect(filtered.value.summary).toEqual({ spent: 18_000, received: 50_000 });
    expect(filtered.value.categoryOptions).toHaveLength(4);
    expect(filtered.value.kind).toBe('expense');
    expect(filtered.value.categoryId).toBe(FOOD);

    const filteredEmpty = await env.services.entries.getHistoryView({
      monthKey: 203003,
      kind: 'expense',
      categoryId: SALARY,
    });
    if (!filteredEmpty.ok) throw new Error('expected filtered empty history');
    expect(filteredEmpty.value.entries).toEqual([]);
    expect(filteredEmpty.value.summary).toEqual({ spent: 18_000, received: 50_000 });

    const incomeOnly = await env.services.entries.getHistoryView({
      monthKey: 203003,
      kind: 'income',
    });
    if (!incomeOnly.ok) throw new Error('expected income history');
    expect(incomeOnly.value.entries.map((view) => view.entry.id)).toEqual([salary.id]);

    const earliest = await env.services.entries.getHistoryView({ monthKey: 203001 });
    if (!earliest.ok) throw new Error('expected earliest history');
    expect(earliest.value).toMatchObject({
      earliestMonthKey: 203001,
      canGoPrevious: false,
      canGoNext: true,
    });
    expect(earliest.value.entries.map((view) => view.entry.id)).toEqual([backdated.id]);
    expect(earliest.value.categoryOptions.map((category) => category.id)).toEqual([FOOD]);

    const emptyMonth = await env.services.entries.getHistoryView({ monthKey: 203002 });
    if (!emptyMonth.ok) throw new Error('expected empty month');
    expect(emptyMonth.value.entries).toEqual([]);
    expect(emptyMonth.value.categoryOptions).toEqual([]);
    expect(emptyMonth.value.summary).toEqual({ spent: 0, received: 0 });
    expect(emptyMonth.value).toMatchObject({ canGoPrevious: true, canGoNext: true });

    const invalidMonth = await env.services.entries.getHistoryView({ monthKey: 203013 });
    expect(serviceValidation(invalidMonth)).toMatchObject({
      code: 'input_invalid',
      field: 'monthKey',
    });
    const invalidKind = await env.services.entries.getHistoryView({
      monthKey: 203003,
      kind: 'other' as unknown as EntryKind,
    });
    expect(serviceValidation(invalidKind)).toMatchObject({ code: 'kind_invalid', field: 'kind' });
    expect((await env.logger.readLogs()).incidents).toHaveLength(0);
  });

  it('falls back to the current month for History before onboarding completes', async () => {
    env.clock.setNow('2030-01-15T10:00:00.000Z');
    const result = await env.services.entries.getHistoryView({ monthKey: 203001 });
    if (!result.ok) throw new Error('expected history');
    expect(result.value.earliestMonthKey).toBe(203001);
    expect(result.value.entries).toEqual([]);
  });

  it('maps write and read failures to single correlated incidents and leaves prior data unchanged', async () => {
    env.clock.setNow('2030-01-01T10:00:00.000Z');
    const existing = await env.services.entries.createEntry({
      kind: 'expense',
      amountMinor: 10_000,
      categoryId: FOOD,
      note: 'existing',
      occurredOn: '2030-01-01',
    });
    if (!existing.ok) throw new Error('expected existing entry');
    env.clock.advance(60_000);

    env.raw.run(
      "CREATE TRIGGER abort_entry_insert BEFORE INSERT ON entries BEGIN SELECT RAISE(ABORT, 'disk I/O error'); END;",
    );
    const createFailure = serviceFailure(
      await env.services.entries.createEntry({
        kind: 'expense',
        amountMinor: 5_000,
        categoryId: FOOD,
        note: null,
        occurredOn: '2030-01-01',
      }),
    );
    expect(createFailure).toMatchObject({
      code: IncidentCode.DB_WRITE_FAILED,
      operation: 'entry.create',
    });
    expect(rawValues(env, 'SELECT COUNT(*) FROM entries')).toEqual([[1]]);

    env.raw.run('DROP TRIGGER abort_entry_insert');
    env.raw.run(
      "CREATE TRIGGER abort_entry_update BEFORE UPDATE ON entries BEGIN SELECT RAISE(ABORT, 'disk I/O error'); END;",
    );
    const updateFailure = serviceFailure(
      await env.services.entries.updateEntry({
        id: existing.value.id,
        kind: 'expense',
        amountMinor: 20_000,
        categoryId: FOOD,
        note: 'changed',
        occurredOn: '2030-01-01',
      }),
    );
    expect(updateFailure).toMatchObject({
      code: IncidentCode.DB_WRITE_FAILED,
      operation: 'entry.update',
    });
    const stored = rawValues(
      env,
      `SELECT amount_minor, note FROM entries WHERE id = '${existing.value.id}'`,
    );
    expect(stored).toEqual([[10_000, 'existing']]);

    env.raw.run('DROP TRIGGER abort_entry_update');
    env.raw.run(
      "CREATE TRIGGER abort_entry_delete BEFORE DELETE ON entries BEGIN SELECT RAISE(ABORT, 'disk I/O error'); END;",
    );
    const deleteFailure = serviceFailure(await env.services.entries.deleteEntry(existing.value.id));
    expect(deleteFailure).toMatchObject({
      code: IncidentCode.DB_WRITE_FAILED,
      operation: 'entry.delete',
    });
    expect(rawValues(env, 'SELECT COUNT(*) FROM entries')).toEqual([[1]]);

    let logs = await env.logger.readLogs();
    expect(logs.incidents).toHaveLength(3);
    expect(new Set(logs.incidents.map((incident) => incident.correlationId))).toEqual(
      new Set([
        deleteFailure.correlationId,
        updateFailure.correlationId,
        createFailure.correlationId,
      ]),
    );

    env.failNextQuery();
    const readFailure = serviceFailure(await env.services.entries.getTodayView());
    expect(readFailure).toMatchObject({
      code: IncidentCode.DB_QUERY_FAILED,
      operation: 'db.query',
    });
    logs = await env.logger.readLogs();
    expect(logs.incidents).toHaveLength(4);
    expect(
      logs.incidents.find((incident) => incident.correlationId === readFailure.correlationId),
    ).toMatchObject({
      correlationId: readFailure.correlationId,
      code: IncidentCode.DB_QUERY_FAILED,
    });
  });

  it('maps read failures at each query step to DB_QUERY_FAILED with single incidents', async () => {
    env.clock.setNow('2030-01-01T10:00:00.000Z');
    const created = await env.services.entries.createEntry({
      kind: 'expense',
      amountMinor: 1_000,
      categoryId: FOOD,
      note: null,
      occurredOn: '2030-01-01',
    });
    if (!created.ok) throw new Error('expected entry');
    const id = created.value.id;

    // getEntry: entries query, then category query.
    env.failNextQuery();
    expect(serviceFailure(await env.services.entries.getEntry(id))).toMatchObject({
      code: IncidentCode.DB_QUERY_FAILED,
      operation: 'db.query',
    });
    env.failQueryAfter(1);
    expect(serviceFailure(await env.services.entries.getEntry(id))).toMatchObject({
      code: IncidentCode.DB_QUERY_FAILED,
      operation: 'db.query',
    });

    // getTodayView: entries query, then categories query.
    env.failNextQuery();
    expect(serviceFailure(await env.services.entries.getTodayView())).toMatchObject({
      code: IncidentCode.DB_QUERY_FAILED,
      operation: 'db.query',
    });
    env.failQueryAfter(1);
    expect(serviceFailure(await env.services.entries.getTodayView())).toMatchObject({
      code: IncidentCode.DB_QUERY_FAILED,
      operation: 'db.query',
    });

    // getHistoryView: settings, month entries, categories, date range.
    env.failNextQuery();
    expect(
      serviceFailure(await env.services.entries.getHistoryView({ monthKey: 203001 })),
    ).toMatchObject({ code: IncidentCode.DB_QUERY_FAILED, operation: 'db.query' });
    env.failQueryAfter(1);
    expect(
      serviceFailure(await env.services.entries.getHistoryView({ monthKey: 203001 })),
    ).toMatchObject({ code: IncidentCode.DB_QUERY_FAILED, operation: 'db.query' });
    env.failQueryAfter(2);
    expect(
      serviceFailure(await env.services.entries.getHistoryView({ monthKey: 203001 })),
    ).toMatchObject({ code: IncidentCode.DB_QUERY_FAILED, operation: 'db.query' });
    env.failQueryAfter(3);
    expect(
      serviceFailure(await env.services.entries.getHistoryView({ monthKey: 203001 })),
    ).toMatchObject({ code: IncidentCode.DB_QUERY_FAILED, operation: 'db.query' });

    const logs = await env.logger.readLogs();
    expect(logs.incidents).toHaveLength(8);
    expect(logs.incidents.every((incident) => incident.code === IncidentCode.DB_QUERY_FAILED)).toBe(
      true,
    );
  });

  it('maps a corrupt missing-category reference to DB_QUERY_FAILED with one incident', async () => {
    env.clock.setNow('2030-01-01T10:00:00.000Z');
    const created = await env.services.entries.createEntry({
      kind: 'expense',
      amountMinor: 1_000,
      categoryId: FOOD,
      note: null,
      occurredOn: '2030-01-01',
    });
    if (!created.ok) throw new Error('expected entry');
    await env.connection.exec('PRAGMA foreign_keys = OFF');
    env.raw.run(`DELETE FROM categories WHERE id = '${FOOD}'`);

    const viewFailure = serviceFailure(await env.services.entries.getEntry(created.value.id));
    expect(viewFailure).toMatchObject({
      code: IncidentCode.DB_QUERY_FAILED,
      operation: 'db.query',
    });
    const todayFailure = serviceFailure(await env.services.entries.getTodayView());
    expect(todayFailure.code).toBe(IncidentCode.DB_QUERY_FAILED);
    const historyFailure = serviceFailure(
      await env.services.entries.getHistoryView({ monthKey: 203001 }),
    );
    expect(historyFailure.code).toBe(IncidentCode.DB_QUERY_FAILED);
    const logs = await env.logger.readLogs();
    expect(logs.incidents).toHaveLength(3);
  });
});
