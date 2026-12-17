import {
  getBudgetForMonth,
  getBudgetHistoryRows,
  getBudgetVersionAt,
  getCurrentBudgets,
  listBudgetHistoryScopes,
  listBudgetVersionsForExport,
  listBudgetVersionsForTarget,
  removeBudget,
  setBudget,
} from '@/db/repositories/budgets-repo';
import { archiveCategory, createCategory } from '@/db/repositories/categories-repo';
import { createEntry } from '@/db/repositories/entries-repo';
import { IncidentCode, isValidationError, type ValidationError } from '@/domain/errors';
import { isDbFailure, type DbFailure } from '@/db/errors';
import {
  OVERALL_TARGET,
  categoryTarget,
  type BudgetHistoryScope,
  type BudgetTarget,
} from '@/domain/budgets';
import { MAX_AMOUNT_MINOR } from '@/domain/money';
import {
  createTestDatabase,
  expectErr,
  expectOk,
  type TestSqlJsDatabase,
} from './helpers/sqljs-harness';
import {
  CURRENT_MONTH,
  ENTRY_CLOCK,
  FIXED_NOW,
  LATER_NOW,
  PRESET_FOOD,
  PRESET_HEALTH,
  PRESET_SALARY,
  PRESET_SHOPPING,
  PRESET_TRANSPORT,
  TODAY,
  ld,
  mk,
  uuid,
} from './helpers/fixtures';

let testDb: TestSqlJsDatabase;
let idCounter = 1000;

beforeEach(async () => {
  idCounter = 1000;
  testDb = await createTestDatabase();
});

afterEach(() => {
  testDb.close();
});

function nextUuid(): string {
  idCounter += 1;
  return uuid(idCounter);
}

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

async function createExpenseCategory(name: string, createdOn: string = TODAY): Promise<string> {
  const id = nextUuid();
  await expectOk(
    createCategory(testDb.db, {
      id,
      kind: 'expense',
      name,
      iconKey: 'coffee',
      colorKey: 'brown',
      createdOn,
      nowUtc: FIXED_NOW,
    }),
  );
  return id;
}

async function addExpense(
  categoryId: string,
  amountMinor: number,
  occurredOn: string,
): Promise<void> {
  await expectOk(
    createEntry(testDb.db, {
      id: nextUuid(),
      kind: 'expense',
      amountMinor,
      categoryId,
      note: null,
      occurredOn,
      today: ld('2030-12-31'),
      nowUtc: ENTRY_CLOCK,
    }),
  );
}

function setAmount(
  target: BudgetTarget,
  amountMinor: number,
  month: ReturnType<typeof mk>,
  nowUtc = FIXED_NOW,
): ReturnType<typeof setBudget> {
  return setBudget(testDb.db, {
    target,
    amountMinor,
    currentMonth: month,
    nowUtc,
    newVersionId: nextUuid(),
  });
}

function removeAt(
  target: BudgetTarget,
  month: ReturnType<typeof mk>,
  nowUtc = LATER_NOW,
): ReturnType<typeof removeBudget> {
  return removeBudget(testDb.db, {
    target,
    currentMonth: month,
    nowUtc,
    newVersionId: nextUuid(),
  });
}

describe('budgets-repo lookup and listing', () => {
  it('resolves effective budget versions using the worked example', async () => {
    const categoryId = await createExpenseCategory('Food');
    const target = categoryTarget(categoryId);
    await expectOk(setAmount(target, 800000, mk(202601)));
    await expectOk(setAmount(target, 1000000, mk(202603)));
    await expectOk(removeAt(target, mk(202605)));

    expect(
      await expectOk(getBudgetForMonth(testDb.db, { target, monthKey: mk(202512) })),
    ).toBeNull();
    expect(await expectOk(getBudgetForMonth(testDb.db, { target, monthKey: mk(202601) }))).toBe(
      800000,
    );
    expect(await expectOk(getBudgetForMonth(testDb.db, { target, monthKey: mk(202602) }))).toBe(
      800000,
    );
    expect(await expectOk(getBudgetForMonth(testDb.db, { target, monthKey: mk(202603) }))).toBe(
      1000000,
    );
    expect(await expectOk(getBudgetForMonth(testDb.db, { target, monthKey: mk(202604) }))).toBe(
      1000000,
    );
    expect(
      await expectOk(getBudgetForMonth(testDb.db, { target, monthKey: mk(202605) })),
    ).toBeNull();
    expect(
      await expectOk(getBudgetForMonth(testDb.db, { target, monthKey: mk(202606) })),
    ).toBeNull();

    const versions = await expectOk(listBudgetVersionsForTarget(testDb.db, categoryId));
    expect(versions.map((version) => version.effectiveFromMonth)).toEqual([202601, 202603, 202605]);
    expect(versions.map((version) => version.amountMinor)).toEqual([800000, 1000000, null]);

    const atCurrent = await expectOk(
      getBudgetVersionAt(testDb.db, { targetKey: categoryId, monthKey: mk(202603) }),
    );
    expect(atCurrent?.amountMinor).toBe(1000000);
    expect(
      await expectOk(
        getBudgetVersionAt(testDb.db, { targetKey: categoryId, monthKey: mk(202604) }),
      ),
    ).toBeNull();
    expect(
      requireValidationError(
        await expectErr(
          getBudgetForMonth(testDb.db, {
            target,
            monthKey: 0 as unknown as ReturnType<typeof mk>,
          }),
        ),
      ).code,
    ).toBe('input_invalid');
    expect(
      requireValidationError(
        await expectErr(
          getBudgetVersionAt(testDb.db, {
            targetKey: categoryId,
            monthKey: 202613 as unknown as ReturnType<typeof mk>,
          }),
        ),
      ).code,
    ).toBe('input_invalid');
  });

  it('orders export versions deterministically with overall first', async () => {
    const customId = await createExpenseCategory('Custom Export');
    const overall2 = await expectOk(setAmount(OVERALL_TARGET, 200, mk(202601)));
    const overall1 = await expectOk(setAmount(OVERALL_TARGET, 100, mk(202602)));
    const presetBudget = await expectOk(setAmount(categoryTarget(PRESET_FOOD), 300, mk(202601)));
    const customBudget = await expectOk(setAmount(categoryTarget(customId), 400, mk(202601)));

    const exported = await expectOk(listBudgetVersionsForExport(testDb.db));
    expect(exported.map((version) => version.id)).toEqual([
      overall2.id,
      overall1.id,
      customBudget.id,
      presetBudget.id,
    ]);
  });

  it('maps malformed stored budget rows and schema failures', async () => {
    await testDb.connection.exec('PRAGMA ignore_check_constraints = ON');
    await testDb.connection.run(
      `INSERT INTO budget_versions (id, target_key, scope, category_id, effective_from_month, amount_minor, created_at, updated_at)
       VALUES (?, 'overall', 'overall', NULL, 202613, 100, ?, ?)`,
      [nextUuid(), FIXED_NOW, FIXED_NOW],
    );
    await testDb.connection.exec('PRAGMA ignore_check_constraints = OFF');
    const malformed = requireDbFailure(
      await expectErr(listBudgetVersionsForTarget(testDb.db, 'overall')),
    );
    expect(malformed.code).toBe(IncidentCode.DB_QUERY_FAILED);

    await testDb.connection.exec('DROP TABLE budget_versions');
    const dropped = requireDbFailure(
      await expectErr(
        getBudgetForMonth(testDb.db, { target: OVERALL_TARGET, monthKey: CURRENT_MONTH }),
      ),
    );
    expect(dropped.code).toBe(IncidentCode.DB_QUERY_FAILED);
    expect(dropped.context.sqliteMessage).toContain('no such table');
  });
});

describe('budgets-repo set and remove semantics', () => {
  it('validates set inputs and rejects invalid targets', async () => {
    const base = {
      target: OVERALL_TARGET,
      amountMinor: 1000,
      currentMonth: CURRENT_MONTH,
      nowUtc: FIXED_NOW,
      newVersionId: nextUuid(),
    };
    const invalidCases: Record<string, unknown>[] = [
      { ...base, currentMonth: 202613 },
      { ...base, amountMinor: 0 },
      { ...base, amountMinor: -1 },
      { ...base, amountMinor: MAX_AMOUNT_MINOR + 1 },
      { ...base, amountMinor: 1.5 },
      { ...base, nowUtc: 'bad' },
      { ...base, newVersionId: 'bad' },
      { ...base, target: categoryTarget('missing') },
      { ...base, target: categoryTarget(PRESET_SALARY) },
    ];
    for (const bad of invalidCases) {
      const result = setBudget(testDb.db, bad as unknown as Parameters<typeof setBudget>[1]);
      expect(requireValidationError(await expectErr(result)).kind).toBe('validation');
    }

    const archivedId = await createExpenseCategory('Archived Target');
    await expectOk(
      archiveCategory(testDb.db, {
        categoryId: archivedId,
        currentMonth: CURRENT_MONTH,
        nowUtc: FIXED_NOW,
        newBudgetVersionId: nextUuid(),
      }),
    );
    const archived = requireValidationError(
      await expectErr(
        setBudget(testDb.db, {
          ...base,
          target: categoryTarget(archivedId),
          newVersionId: nextUuid(),
        }),
      ),
    );
    expect(archived.code).toBe('category_archived');

    const income = requireValidationError(
      await expectErr(
        setBudget(testDb.db, {
          ...base,
          target: categoryTarget(PRESET_SALARY),
          newVersionId: nextUuid(),
        }),
      ),
    );
    expect(income.code).toBe('kind_mismatch');
    expect(await expectOk(listBudgetVersionsForExport(testDb.db))).toEqual([]);
  });

  it('sets and upserts at the current month, deletes future versions, and never changes past rows', async () => {
    const first = await expectOk(setAmount(OVERALL_TARGET, 1000, mk(202601)));
    expect(first).toMatchObject({
      targetKey: 'overall',
      scope: 'overall',
      categoryId: null,
      effectiveFromMonth: 202601,
      amountMinor: 1000,
      createdAt: FIXED_NOW,
      updatedAt: FIXED_NOW,
    });
    const third = await expectOk(setAmount(OVERALL_TARGET, 3000, mk(202603), LATER_NOW));
    const second = await expectOk(setAmount(OVERALL_TARGET, 2000, mk(202602), LATER_NOW));
    expect(second.createdAt).toBe(LATER_NOW);

    const afterMid = await expectOk(listBudgetVersionsForTarget(testDb.db, 'overall'));
    expect(afterMid.map((version) => [version.effectiveFromMonth, version.amountMinor])).toEqual([
      [202601, 1000],
      [202602, 2000],
    ]);
    expect(afterMid.find((version) => version.id === third.id)).toBeUndefined();
    expect(afterMid.find((version) => version.id === first.id)).toEqual(first);

    const upsert = await expectOk(setAmount(OVERALL_TARGET, 2500, mk(202602), LATER_NOW));
    expect(upsert).toMatchObject({
      id: second.id,
      effectiveFromMonth: 202602,
      amountMinor: 2500,
      createdAt: second.createdAt,
      updatedAt: LATER_NOW,
    });
    expect(
      await expectOk(
        getBudgetForMonth(testDb.db, { target: OVERALL_TARGET, monthKey: mk(202601) }),
      ),
    ).toBe(1000);
    expect(
      await expectOk(
        getBudgetForMonth(testDb.db, { target: OVERALL_TARGET, monthKey: mk(202602) }),
      ),
    ).toBe(2500);
    expect(
      await expectOk(
        getBudgetForMonth(testDb.db, { target: OVERALL_TARGET, monthKey: mk(202603) }),
      ),
    ).toBe(2500);

    const categoryId = await createExpenseCategory('Category Budget');
    const categoryBudget = await expectOk(
      setAmount(categoryTarget(categoryId), 5000, CURRENT_MONTH),
    );
    expect(categoryBudget).toMatchObject({
      targetKey: categoryId,
      scope: 'category',
      categoryId,
    });
  });

  it('maps SQL failure when reusing a budget version id on a new month', async () => {
    const reusedId = nextUuid();
    await expectOk(setAmount(OVERALL_TARGET, 1000, mk(202601)));
    await expectOk(
      setBudget(testDb.db, {
        target: OVERALL_TARGET,
        amountMinor: 2000,
        currentMonth: mk(202602),
        nowUtc: LATER_NOW,
        newVersionId: reusedId,
      }),
    );
    const failure = requireDbFailure(
      await expectErr(
        setBudget(testDb.db, {
          target: OVERALL_TARGET,
          amountMinor: 3000,
          currentMonth: mk(202603),
          nowUtc: LATER_NOW,
          newVersionId: reusedId,
        }),
      ),
    );
    expect(failure.code).toBe(IncidentCode.DB_WRITE_FAILED);
    expect(failure.context.reason).toBe('constraint');
  });

  it('removes budgets with null versions, future deletion, and idempotent no-ops', async () => {
    // Fresh target: no-op.
    expect(await expectOk(removeAt(OVERALL_TARGET, CURRENT_MONTH))).toEqual({
      changed: false,
      version: null,
    });

    // No row at current and an earlier non-null effective budget: insert null at current.
    await expectOk(setAmount(OVERALL_TARGET, 1000, mk(202601)));
    const inserted = await expectOk(removeAt(OVERALL_TARGET, mk(202605)));
    expect(inserted.changed).toBe(true);
    expect(inserted.version).toMatchObject({
      targetKey: 'overall',
      effectiveFromMonth: 202605,
      amountMinor: null,
      createdAt: LATER_NOW,
      updatedAt: LATER_NOW,
    });
    expect(
      await expectOk(
        getBudgetForMonth(testDb.db, { target: OVERALL_TARGET, monthKey: mk(202601) }),
      ),
    ).toBe(1000);
    expect(
      await expectOk(
        getBudgetForMonth(testDb.db, { target: OVERALL_TARGET, monthKey: mk(202605) }),
      ),
    ).toBeNull();
    expect(
      await expectOk(
        getBudgetForMonth(testDb.db, { target: OVERALL_TARGET, monthKey: mk(202606) }),
      ),
    ).toBeNull();

    // Setting at an earlier month deletes the future null version and inserts current.
    const current = await expectOk(setAmount(OVERALL_TARGET, 2000, mk(202602), LATER_NOW));
    const removed = await expectOk(
      removeAt(OVERALL_TARGET, mk(202602), '2030-01-02T00:00:00.000Z'),
    );
    expect(removed.changed).toBe(true);
    expect(removed.version).toMatchObject({
      id: current.id,
      effectiveFromMonth: 202602,
      amountMinor: null,
      createdAt: current.createdAt,
      updatedAt: '2030-01-02T00:00:00.000Z',
    });
    expect(
      (await expectOk(listBudgetVersionsForTarget(testDb.db, 'overall'))).map((version) => [
        version.effectiveFromMonth,
        version.amountMinor,
      ]),
    ).toEqual([
      [202601, 1000],
      [202602, null],
    ]);

    // Already null at current and no future: idempotent no-op without writing.
    const noop = await expectOk(removeAt(OVERALL_TARGET, mk(202602), '2030-01-03T00:00:00.000Z'));
    expect(noop).toEqual({ changed: false, version: null });
    expect(
      (
        await expectOk(
          getBudgetVersionAt(testDb.db, { targetKey: 'overall', monthKey: mk(202602) }),
        )
      )?.updatedAt,
    ).toBe('2030-01-02T00:00:00.000Z');

    // Current is null but a future version exists: delete future and touch updated_at.
    await expectOk(setAmount(OVERALL_TARGET, 4000, mk(202604)));
    const cleaned = await expectOk(
      removeAt(OVERALL_TARGET, mk(202602), '2030-01-04T00:00:00.000Z'),
    );
    expect(cleaned.changed).toBe(true);
    expect(cleaned.version).toMatchObject({
      id: current.id,
      effectiveFromMonth: 202602,
      amountMinor: null,
      updatedAt: '2030-01-04T00:00:00.000Z',
    });
    expect(
      await expectOk(getBudgetVersionAt(testDb.db, { targetKey: 'overall', monthKey: mk(202604) })),
    ).toBeNull();

    // Only a future version and no current budget: delete future, no null row.
    const categoryId = await createExpenseCategory('Future Only Removal');
    await expectOk(setAmount(categoryTarget(categoryId), 7000, mk(202606)));
    const futureRemoved = await expectOk(removeAt(categoryTarget(categoryId), mk(202603)));
    expect(futureRemoved).toEqual({ changed: true, version: null });
    expect(await expectOk(listBudgetVersionsForTarget(testDb.db, categoryId))).toEqual([]);

    // No current and no future: no-op.
    expect(await expectOk(removeAt(categoryTarget(categoryId), mk(202603)))).toEqual({
      changed: false,
      version: null,
    });
  });

  it('validates remove inputs and rejects archived or income category targets', async () => {
    const base = {
      target: OVERALL_TARGET,
      currentMonth: CURRENT_MONTH,
      nowUtc: LATER_NOW,
      newVersionId: nextUuid(),
    };
    const invalidCases: Record<string, unknown>[] = [
      { ...base, currentMonth: 202600 },
      { ...base, nowUtc: 'bad' },
      { ...base, newVersionId: 'bad' },
      { ...base, target: categoryTarget('missing') },
      { ...base, target: categoryTarget(PRESET_SALARY) },
    ];
    for (const bad of invalidCases) {
      const result = removeBudget(testDb.db, bad as unknown as Parameters<typeof removeBudget>[1]);
      expect(requireValidationError(await expectErr(result)).kind).toBe('validation');
    }
    const archivedId = await createExpenseCategory('Archived Remove');
    await expectOk(
      archiveCategory(testDb.db, {
        categoryId: archivedId,
        currentMonth: CURRENT_MONTH,
        nowUtc: FIXED_NOW,
        newBudgetVersionId: nextUuid(),
      }),
    );
    const archived = requireValidationError(
      await expectErr(
        removeBudget(testDb.db, {
          ...base,
          target: categoryTarget(archivedId),
          newVersionId: nextUuid(),
        }),
      ),
    );
    expect(archived.code).toBe('category_archived');
  });
});

describe('budgets-repo current month and history views', () => {
  it('builds current budgets with active rows and category-sum warning', async () => {
    expect(await expectOk(getCurrentBudgets(testDb.db, { currentMonth: CURRENT_MONTH }))).toEqual({
      monthKey: CURRENT_MONTH,
      overall: null,
      categoryBudgets: [],
      categorySum: 0,
      categorySumOverBy: null,
    });

    await expectOk(setAmount(OVERALL_TARGET, 10000, CURRENT_MONTH));
    await expectOk(setAmount(categoryTarget(PRESET_FOOD), 6000, CURRENT_MONTH));
    await expectOk(setAmount(categoryTarget(PRESET_TRANSPORT), 5000, CURRENT_MONTH));
    await expectOk(setAmount(categoryTarget(PRESET_TRANSPORT), 8000, mk(203003)));

    let current = await expectOk(getCurrentBudgets(testDb.db, { currentMonth: CURRENT_MONTH }));
    expect(current.overall).toBe(10000);
    expect(current.categoryBudgets.map((row) => [row.category.id, row.amountMinor])).toEqual([
      [PRESET_FOOD, 6000],
      [PRESET_TRANSPORT, 5000],
    ]);
    expect(current.categorySum).toBe(11000);
    expect(current.categorySumOverBy).toBe(1000);

    await expectOk(setAmount(OVERALL_TARGET, 15000, CURRENT_MONTH, LATER_NOW));
    current = await expectOk(getCurrentBudgets(testDb.db, { currentMonth: CURRENT_MONTH }));
    expect(current.categorySumOverBy).toBeNull();

    await expectOk(removeAt(categoryTarget(PRESET_FOOD), CURRENT_MONTH));
    current = await expectOk(getCurrentBudgets(testDb.db, { currentMonth: CURRENT_MONTH }));
    expect(current.categoryBudgets.map((row) => row.category.id)).toEqual([PRESET_TRANSPORT]);
    expect(current.categorySum).toBe(5000);

    // Archived categories have been nulled and are not shown.
    await expectOk(setAmount(categoryTarget(PRESET_SHOPPING), 2000, CURRENT_MONTH));
    await expectOk(
      archiveCategory(testDb.db, {
        categoryId: PRESET_SHOPPING,
        currentMonth: CURRENT_MONTH,
        nowUtc: LATER_NOW,
        newBudgetVersionId: nextUuid(),
      }),
    );
    current = await expectOk(getCurrentBudgets(testDb.db, { currentMonth: CURRENT_MONTH }));
    expect(current.categoryBudgets.map((row) => row.category.id)).not.toContain(PRESET_SHOPPING);
    expect(current.categorySum).toBe(5000);

    expect(
      requireValidationError(
        await expectErr(
          getCurrentBudgets(testDb.db, {
            currentMonth: 202613 as unknown as ReturnType<typeof mk>,
          }),
        ),
      ).code,
    ).toBe('input_invalid');
  });

  it('lists budget history scopes for overall plus used expense categories', async () => {
    const fresh = await expectOk(listBudgetHistoryScopes(testDb.db));
    expect(fresh.map((scope: BudgetHistoryScope) => scope.targetKey)).toEqual(['overall']);
    expect(fresh[0]).toMatchObject({ target: OVERALL_TARGET, category: null });

    await addExpense(PRESET_FOOD, 1000, TODAY);
    await expectOk(setAmount(categoryTarget(PRESET_TRANSPORT), 2000, CURRENT_MONTH));
    // Income entries and income categories do not create budget scopes.
    await expectOk(
      createEntry(testDb.db, {
        id: nextUuid(),
        kind: 'income',
        amountMinor: 5000,
        categoryId: PRESET_SALARY,
        note: null,
        occurredOn: TODAY,
        today: TODAY,
        nowUtc: ENTRY_CLOCK,
      }),
    );
    // Archived expense categories with an entry or budget version remain included.
    await addExpense(PRESET_SHOPPING, 300, TODAY);
    await expectOk(
      archiveCategory(testDb.db, {
        categoryId: PRESET_SHOPPING,
        currentMonth: CURRENT_MONTH,
        nowUtc: LATER_NOW,
        newBudgetVersionId: nextUuid(),
      }),
    );
    await addExpense(PRESET_HEALTH, 200, TODAY);
    await expectOk(
      archiveCategory(testDb.db, {
        categoryId: PRESET_HEALTH,
        currentMonth: CURRENT_MONTH,
        nowUtc: LATER_NOW,
        newBudgetVersionId: nextUuid(),
      }),
    );
    // Unused active custom category is excluded.
    await createExpenseCategory('Unused Scope');

    const scopes = await expectOk(listBudgetHistoryScopes(testDb.db));
    expect(scopes.map((scope) => scope.targetKey)).toEqual([
      'overall',
      PRESET_FOOD,
      PRESET_TRANSPORT,
      PRESET_HEALTH,
      PRESET_SHOPPING,
    ]);
    expect(scopes[3]?.category?.id).toBe(PRESET_HEALTH);
    expect(scopes[4]?.category?.id).toBe(PRESET_SHOPPING);
  });

  it('builds budget history rows for overall and category scopes', async () => {
    const trackingStart = ld('2030-01-01');
    const todayDate = ld('2030-04-15');
    // Overall: complete months Jan, Feb, Mar 2030; April excluded.
    await addExpense(PRESET_FOOD, 800000, '2030-01-15');
    await addExpense(PRESET_TRANSPORT, 200000, '2030-01-20');
    await addExpense(PRESET_FOOD, 950000, '2030-02-10');
    await addExpense(PRESET_FOOD, 1200000, '2030-03-05');
    await addExpense(PRESET_FOOD, 999999, '2030-04-01');
    await addExpense(PRESET_FOOD, 500000, '2029-12-10');
    await expectOk(
      createEntry(testDb.db, {
        id: nextUuid(),
        kind: 'income',
        amountMinor: 9000000,
        categoryId: PRESET_SALARY,
        note: null,
        occurredOn: '2030-01-01',
        today: ld('2030-12-31'),
        nowUtc: ENTRY_CLOCK,
      }),
    );
    await expectOk(setAmount(OVERALL_TARGET, 900000, mk(203001)));
    await expectOk(setAmount(OVERALL_TARGET, 1100000, mk(203003)));

    const overall = await expectOk(
      getBudgetHistoryRows(testDb.db, {
        target: OVERALL_TARGET,
        trackingStartedOn: trackingStart,
        todayDate,
      }),
    );
    expect(overall.historyStartOn).toBe('2030-01-01');
    expect(
      overall.months.map((row) => ({
        month: row.monthKey,
        label: row.labelShort,
        actual: row.actual,
        budget: row.budget,
        status: row.status,
        difference: row.differenceMinor,
      })),
    ).toEqual([
      {
        month: 203003,
        label: 'Mar 2030',
        actual: 1200000,
        budget: 1100000,
        status: 'over',
        difference: 100000,
      },
      {
        month: 203002,
        label: 'Feb 2030',
        actual: 950000,
        budget: 900000,
        status: 'over',
        difference: 50000,
      },
      {
        month: 203001,
        label: 'Jan 2030',
        actual: 1000000,
        budget: 900000,
        status: 'over',
        difference: 100000,
      },
    ]);

    // Category scope starts at max(tracking start, category createdOn), so a
    // mid-month creation excludes the partial month itself.
    const categoryId = await createExpenseCategory('Month Start Cafe', '2030-01-10');
    await addExpense(categoryId, 999, '2030-01-20');
    await addExpense(categoryId, 400, '2030-02-15');
    await addExpense(categoryId, 700, '2030-03-10');
    await expectOk(setAmount(categoryTarget(categoryId), 800, mk(203001)));
    const categoryHistory = await expectOk(
      getBudgetHistoryRows(testDb.db, {
        target: categoryTarget(categoryId),
        trackingStartedOn: trackingStart,
        todayDate,
      }),
    );
    expect(categoryHistory.historyStartOn).toBe('2030-01-10');
    expect(categoryHistory.months.map((row) => [row.monthKey, row.actual, row.budget])).toEqual([
      [203003, 700, 800],
      [203002, 400, 800],
    ]);

    // No complete months yet.
    const empty = await expectOk(
      getBudgetHistoryRows(testDb.db, {
        target: OVERALL_TARGET,
        trackingStartedOn: ld('2030-04-01'),
        todayDate,
      }),
    );
    expect(empty.months).toEqual([]);
    expect(empty.historyStartOn).toBe('2030-04-01');
  });

  it('limits budget history to six complete months and validates inputs/targets', async () => {
    await expectOk(setAmount(OVERALL_TARGET, 100, mk(202401)));
    const history = await expectOk(
      getBudgetHistoryRows(testDb.db, {
        target: OVERALL_TARGET,
        trackingStartedOn: ld('2024-01-01'),
        todayDate: ld('2030-01-15'),
      }),
    );
    expect(history.months).toHaveLength(6);
    expect(history.months.map((row) => row.monthKey)).toEqual([
      202912, 202911, 202910, 202909, 202908, 202907,
    ]);

    const invalidDate = requireValidationError(
      await expectErr(
        getBudgetHistoryRows(testDb.db, {
          target: OVERALL_TARGET,
          trackingStartedOn: 'bad' as unknown as typeof TODAY,
          todayDate: ld('2030-01-15'),
        }),
      ),
    );
    expect(invalidDate.field).toBe('trackingStartedOn');
    const invalidToday = requireValidationError(
      await expectErr(
        getBudgetHistoryRows(testDb.db, {
          target: OVERALL_TARGET,
          trackingStartedOn: ld('2030-01-01'),
          todayDate: 'bad' as unknown as typeof TODAY,
        }),
      ),
    );
    expect(invalidToday.field).toBe('todayDate');
    const missing = requireValidationError(
      await expectErr(
        getBudgetHistoryRows(testDb.db, {
          target: categoryTarget('missing'),
          trackingStartedOn: ld('2030-01-01'),
          todayDate: ld('2030-04-15'),
        }),
      ),
    );
    expect(missing.code).toBe('category_not_found');
    const income = requireValidationError(
      await expectErr(
        getBudgetHistoryRows(testDb.db, {
          target: categoryTarget(PRESET_SALARY),
          trackingStartedOn: ld('2030-01-01'),
          todayDate: ld('2030-04-15'),
        }),
      ),
    );
    expect(income.code).toBe('kind_mismatch');
  });
});
