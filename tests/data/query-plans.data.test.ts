import {
  listBudgetHistoryScopes,
  getCurrentBudgets,
  getBudgetForMonth,
  getBudgetHistoryRows,
  setBudget,
} from '@/db/repositories/budgets-repo';
import { recentCategories } from '@/db/repositories/categories-repo';
import {
  createEntry,
  getDayTotals,
  getMonthSummary,
  listEntriesForDate,
  listEntriesForMonth,
} from '@/db/repositories/entries-repo';
import { OVERALL_TARGET, categoryTarget } from '@/domain/budgets';
import { createTestDatabase, expectOk, type TestSqlJsDatabase } from './helpers/sqljs-harness';
import {
  CURRENT_MONTH,
  ENTRY_CLOCK,
  FIXED_NOW,
  PRESET_FOOD,
  TODAY,
  YESTERDAY,
} from './helpers/fixtures';

let testDb: TestSqlJsDatabase;

beforeEach(async () => {
  testDb = await createTestDatabase();
  await expectOk(
    createEntry(testDb.db, {
      id: '000000c8-0000-4000-8000-000000000000',
      kind: 'expense',
      amountMinor: 1000,
      categoryId: PRESET_FOOD,
      note: null,
      occurredOn: TODAY,
      today: TODAY,
      nowUtc: ENTRY_CLOCK,
    }),
  );
  await expectOk(
    createEntry(testDb.db, {
      id: '000000c9-0000-4000-8000-000000000000',
      kind: 'income',
      amountMinor: 5000,
      categoryId: 'preset_income_salary',
      note: null,
      occurredOn: YESTERDAY,
      today: TODAY,
      nowUtc: ENTRY_CLOCK,
    }),
  );
  await expectOk(
    setBudget(testDb.db, {
      target: OVERALL_TARGET,
      amountMinor: 1000,
      currentMonth: CURRENT_MONTH,
      nowUtc: FIXED_NOW,
      newVersionId: '000000ca-0000-4000-8000-000000000000',
    }),
  );
  await expectOk(
    setBudget(testDb.db, {
      target: categoryTarget(PRESET_FOOD),
      amountMinor: 500,
      currentMonth: CURRENT_MONTH,
      nowUtc: FIXED_NOW,
      newVersionId: '000000cb-0000-4000-8000-000000000000',
    }),
  );
});

afterEach(() => {
  testDb.close();
});

async function planDetails(sql: string): Promise<string[]> {
  const rows = await testDb.connection.query(`EXPLAIN QUERY PLAN ${sql}`);
  return rows.map((row) => String(row.detail));
}

async function expectIndexedQueries(label: string, operation: () => Promise<void>): Promise<void> {
  testDb.log.clear();
  await operation();
  const selects = testDb.log.queries.filter((query) =>
    query.trim().toLowerCase().startsWith('select'),
  );
  expect(selects.length).toBeGreaterThan(0);
  const details = (await Promise.all(selects.map(planDetails))).flat();
  for (const detail of details) {
    // A plain table scan has "SCAN <table>" without a USING INDEX clause.
    if (/^SCAN (entries|categories|budget_versions)\b/.test(detail) && !detail.includes('USING')) {
      throw new Error(`${label}: plain table scan in query plan: ${detail}`);
    }
  }
}

describe('indexed query plans for hot paths', () => {
  it('uses indexes for Today, History summaries, filters, and budgets', async () => {
    await expectIndexedQueries('today list', async () => {
      await expectOk(listEntriesForDate(testDb.db, { occurredOn: TODAY }));
    });
    await expectIndexedQueries('today totals', async () => {
      await expectOk(getDayTotals(testDb.db, { occurredOn: TODAY }));
    });
    await expectIndexedQueries('history month summary', async () => {
      await expectOk(getMonthSummary(testDb.db, { monthKey: CURRENT_MONTH }));
    });
    await expectIndexedQueries('history list all', async () => {
      await expectOk(listEntriesForMonth(testDb.db, { monthKey: CURRENT_MONTH }));
    });
    await expectIndexedQueries('history list kind', async () => {
      await expectOk(listEntriesForMonth(testDb.db, { monthKey: CURRENT_MONTH, kind: 'expense' }));
    });
    await expectIndexedQueries('history list category', async () => {
      await expectOk(
        listEntriesForMonth(testDb.db, { monthKey: CURRENT_MONTH, categoryId: PRESET_FOOD }),
      );
    });
    await expectIndexedQueries('current budgets', async () => {
      await expectOk(getCurrentBudgets(testDb.db, { currentMonth: CURRENT_MONTH }));
    });
    await expectIndexedQueries('budget lookup', async () => {
      await expectOk(
        getBudgetForMonth(testDb.db, { target: OVERALL_TARGET, monthKey: CURRENT_MONTH }),
      );
    });
    await expectIndexedQueries('budget history scopes', async () => {
      await expectOk(listBudgetHistoryScopes(testDb.db));
    });
    await expectIndexedQueries('budget history rows', async () => {
      await expectOk(
        getBudgetHistoryRows(testDb.db, {
          target: OVERALL_TARGET,
          trackingStartedOn: TODAY,
          todayDate: TODAY,
        }),
      );
    });
    await expectIndexedQueries('recent categories', async () => {
      await expectOk(recentCategories(testDb.db, 'expense'));
    });
  });
});
