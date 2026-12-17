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
  expectOk(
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
  expectOk(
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
  expectOk(
    setBudget(testDb.db, {
      target: OVERALL_TARGET,
      amountMinor: 1000,
      currentMonth: CURRENT_MONTH,
      nowUtc: FIXED_NOW,
      newVersionId: '000000ca-0000-4000-8000-000000000000',
    }),
  );
  expectOk(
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

function planDetails(sql: string): string[] {
  const rows = testDb.connection.query(`EXPLAIN QUERY PLAN ${sql}`);
  return rows.map((row) => String(row.detail));
}

function expectIndexedQueries(label: string, operation: () => void): void {
  testDb.log.clear();
  operation();
  const selects = testDb.log.queries.filter((query) =>
    query.trim().toLowerCase().startsWith('select'),
  );
  expect(selects.length).toBeGreaterThan(0);
  const details = selects.flatMap(planDetails);
  for (const detail of details) {
    // A plain table scan has "SCAN <table>" without a USING INDEX clause.
    if (/^SCAN (entries|categories|budget_versions)\b/.test(detail) && !detail.includes('USING')) {
      throw new Error(`${label}: plain table scan in query plan: ${detail}`);
    }
  }
}

describe('indexed query plans for hot paths', () => {
  it('uses indexes for Today, History summaries, filters, and budgets', () => {
    expectIndexedQueries('today list', () => {
      expectOk(listEntriesForDate(testDb.db, { occurredOn: TODAY }));
    });
    expectIndexedQueries('today totals', () => {
      expectOk(getDayTotals(testDb.db, { occurredOn: TODAY }));
    });
    expectIndexedQueries('history month summary', () => {
      expectOk(getMonthSummary(testDb.db, { monthKey: CURRENT_MONTH }));
    });
    expectIndexedQueries('history list all', () => {
      expectOk(listEntriesForMonth(testDb.db, { monthKey: CURRENT_MONTH }));
    });
    expectIndexedQueries('history list kind', () => {
      expectOk(listEntriesForMonth(testDb.db, { monthKey: CURRENT_MONTH, kind: 'expense' }));
    });
    expectIndexedQueries('history list category', () => {
      expectOk(
        listEntriesForMonth(testDb.db, { monthKey: CURRENT_MONTH, categoryId: PRESET_FOOD }),
      );
    });
    expectIndexedQueries('current budgets', () => {
      expectOk(getCurrentBudgets(testDb.db, { currentMonth: CURRENT_MONTH }));
    });
    expectIndexedQueries('budget lookup', () => {
      expectOk(getBudgetForMonth(testDb.db, { target: OVERALL_TARGET, monthKey: CURRENT_MONTH }));
    });
    expectIndexedQueries('budget history scopes', () => {
      expectOk(listBudgetHistoryScopes(testDb.db));
    });
    expectIndexedQueries('budget history rows', () => {
      expectOk(
        getBudgetHistoryRows(testDb.db, {
          target: OVERALL_TARGET,
          trackingStartedOn: TODAY,
          todayDate: TODAY,
        }),
      );
    });
    expectIndexedQueries('recent categories', () => {
      expectOk(recentCategories(testDb.db, 'expense'));
    });
  });
});
