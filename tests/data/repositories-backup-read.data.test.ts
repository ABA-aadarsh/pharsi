import { hasUserData, readBackupSnapshot } from '@/db/repositories/backup-read-repo';
import { createEntry } from '@/db/repositories/entries-repo';
import { setBudget } from '@/db/repositories/budgets-repo';
import { completeOnboarding } from '@/db/repositories/settings-repo';
import { replaceCaptureSources } from '@/db/repositories/capture-repo';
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
  it('returns a deterministic snapshot of settings, categories, entries, and budgets', async () => {
    await expectOk(
      completeOnboarding(testDb.db, {
        themeMode: 'dark',
        reminderEnabled: false,
        reminderHour: 8,
        reminderMinute: 30,
        localDate: TODAY,
        nowUtc: FIXED_NOW,
      }),
    );
    await expectOk(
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
    await expectOk(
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
    await expectOk(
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
    await expectOk(
      setBudget(testDb.db, {
        target: OVERALL_TARGET,
        amountMinor: 1000,
        currentMonth: mk(203001),
        nowUtc: FIXED_NOW,
        newVersionId: uuid(201),
      }),
    );
    await expectOk(
      setBudget(testDb.db, {
        target: OVERALL_TARGET,
        amountMinor: 2000,
        currentMonth: mk(203002),
        nowUtc: FIXED_NOW,
        newVersionId: uuid(202),
      }),
    );
    await expectOk(
      setBudget(testDb.db, {
        target: categoryTarget(PRESET_TRANSPORT),
        amountMinor: 3000,
        currentMonth: mk(203003),
        nowUtc: FIXED_NOW,
        newVersionId: uuid(203),
      }),
    );
    await expectOk(
      setBudget(testDb.db, {
        target: categoryTarget(PRESET_FOOD),
        amountMinor: 4000,
        currentMonth: mk(203001),
        nowUtc: FIXED_NOW,
        newVersionId: uuid(204),
      }),
    );

    await expectOk(
      replaceCaptureSources(testDb.db, {
        packages: ['com.example.wallet', 'com.example.bank'],
        nowUtc: FIXED_NOW,
      }),
    );

    const snapshot = await expectOk(readBackupSnapshot(testDb.db));
    expect(snapshot.settings).toEqual({
      themeMode: 'dark',
      reminderEnabled: false,
      reminderHour: 8,
      reminderMinute: 30,
      trackingStartedOn: TODAY,
    });
    expect(snapshot.captureSources).toEqual(['com.example.bank', 'com.example.wallet']);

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

  it('reads the snapshot inside one transaction', async () => {
    testDb.log.clear();
    await expectOk(readBackupSnapshot(testDb.db));
    const queries = testDb.log.queries;
    expect(queries[0]?.toLowerCase()).toBe('begin');
    expect(queries[queries.length - 1]?.toLowerCase()).toBe('commit');
    const selectCount = queries.filter((query) => query.toLowerCase().startsWith('select')).length;
    expect(selectCount).toBe(5);
  });

  it('reports user data presence for entries or budget versions only', async () => {
    expect(await expectOk(hasUserData(testDb.db))).toBe(false);
    await expectOk(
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
    expect(await expectOk(hasUserData(testDb.db))).toBe(true);

    const fresh = await createTestDatabase();
    try {
      expect(await expectOk(hasUserData(fresh.db))).toBe(false);
      await expectOk(
        setBudget(fresh.db, {
          target: OVERALL_TARGET,
          amountMinor: 100,
          currentMonth: CURRENT_MONTH,
          nowUtc: FIXED_NOW,
          newVersionId: uuid(111),
        }),
      );
      expect(await expectOk(hasUserData(fresh.db))).toBe(true);
    } finally {
      fresh.close();
    }
  });

  it('maps missing or invalid settings and schema failures to typed query failures', async () => {
    await testDb.connection.exec('DELETE FROM app_settings');
    const missing = requireDbFailure(await expectErr(readBackupSnapshot(testDb.db)));
    expect(missing.code).toBe(IncidentCode.DB_QUERY_FAILED);
    expect(missing.context.reason).toBe('invalid_settings');

    const fresh = await createTestDatabase();
    try {
      await fresh.connection.exec('PRAGMA ignore_check_constraints = ON');
      await fresh.connection.exec("UPDATE app_settings SET theme_mode = 'bad' WHERE id = 1");
      await fresh.connection.exec('PRAGMA ignore_check_constraints = OFF');
      const invalid = requireDbFailure(await expectErr(readBackupSnapshot(fresh.db)));
      expect(invalid.code).toBe(IncidentCode.DB_QUERY_FAILED);
      expect(invalid.context.reason).toBe('invalid_settings');

      await fresh.connection.exec('DROP TABLE entries');
      const dropped = requireDbFailure(await expectErr(hasUserData(fresh.db)));
      expect(dropped.code).toBe(IncidentCode.DB_QUERY_FAILED);
      expect(dropped.context.sqliteMessage).toContain('no such table');
    } finally {
      fresh.close();
    }
  });
});
