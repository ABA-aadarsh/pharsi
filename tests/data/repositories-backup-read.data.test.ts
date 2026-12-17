import { hasUserData, readBackupSnapshot } from '@/db/repositories/backup-read-repo';
import { createEntry } from '@/db/repositories/entries-repo';
import { setBudget } from '@/db/repositories/budgets-repo';
import { completeOnboarding } from '@/db/repositories/settings-repo';
import { IncidentCode } from '@/domain/errors';
import { OVERALL_TARGET, categoryTarget } from '@/domain/budgets';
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
  FIXED_NOW,
  PRESET_FOOD,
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

describe('backup-read-repo', () => {
  it('returns a deterministic snapshot of settings, categories, entries, and budgets', () => {
    expectOk(
      completeOnboarding(testDb.db, {
        themeMode: 'dark',
        reminderEnabled: false,
        reminderHour: 8,
        reminderMinute: 30,
        localDate: TODAY,
        nowUtc: FIXED_NOW,
      }),
    );
    expectOk(
      createEntry(testDb.db, {
        id: uuid(101),
        kind: 'expense',
        amountMinor: 3000,
        categoryId: PRESET_TRANSPORT,
        note: 'later day',
        occurredOn: TODAY,
        today: TODAY,
        nowUtc: ENTRY_CLOCK_3,
      }),
    );
    expectOk(
      createEntry(testDb.db, {
        id: uuid(102),
        kind: 'expense',
        amountMinor: 2000,
        categoryId: PRESET_FOOD,
        note: null,
        occurredOn: YESTERDAY,
        today: TODAY,
        nowUtc: ENTRY_CLOCK_2,
      }),
    );
    expectOk(
      createEntry(testDb.db, {
        id: uuid(103),
        kind: 'income',
        amountMinor: 1000,
        categoryId: PRESET_SALARY,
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
        currentMonth: mk(203001),
        nowUtc: FIXED_NOW,
        newVersionId: uuid(201),
      }),
    );
    expectOk(
      setBudget(testDb.db, {
        target: OVERALL_TARGET,
        amountMinor: 2000,
        currentMonth: mk(203002),
        nowUtc: FIXED_NOW,
        newVersionId: uuid(202),
      }),
    );
    expectOk(
      setBudget(testDb.db, {
        target: categoryTarget(PRESET_TRANSPORT),
        amountMinor: 3000,
        currentMonth: mk(203003),
        nowUtc: FIXED_NOW,
        newVersionId: uuid(203),
      }),
    );
    expectOk(
      setBudget(testDb.db, {
        target: categoryTarget(PRESET_FOOD),
        amountMinor: 4000,
        currentMonth: mk(203001),
        nowUtc: FIXED_NOW,
        newVersionId: uuid(204),
      }),
    );

    const snapshot = expectOk(readBackupSnapshot(testDb.db));
    expect(snapshot.settings).toEqual({
      themeMode: 'dark',
      reminderEnabled: false,
      reminderHour: 8,
      reminderMinute: 30,
      trackingStartedOn: TODAY,
    });

    expect(snapshot.categories).toHaveLength(19);
    expect(snapshot.categories.slice(0, 13).every((category) => category.kind === 'expense')).toBe(
      true,
    );
    expect(snapshot.categories.slice(13).every((category) => category.kind === 'income')).toBe(
      true,
    );
    expect(snapshot.categories.slice(0, 3).map((category) => category.id)).toEqual([
      PRESET_FOOD,
      'preset_expense_groceries',
      PRESET_TRANSPORT,
    ]);

    expect(snapshot.entries.map((entry) => entry.id)).toEqual([uuid(103), uuid(102), uuid(101)]);
    expect(
      snapshot.budgetVersions.map((version) => [version.id, version.effectiveFromMonth]),
    ).toEqual([
      [uuid(201), 203001],
      [uuid(202), 203002],
      [uuid(204), 203001],
      [uuid(203), 203003],
    ]);
  });

  it('reads the snapshot inside one transaction', () => {
    testDb.log.clear();
    expectOk(readBackupSnapshot(testDb.db));
    const queries = testDb.log.queries;
    expect(queries[0]?.toLowerCase()).toBe('begin');
    expect(queries[queries.length - 1]?.toLowerCase()).toBe('commit');
    const selectCount = queries.filter((query) => query.toLowerCase().startsWith('select')).length;
    expect(selectCount).toBe(4);
  });

  it('reports user data presence for entries or budget versions only', () => {
    expect(expectOk(hasUserData(testDb.db))).toBe(false);
    expectOk(
      createEntry(testDb.db, {
        id: uuid(110),
        kind: 'expense',
        amountMinor: 100,
        categoryId: PRESET_FOOD,
        note: null,
        occurredOn: TODAY,
        today: TODAY,
        nowUtc: ENTRY_CLOCK,
      }),
    );
    expect(expectOk(hasUserData(testDb.db))).toBe(true);

    const fresh = createTestDatabase();
    return fresh.then((other) => {
      try {
        expect(expectOk(hasUserData(other.db))).toBe(false);
        expectOk(
          setBudget(other.db, {
            target: OVERALL_TARGET,
            amountMinor: 100,
            currentMonth: CURRENT_MONTH,
            nowUtc: FIXED_NOW,
            newVersionId: uuid(111),
          }),
        );
        expect(expectOk(hasUserData(other.db))).toBe(true);
      } finally {
        other.close();
      }
    });
  });

  it('maps missing or invalid settings and schema failures to typed query failures', async () => {
    testDb.connection.exec('DELETE FROM app_settings');
    const missing = requireDbFailure(expectErr(readBackupSnapshot(testDb.db)));
    expect(missing.code).toBe(IncidentCode.DB_QUERY_FAILED);
    expect(missing.context.reason).toBe('invalid_settings');

    const fresh = await createTestDatabase();
    try {
      fresh.connection.exec('PRAGMA ignore_check_constraints = ON');
      fresh.connection.exec("UPDATE app_settings SET theme_mode = 'bad' WHERE id = 1");
      fresh.connection.exec('PRAGMA ignore_check_constraints = OFF');
      const invalid = requireDbFailure(expectErr(readBackupSnapshot(fresh.db)));
      expect(invalid.code).toBe(IncidentCode.DB_QUERY_FAILED);
      expect(invalid.context.reason).toBe('invalid_settings');

      fresh.connection.exec('DROP TABLE entries');
      const dropped = requireDbFailure(expectErr(hasUserData(fresh.db)));
      expect(dropped.code).toBe(IncidentCode.DB_QUERY_FAILED);
      expect(dropped.context.sqliteMessage).toContain('no such table');
    } finally {
      fresh.close();
    }
  });
});
