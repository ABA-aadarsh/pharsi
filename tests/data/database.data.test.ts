import { eq, sql } from 'drizzle-orm';
import {
  APP_SCHEMA_VERSION,
  applyConnectionPragmas,
  createAppDatabase,
  ensureSchemaVersion,
  openAppDatabase,
  readUserVersion,
  runIntegrityCheck,
  runPendingMigrations,
  splitMigrationStatements,
  validateSettingsConnection,
  type SqliteConnection,
  type SqliteValue,
} from '@/db/database';
import { getSettings, updateThemeMode } from '@/db/repositories/settings-repo';
import { appSettings } from '@/db/schema';
import { APP_MIGRATIONS, type AppMigration } from '@/db/migrations';
import { IncidentCode } from '@/domain/errors';
import { isDbFailure, type DbFailure } from '@/db/errors';
import { FIXED_NOW, LATER_NOW } from './helpers/fixtures';
import {
  createTestDatabase,
  expectErr,
  expectOk,
  queryValues,
  type TestSqlJsDatabase,
} from './helpers/sqljs-harness';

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

type QueryResult = readonly Record<string, SqliteValue>[];
type AsyncOrSync<T> = T | Promise<T>;

interface ConnectionOverrides {
  readonly exec?: (sql: string) => AsyncOrSync<void>;
  readonly run?: (sql: string, params?: readonly SqliteValue[]) => AsyncOrSync<void>;
  readonly query?: (sql: string, params?: readonly SqliteValue[]) => AsyncOrSync<QueryResult>;
}

function wrapConnection(base: SqliteConnection, overrides: ConnectionOverrides): SqliteConnection {
  return {
    async exec(sql) {
      if (overrides.exec !== undefined) {
        await overrides.exec(sql);
        return;
      }
      await base.exec(sql);
    },
    async run(sql, params) {
      if (overrides.run !== undefined) {
        await overrides.run(sql, params);
        return;
      }
      await base.run(sql, params);
    },
    async query(sql, params) {
      if (overrides.query !== undefined) {
        return await overrides.query(sql, params);
      }
      return await base.query(sql, params);
    },
    async close() {
      // Wrapper does not own the underlying sql.js handle.
    },
  };
}

describe('database open and migration pipeline', () => {
  it('opens a fresh database with pragmas, migrations, integrity, and settings validation', async () => {
    const fresh = await createTestDatabase({ applyMigrations: false, foreignKeys: false });
    try {
      expect(queryValues(fresh.raw, 'PRAGMA foreign_keys')[0]?.[0]).toBe(0);
      const opened = await expectOk(openAppDatabase(fresh.connection, { journalMode: 'memory' }));
      expect(opened).toMatchObject({
        schemaVersion: APP_SCHEMA_VERSION,
        appliedMigrationTags: ['0000_init', '0001_capture_settings'],
        journalMode: 'memory',
        integrityCheck: 'quick_check',
        settings: {
          id: 1,
          themeMode: 'system',
          reminderEnabled: true,
          reminderHour: 21,
          reminderMinute: 0,
          onboardingCompletedAt: null,
          trackingStartedOn: null,
        },
      });
      expect(queryValues(fresh.raw, 'PRAGMA user_version')[0]?.[0]).toBe(2);
      expect(queryValues(fresh.raw, 'PRAGMA foreign_keys')[0]?.[0]).toBe(1);
      expect(
        (await fresh.connection.query('SELECT COUNT(*) AS count FROM __drizzle_migrations'))[0]
          ?.count,
      ).toBe(2);

      const reopened = await expectOk(openAppDatabase(fresh.connection, { journalMode: 'memory' }));
      expect(reopened.appliedMigrationTags).toEqual([]);
      expect(reopened.schemaVersion).toBe(2);
      expect(
        (await fresh.connection.query('SELECT COUNT(*) AS count FROM __drizzle_migrations'))[0]
          ?.count,
      ).toBe(2);
    } finally {
      fresh.close();
    }
  });

  it('supports delete and wal/runtime journal mode options', async () => {
    const deleteDb = await createTestDatabase({ applyMigrations: false, foreignKeys: false });
    const walDb = await createTestDatabase({ applyMigrations: false, foreignKeys: false });
    try {
      expect(
        (await expectOk(openAppDatabase(deleteDb.connection, { journalMode: 'delete' })))
          .journalMode,
      ).toBe('delete');
      const openedWal = await expectOk(openAppDatabase(walDb.connection));
      expect(openedWal.journalMode).toBe('wal');
      expect(queryValues(walDb.raw, 'PRAGMA foreign_keys')[0]?.[0]).toBe(1);
    } finally {
      deleteDb.close();
      walDb.close();
    }
  });

  it('detects a newer user_version before any migration or destructive work', async () => {
    const fresh = await createTestDatabase({ applyMigrations: false, foreignKeys: false });
    try {
      await fresh.connection.exec('CREATE TABLE sentinel (value TEXT NOT NULL)');
      await fresh.connection.run('INSERT INTO sentinel VALUES (?)', ['keep']);
      await fresh.connection.exec('PRAGMA user_version = 3');
      const failure = requireDbFailure(await expectErr(openAppDatabase(fresh.connection)));
      expect(failure.code).toBe(IncidentCode.DB_SCHEMA_NEWER_THAN_APP);
      expect(failure.context).toMatchObject({
        phase: 'version_check',
        schemaVersion: 3,
        expectedSchemaVersion: 2,
        reason: 'unsupported_version',
      });
      const tables = await fresh.connection.query(
        "SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name",
      );
      expect(tables.map((row) => row.name)).toEqual(['sentinel']);
      expect((await fresh.connection.query('SELECT value FROM sentinel'))[0]?.value).toBe('keep');
      expect(queryValues(fresh.raw, 'PRAGMA user_version')[0]?.[0]).toBe(3);
    } finally {
      fresh.close();
    }
  });

  it('fails migration when user_version is lower but the ledger says everything is applied', async () => {
    const fresh = await createTestDatabase({ applyMigrations: false, foreignKeys: false });
    try {
      await fresh.connection.exec(`CREATE TABLE __drizzle_migrations (
        id SERIAL PRIMARY KEY,
        hash text NOT NULL,
        created_at numeric
      )`);
      const lastMigration = APP_MIGRATIONS[APP_MIGRATIONS.length - 1];
      expect(lastMigration).toBeDefined();
      await fresh.connection.run(
        'INSERT INTO __drizzle_migrations ("hash", "created_at") VALUES (?, ?)',
        ['already', (lastMigration?.folderMillis ?? 0) + 5000],
      );
      const failure = requireDbFailure(await expectErr(openAppDatabase(fresh.connection)));
      expect(failure.code).toBe(IncidentCode.DB_MIGRATION_FAILED);
      expect(failure.context).toMatchObject({
        phase: 'migrate',
        reason: 'schema',
        schemaVersion: 0,
        expectedSchemaVersion: 2,
      });
      const tables = await fresh.connection.query(
        "SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name",
      );
      expect(tables.map((row) => row.name)).toEqual(['__drizzle_migrations']);
    } finally {
      fresh.close();
    }
  });

  it('rolls back the whole migration transaction when a migration statement fails', async () => {
    const fresh = await createTestDatabase({ applyMigrations: false, foreignKeys: false });
    try {
      await fresh.connection.exec('CREATE TABLE entries (sentinel TEXT NOT NULL)');
      await fresh.connection.run('INSERT INTO entries VALUES (?)', ['keep']);
      const failure = requireDbFailure(await expectErr(openAppDatabase(fresh.connection)));
      expect(failure.code).toBe(IncidentCode.DB_MIGRATION_FAILED);
      expect(failure.context.phase).toBe('migrate');
      expect(failure.context.reason).toBe('schema');

      const tables = await fresh.connection.query(
        "SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name",
      );
      expect(tables.map((row) => row.name)).toEqual(['__drizzle_migrations', 'entries']);
      expect((await fresh.connection.query('SELECT sentinel FROM entries'))[0]?.sentinel).toBe(
        'keep',
      );
      expect(queryValues(fresh.raw, 'PRAGMA user_version')[0]?.[0]).toBe(0);
      expect(
        (await fresh.connection.query('SELECT COUNT(*) AS count FROM __drizzle_migrations'))[0]
          ?.count,
      ).toBe(0);
    } finally {
      fresh.close();
    }
  });

  it('rolls back and maps rejected async connection calls during migration', async () => {
    const fresh = await createTestDatabase({ applyMigrations: false, foreignKeys: false });
    try {
      const migration: AppMigration = {
        tag: 'm1',
        folderMillis: 100,
        hash: 'hash1',
        sql: 'CREATE TABLE m1_table (id INTEGER NOT NULL);\n--> statement-breakpoint\nINSERT INTO m1_table VALUES (1);\n--> statement-breakpoint\nPRAGMA user_version = 1;',
      };
      const rejecting = wrapConnection(fresh.connection, {
        exec: async (statement) => {
          if (statement.includes('INSERT INTO m1_table')) {
            return Promise.reject(
              Object.assign(new Error('database is locked'), { code: 'SQLITE_BUSY' }),
            );
          }
          await fresh.connection.exec(statement);
        },
      });
      const failure = requireDbFailure(
        await expectErr(runPendingMigrations(rejecting, [migration], APP_SCHEMA_VERSION)),
      );
      expect(failure.code).toBe(IncidentCode.DB_MIGRATION_FAILED);
      expect(failure.context.phase).toBe('migrate');
      expect(failure.context.reason).toBe('unavailable');
      expect(failure.context.systemErrorCode).toBe('SQLITE_BUSY');
      const tables = await fresh.connection.query(
        "SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name",
      );
      expect(tables.map((row) => row.name)).toEqual(['__drizzle_migrations']);
      expect(queryValues(fresh.raw, 'PRAGMA user_version')[0]?.[0]).toBe(0);
      expect(
        (await fresh.connection.query('SELECT COUNT(*) AS count FROM __drizzle_migrations'))[0]
          ?.count,
      ).toBe(0);
    } finally {
      fresh.close();
    }
  });

  it('runs pending migrations in order and records ledger rows, then no-ops', async () => {
    const fresh = await createTestDatabase({ applyMigrations: false, foreignKeys: false });
    try {
      const migrations: AppMigration[] = [
        {
          tag: 'm1',
          folderMillis: 100,
          hash: 'hash1',
          sql: "CREATE TABLE order_test (value TEXT NOT NULL);\n--> statement-breakpoint\nINSERT INTO order_test VALUES ('first');\n--> statement-breakpoint\nPRAGMA user_version = 1;",
        },
        {
          tag: 'm2',
          folderMillis: 200,
          hash: 'hash2',
          sql: "INSERT INTO order_test VALUES ('second');\n--> statement-breakpoint\nPRAGMA user_version = 2;",
        },
      ];
      const firstRun = await expectOk(
        runPendingMigrations(fresh.connection, migrations, APP_SCHEMA_VERSION),
      );
      expect(firstRun).toEqual({ appliedMigrationTags: ['m1', 'm2'], appliedCount: 2 });
      expect(
        (await fresh.connection.query('SELECT value FROM order_test ORDER BY rowid')).map(
          (row) => row.value,
        ),
      ).toEqual(['first', 'second']);
      const ledger = await fresh.connection.query(
        'SELECT hash, created_at FROM __drizzle_migrations ORDER BY created_at ASC',
      );
      expect(ledger.map((row) => [row.hash, row.created_at])).toEqual([
        ['hash1', 100],
        ['hash2', 200],
      ]);

      const secondRun = await expectOk(
        runPendingMigrations(fresh.connection, migrations, APP_SCHEMA_VERSION),
      );
      expect(secondRun).toEqual({ appliedMigrationTags: [], appliedCount: 0 });
      expect(
        (await fresh.connection.query('SELECT COUNT(*) AS count FROM __drizzle_migrations'))[0]
          ?.count,
      ).toBe(2);
    } finally {
      fresh.close();
    }
  });

  it('rolls back a migration that does not set user_version to the expected version', async () => {
    const fresh = await createTestDatabase({ applyMigrations: false, foreignKeys: false });
    try {
      const badMigration: AppMigration = {
        tag: 'bad',
        folderMillis: 100,
        hash: 'badhash',
        sql: 'CREATE TABLE no_pragma (id INTEGER NOT NULL);',
      };
      const failure = requireDbFailure(
        await expectErr(ensureSchemaVersion(fresh.connection, [badMigration])),
      );
      expect(failure.code).toBe(IncidentCode.DB_MIGRATION_FAILED);
      expect(failure.context.phase).toBe('migrate');
      const tables = await fresh.connection.query(
        "SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name",
      );
      expect(tables.map((row) => row.name)).toEqual(['__drizzle_migrations']);
      expect(queryValues(fresh.raw, 'PRAGMA user_version')[0]?.[0]).toBe(0);
      expect(
        (await fresh.connection.query('SELECT COUNT(*) AS count FROM __drizzle_migrations'))[0]
          ?.count,
      ).toBe(0);
    } finally {
      fresh.close();
    }
  });

  it('maps empty migrations and invalid ledger timestamps to migration failures', async () => {
    const fresh = await createTestDatabase({ applyMigrations: false, foreignKeys: false });
    try {
      const empty = requireDbFailure(
        await expectErr(
          runPendingMigrations(fresh.connection, [
            { tag: 'empty', folderMillis: 100, hash: 'h', sql: '--> statement-breakpoint' },
          ]),
        ),
      );
      expect(empty.code).toBe(IncidentCode.DB_MIGRATION_FAILED);
      expect(empty.context.sqliteMessage).toContain('no SQL statements');

      await fresh.connection.run(
        'INSERT INTO __drizzle_migrations ("hash", "created_at") VALUES (?, ?)',
        ['h', 'not-a-number'],
      );
      const invalidLedger = requireDbFailure(
        await expectErr(runPendingMigrations(fresh.connection, APP_MIGRATIONS)),
      );
      expect(invalidLedger.code).toBe(IncidentCode.DB_MIGRATION_FAILED);
      expect(invalidLedger.context.phase).toBe('migrate');
    } finally {
      fresh.close();
    }
  });

  it('validates schema versions and reads user_version failures safely', async () => {
    expect(await expectOk(ensureSchemaVersion(testDb.connection))).toEqual({
      schemaVersion: 2,
      appliedMigrationTags: [],
    });
    expect(await readUserVersion(testDb.connection)).toBe(2);
    await expect(
      readUserVersion(
        wrapConnection(testDb.connection, {
          query: () => Promise.resolve([{ user_version: 'bad' }]),
        }),
      ),
    ).rejects.toThrow(/invalid value/);
    await expect(
      readUserVersion(
        wrapConnection(testDb.connection, {
          query: () => Promise.resolve([{ user_version: 1.5 }]),
        }),
      ),
    ).rejects.toThrow(/invalid value/);
    await expect(
      readUserVersion(
        wrapConnection(testDb.connection, {
          query: () => Promise.resolve([{ user_version: -1 }]),
        }),
      ),
    ).rejects.toThrow(/invalid value/);
    await expect(
      readUserVersion(wrapConnection(testDb.connection, { query: () => Promise.resolve([]) })),
    ).rejects.toThrow(/invalid value/);

    const failed = requireDbFailure(
      await expectErr(
        ensureSchemaVersion(
          wrapConnection(testDb.connection, {
            query: () => Promise.resolve([{ user_version: 'bad' }]),
          }),
        ),
      ),
    );
    expect(failed.code).toBe(IncidentCode.DB_OPEN_FAILED);
    expect(failed.context.phase).toBe('version_check');

    const rejectedVersionQuery = requireDbFailure(
      await expectErr(
        ensureSchemaVersion(
          wrapConnection(testDb.connection, {
            query: async () => Promise.reject(new Error('database is locked')),
          }),
        ),
      ),
    );
    expect(rejectedVersionQuery.code).toBe(IncidentCode.DB_OPEN_FAILED);
    expect(rejectedVersionQuery.context).toMatchObject({
      phase: 'version_check',
      reason: 'unavailable',
    });
  });

  it('splits migration statements by the Drizzle breakpoint and trims blanks', () => {
    expect(splitMigrationStatements('  A; --> statement-breakpoint B; ')).toEqual(['A;', 'B;']);
    expect(splitMigrationStatements('--> statement-breakpoint')).toEqual([]);
  });
});

describe('database integrity and settings validation', () => {
  it('accepts quick_check and falls back to integrity_check when needed', async () => {
    expect(await expectOk(runIntegrityCheck(testDb.connection))).toEqual({
      check: 'quick_check',
    });

    const fallback = wrapConnection(testDb.connection, {
      query: async (sql, params) => {
        if (sql === 'PRAGMA quick_check') return [{ quick_check: 'error' }];
        return testDb.connection.query(sql, params);
      },
    });
    expect(await expectOk(runIntegrityCheck(fallback))).toEqual({ check: 'integrity_check' });

    const failed = wrapConnection(testDb.connection, {
      query: async (sql) => {
        if (sql === 'PRAGMA quick_check') return [{ quick_check: 'error' }];
        if (sql === 'PRAGMA integrity_check') return [{ integrity_check: 'corrupt' }];
        return testDb.connection.query(sql);
      },
    });
    const integrityFailure = requireDbFailure(await expectErr(runIntegrityCheck(failed)));
    expect(integrityFailure.code).toBe(IncidentCode.DB_INTEGRITY_CHECK_FAILED);
    expect(integrityFailure.context).toMatchObject({ phase: 'integrity', reason: 'unknown' });

    const rejecting = wrapConnection(testDb.connection, {
      query: async (sql) => {
        if (sql.includes('quick_check')) {
          return Promise.reject(
            Object.assign(new Error('database disk image is malformed'), { code: 11 }),
          );
        }
        return testDb.connection.query(sql);
      },
    });
    const rejectedFailure = requireDbFailure(await expectErr(runIntegrityCheck(rejecting)));
    expect(rejectedFailure.code).toBe(IncidentCode.DB_INTEGRITY_CHECK_FAILED);
    expect(rejectedFailure.context.phase).toBe('integrity');
    expect(rejectedFailure.context.sqliteCode).toBe(11);
    expect(rejectedFailure.context.sqliteMessage).toBe('database disk image is malformed');

    const rejectingSettings = wrapConnection(testDb.connection, {
      query: async () => Promise.reject(new Error('database is locked')),
    });
    const settingsFailure = requireDbFailure(
      await expectErr(validateSettingsConnection(rejectingSettings)),
    );
    expect(settingsFailure.code).toBe(IncidentCode.DB_INTEGRITY_CHECK_FAILED);
    expect(settingsFailure.context).toMatchObject({
      phase: 'integrity',
      reason: 'unavailable',
    });
  });

  it('fails open with DB_INTEGRITY_CHECK_FAILED when open-level integrity fails', async () => {
    const failed = wrapConnection(testDb.connection, {
      query: async (sql, params) => {
        if (sql === 'PRAGMA quick_check') return [{ quick_check: 'corrupt' }];
        if (sql === 'PRAGMA integrity_check') return [{ integrity_check: 'corrupt' }];
        return testDb.connection.query(sql, params);
      },
    });
    const failure = requireDbFailure(
      await expectErr(openAppDatabase(failed, { journalMode: 'memory' })),
    );
    expect(failure.code).toBe(IncidentCode.DB_INTEGRITY_CHECK_FAILED);
    expect(failure.context.phase).toBe('integrity');
  });

  it('validates settings row presence and invariants on open', async () => {
    const settings = await expectOk(validateSettingsConnection(testDb.connection));
    expect(settings.themeMode).toBe('system');

    await testDb.connection.exec('DELETE FROM app_settings');
    const missing = requireDbFailure(
      await expectErr(openAppDatabase(testDb.connection, { journalMode: 'memory' })),
    );
    expect(missing.code).toBe(IncidentCode.DB_INTEGRITY_CHECK_FAILED);
    expect(missing.context).toMatchObject({ phase: 'integrity', reason: 'invalid_settings' });

    await testDb.connection.exec(
      "INSERT INTO app_settings (id, theme_mode, reminder_enabled, reminder_hour, reminder_minute, created_at, updated_at) VALUES (1, 'system', 1, 21, 0, '2030-01-01T00:00:00.000Z', '2030-01-01T00:00:00.000Z')",
    );
    await testDb.connection.exec(
      "UPDATE app_settings SET created_at = 'not-a-timestamp', updated_at = 'not-a-timestamp' WHERE id = 1",
    );
    const invalid = requireDbFailure(
      await expectErr(openAppDatabase(testDb.connection, { journalMode: 'memory' })),
    );
    expect(invalid.code).toBe(IncidentCode.DB_INTEGRITY_CHECK_FAILED);
    expect(invalid.context.reason).toBe('invalid_settings');

    await testDb.connection.exec('DROP TABLE app_settings');
    const dropped = requireDbFailure(
      await expectErr(validateSettingsConnection(testDb.connection)),
    );
    expect(dropped.code).toBe(IncidentCode.DB_INTEGRITY_CHECK_FAILED);
    expect(dropped.context.phase).toBe('integrity');
    expect(dropped.context.sqliteMessage).toContain('no such table');
  });

  it('maps pragma configuration failures to DB_OPEN_FAILED', async () => {
    const fresh = await createTestDatabase({ applyMigrations: false, foreignKeys: false });
    try {
      const execThrowing = wrapConnection(fresh.connection, {
        exec: async (sql) => {
          if (sql === 'PRAGMA foreign_keys = ON') {
            return Promise.reject(new Error('database or disk is full'));
          }
          await fresh.connection.exec(sql);
        },
      });
      const openFailure = requireDbFailure(await expectErr(openAppDatabase(execThrowing)));
      expect(openFailure.code).toBe(IncidentCode.DB_OPEN_FAILED);
      expect(openFailure.context).toMatchObject({ phase: 'open', reason: 'disk' });
      expect(openFailure.context.sqliteMessage).toBe('database or disk is full');

      const fkOff = wrapConnection(fresh.connection, {
        query: async (sql, params) => {
          if (sql === 'PRAGMA foreign_keys') return [{ foreign_keys: 0 }];
          return fresh.connection.query(sql, params);
        },
      });
      await expect(applyConnectionPragmas(fkOff, { journalMode: 'memory' })).rejects.toThrow(
        /foreign_keys/,
      );
      const offFailure = requireDbFailure(await expectErr(openAppDatabase(fkOff)));
      expect(offFailure.code).toBe(IncidentCode.DB_OPEN_FAILED);
      expect(offFailure.context.phase).toBe('open');

      const invalidTimeout = requireDbFailure(
        await expectErr(openAppDatabase(fresh.connection, { busyTimeoutMs: -1 })),
      );
      expect(invalidTimeout.code).toBe(IncidentCode.DB_OPEN_FAILED);
      expect(invalidTimeout.context.phase).toBe('open');
    } finally {
      fresh.close();
    }
  });
});

describe('async sqlite-proxy adapter and repository rejection mapping', () => {
  it('maps run/all/get/values and preserves selected column order', async () => {
    const db = createAppDatabase(testDb.connection);
    await db.run(sql`UPDATE app_settings SET theme_mode = 'light' WHERE id = 1`);
    const row = await db
      .select({ themeMode: appSettings.themeMode, reminderHour: appSettings.reminderHour })
      .from(appSettings)
      .where(eq(appSettings.id, 1))
      .get();
    expect(row).toEqual({ themeMode: 'light', reminderHour: 21 });
    const missing = await db
      .select({ themeMode: appSettings.themeMode })
      .from(appSettings)
      .where(eq(appSettings.id, 2))
      .get();
    expect(missing).toBeUndefined();
    const values = await db.values<[number, string]>(
      sql`SELECT id, theme_mode FROM app_settings WHERE id = 1`,
    );
    expect(values).toEqual([[1, 'light']]);
    const booleanParam = await db.values<[number]>(sql`SELECT ${true} AS "value"`);
    expect(booleanParam).toEqual([[1]]);
  });

  it('rolls back async Drizzle transactions when the callback throws', async () => {
    const db = createAppDatabase(testDb.connection);
    await expect(
      db.transaction(async (tx) => {
        await tx.update(appSettings).set({ themeMode: 'dark' }).where(eq(appSettings.id, 1)).run();
        throw new Error('abort transaction');
      }),
    ).rejects.toThrow('abort transaction');
    const row = await db
      .select({ themeMode: appSettings.themeMode })
      .from(appSettings)
      .where(eq(appSettings.id, 1))
      .get();
    expect(row?.themeMode).toBe('system');
  });

  it('maps rejected async reads and writes to typed query and write failures', async () => {
    const readDb = createAppDatabase({
      exec: () => Promise.resolve(),
      run: () => Promise.resolve(),
      query: () => Promise.reject(new Error('no such table: app_settings')),
      close: () => Promise.resolve(),
    });
    const readFailure = requireDbFailure(await expectErr(getSettings(readDb)));
    expect(readFailure.code).toBe(IncidentCode.DB_QUERY_FAILED);
    expect(readFailure.context.phase).toBe('query');
    expect(readFailure.context.reason).toBe('schema');
    expect(readFailure.context.sqliteMessage).toContain('no such table');

    const writeDb = createAppDatabase({
      exec: () => Promise.resolve(),
      run: () => Promise.resolve(),
      query: () => Promise.reject(new Error('FOREIGN KEY constraint failed')),
      close: () => Promise.resolve(),
    });
    const writeFailure = requireDbFailure(
      await expectErr(updateThemeMode(writeDb, { themeMode: 'dark', nowUtc: FIXED_NOW })),
    );
    expect(writeFailure.code).toBe(IncidentCode.DB_WRITE_FAILED);
    expect(writeFailure.context.phase).toBe('write');
    expect(writeFailure.context.reason).toBe('constraint');

    const validWrite = await expectOk(
      updateThemeMode(testDb.db, { themeMode: 'dark', nowUtc: LATER_NOW }),
    );
    expect(validWrite.themeMode).toBe('dark');
  });
});
