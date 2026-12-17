import {
  APP_SCHEMA_VERSION,
  applyConnectionPragmas,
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
import { APP_MIGRATIONS, type AppMigration } from '@/db/migrations';
import { IncidentCode } from '@/domain/errors';
import { isDbFailure, type DbFailure } from '@/db/errors';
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

interface ConnectionOverrides {
  readonly exec?: (sql: string) => void;
  readonly query?: (
    sql: string,
    params?: readonly SqliteValue[],
  ) => readonly Record<string, SqliteValue>[];
}

function wrapConnection(base: SqliteConnection, overrides: ConnectionOverrides): SqliteConnection {
  return {
    exec:
      overrides.exec ??
      ((sql) => {
        base.exec(sql);
      }),
    run: (sql, params) => {
      base.run(sql, params);
    },
    query: overrides.query ?? ((sql, params) => base.query(sql, params)),
    close: () => {
      // Wrapper does not own the underlying sql.js handle.
    },
  };
}

describe('database open and migration pipeline', () => {
  it('opens a fresh database with pragmas, migrations, integrity, and settings validation', async () => {
    const fresh = await createTestDatabase({ applyMigrations: false, foreignKeys: false });
    try {
      expect(queryValues(fresh.raw, 'PRAGMA foreign_keys')[0]?.[0]).toBe(0);
      const opened = expectOk(openAppDatabase(fresh.connection, { journalMode: 'memory' }));
      expect(opened).toMatchObject({
        schemaVersion: APP_SCHEMA_VERSION,
        appliedMigrationTags: ['0000_init'],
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
      expect(queryValues(fresh.raw, 'PRAGMA user_version')[0]?.[0]).toBe(1);
      expect(queryValues(fresh.raw, 'PRAGMA foreign_keys')[0]?.[0]).toBe(1);
      expect(
        fresh.connection.query('SELECT COUNT(*) AS count FROM __drizzle_migrations')[0]?.count,
      ).toBe(1);

      const reopened = expectOk(openAppDatabase(fresh.connection, { journalMode: 'memory' }));
      expect(reopened.appliedMigrationTags).toEqual([]);
      expect(reopened.schemaVersion).toBe(1);
      expect(
        fresh.connection.query('SELECT COUNT(*) AS count FROM __drizzle_migrations')[0]?.count,
      ).toBe(1);
    } finally {
      fresh.close();
    }
  });

  it('supports delete and wal/runtime journal mode options', async () => {
    const deleteDb = await createTestDatabase({ applyMigrations: false, foreignKeys: false });
    const walDb = await createTestDatabase({ applyMigrations: false, foreignKeys: false });
    try {
      expect(
        expectOk(openAppDatabase(deleteDb.connection, { journalMode: 'delete' })).journalMode,
      ).toBe('delete');
      const openedWal = expectOk(openAppDatabase(walDb.connection));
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
      fresh.connection.exec('CREATE TABLE sentinel (value TEXT NOT NULL)');
      fresh.connection.run('INSERT INTO sentinel VALUES (?)', ['keep']);
      fresh.connection.exec('PRAGMA user_version = 2');
      const failure = requireDbFailure(expectErr(openAppDatabase(fresh.connection)));
      expect(failure.code).toBe(IncidentCode.DB_SCHEMA_NEWER_THAN_APP);
      expect(failure.context).toMatchObject({
        phase: 'version_check',
        schemaVersion: 2,
        expectedSchemaVersion: 1,
        reason: 'unsupported_version',
      });
      const tables = fresh.connection.query(
        "SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name",
      );
      expect(tables.map((row) => row.name)).toEqual(['sentinel']);
      expect(fresh.connection.query('SELECT value FROM sentinel')[0]?.value).toBe('keep');
      expect(queryValues(fresh.raw, 'PRAGMA user_version')[0]?.[0]).toBe(2);
    } finally {
      fresh.close();
    }
  });

  it('fails migration when user_version is lower but the ledger says everything is applied', async () => {
    const fresh = await createTestDatabase({ applyMigrations: false, foreignKeys: false });
    try {
      fresh.connection.exec(`CREATE TABLE __drizzle_migrations (
        id SERIAL PRIMARY KEY,
        hash text NOT NULL,
        created_at numeric
      )`);
      const first = APP_MIGRATIONS[0];
      expect(first).toBeDefined();
      fresh.connection.run(
        'INSERT INTO __drizzle_migrations ("hash", "created_at") VALUES (?, ?)',
        ['already', (first?.folderMillis ?? 0) + 5000],
      );
      const failure = requireDbFailure(expectErr(openAppDatabase(fresh.connection)));
      expect(failure.code).toBe(IncidentCode.DB_MIGRATION_FAILED);
      expect(failure.context).toMatchObject({
        phase: 'migrate',
        reason: 'schema',
        schemaVersion: 0,
        expectedSchemaVersion: 1,
      });
      const tables = fresh.connection.query(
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
      fresh.connection.exec('CREATE TABLE entries (sentinel TEXT NOT NULL)');
      fresh.connection.run('INSERT INTO entries VALUES (?)', ['keep']);
      const failure = requireDbFailure(expectErr(openAppDatabase(fresh.connection)));
      expect(failure.code).toBe(IncidentCode.DB_MIGRATION_FAILED);
      expect(failure.context.phase).toBe('migrate');
      expect(failure.context.reason).toBe('schema');

      const tables = fresh.connection.query(
        "SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name",
      );
      expect(tables.map((row) => row.name)).toEqual(['__drizzle_migrations', 'entries']);
      expect(fresh.connection.query('SELECT sentinel FROM entries')[0]?.sentinel).toBe('keep');
      expect(queryValues(fresh.raw, 'PRAGMA user_version')[0]?.[0]).toBe(0);
      expect(
        fresh.connection.query('SELECT COUNT(*) AS count FROM __drizzle_migrations')[0]?.count,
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
          sql: "INSERT INTO order_test VALUES ('second');\n--> statement-breakpoint\nPRAGMA user_version = 1;",
        },
      ];
      const firstRun = expectOk(
        runPendingMigrations(fresh.connection, migrations, APP_SCHEMA_VERSION),
      );
      expect(firstRun).toEqual({ appliedMigrationTags: ['m1', 'm2'], appliedCount: 2 });
      expect(
        fresh.connection
          .query('SELECT value FROM order_test ORDER BY rowid')
          .map((row) => row.value),
      ).toEqual(['first', 'second']);
      const ledger = fresh.connection.query(
        'SELECT hash, created_at FROM __drizzle_migrations ORDER BY created_at ASC',
      );
      expect(ledger.map((row) => [row.hash, row.created_at])).toEqual([
        ['hash1', 100],
        ['hash2', 200],
      ]);

      const secondRun = expectOk(
        runPendingMigrations(fresh.connection, migrations, APP_SCHEMA_VERSION),
      );
      expect(secondRun).toEqual({ appliedMigrationTags: [], appliedCount: 0 });
      expect(
        fresh.connection.query('SELECT COUNT(*) AS count FROM __drizzle_migrations')[0]?.count,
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
        expectErr(ensureSchemaVersion(fresh.connection, [badMigration])),
      );
      expect(failure.code).toBe(IncidentCode.DB_MIGRATION_FAILED);
      expect(failure.context.phase).toBe('migrate');
      const tables = fresh.connection.query(
        "SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name",
      );
      expect(tables.map((row) => row.name)).toEqual(['__drizzle_migrations']);
      expect(queryValues(fresh.raw, 'PRAGMA user_version')[0]?.[0]).toBe(0);
      expect(
        fresh.connection.query('SELECT COUNT(*) AS count FROM __drizzle_migrations')[0]?.count,
      ).toBe(0);
    } finally {
      fresh.close();
    }
  });

  it('maps empty migrations and invalid ledger timestamps to migration failures', async () => {
    const fresh = await createTestDatabase({ applyMigrations: false, foreignKeys: false });
    try {
      const empty = requireDbFailure(
        expectErr(
          runPendingMigrations(fresh.connection, [
            { tag: 'empty', folderMillis: 100, hash: 'h', sql: '--> statement-breakpoint' },
          ]),
        ),
      );
      expect(empty.code).toBe(IncidentCode.DB_MIGRATION_FAILED);
      expect(empty.context.sqliteMessage).toContain('no SQL statements');

      fresh.connection.run(
        'INSERT INTO __drizzle_migrations ("hash", "created_at") VALUES (?, ?)',
        ['h', 'not-a-number'],
      );
      const invalidLedger = requireDbFailure(
        expectErr(runPendingMigrations(fresh.connection, APP_MIGRATIONS)),
      );
      expect(invalidLedger.code).toBe(IncidentCode.DB_MIGRATION_FAILED);
      expect(invalidLedger.context.phase).toBe('migrate');
    } finally {
      fresh.close();
    }
  });

  it('validates schema versions and reads user_version failures safely', () => {
    expect(expectOk(ensureSchemaVersion(testDb.connection))).toEqual({
      schemaVersion: 1,
      appliedMigrationTags: [],
    });
    expect(readUserVersion(testDb.connection)).toBe(1);
    expect(() =>
      readUserVersion(
        wrapConnection(testDb.connection, {
          query: () => [{ user_version: 'bad' }],
        }),
      ),
    ).toThrow(/invalid value/);
    expect(() =>
      readUserVersion(
        wrapConnection(testDb.connection, {
          query: () => [{ user_version: 1.5 }],
        }),
      ),
    ).toThrow(/invalid value/);
    expect(() =>
      readUserVersion(
        wrapConnection(testDb.connection, {
          query: () => [{ user_version: -1 }],
        }),
      ),
    ).toThrow(/invalid value/);
    expect(() => readUserVersion(wrapConnection(testDb.connection, { query: () => [] }))).toThrow(
      /invalid value/,
    );

    const failed = requireDbFailure(
      expectErr(
        ensureSchemaVersion(
          wrapConnection(testDb.connection, {
            query: () => [{ user_version: 'bad' }],
          }),
        ),
      ),
    );
    expect(failed.code).toBe(IncidentCode.DB_OPEN_FAILED);
    expect(failed.context.phase).toBe('version_check');
  });

  it('splits migration statements by the Drizzle breakpoint and trims blanks', () => {
    expect(splitMigrationStatements('  A; --> statement-breakpoint B; ')).toEqual(['A;', 'B;']);
    expect(splitMigrationStatements('--> statement-breakpoint')).toEqual([]);
  });
});

describe('database integrity and settings validation', () => {
  it('accepts quick_check and falls back to integrity_check when needed', () => {
    expect(expectOk(runIntegrityCheck(testDb.connection))).toEqual({ check: 'quick_check' });

    const fallback = wrapConnection(testDb.connection, {
      query: (sql, params) => {
        if (sql === 'PRAGMA quick_check') return [{ quick_check: 'error' }];
        return testDb.connection.query(sql, params);
      },
    });
    expect(expectOk(runIntegrityCheck(fallback))).toEqual({ check: 'integrity_check' });

    const failed = wrapConnection(testDb.connection, {
      query: (sql) => {
        if (sql === 'PRAGMA quick_check') return [{ quick_check: 'error' }];
        if (sql === 'PRAGMA integrity_check') return [{ integrity_check: 'corrupt' }];
        return testDb.connection.query(sql);
      },
    });
    const integrityFailure = requireDbFailure(expectErr(runIntegrityCheck(failed)));
    expect(integrityFailure.code).toBe(IncidentCode.DB_INTEGRITY_CHECK_FAILED);
    expect(integrityFailure.context).toMatchObject({ phase: 'integrity', reason: 'unknown' });

    const throwing = wrapConnection(testDb.connection, {
      query: (sql) => {
        if (sql.includes('quick_check')) {
          throw Object.assign(new Error('database disk image is malformed'), { code: 11 });
        }
        return testDb.connection.query(sql);
      },
    });
    const thrownFailure = requireDbFailure(expectErr(runIntegrityCheck(throwing)));
    expect(thrownFailure.code).toBe(IncidentCode.DB_INTEGRITY_CHECK_FAILED);
    expect(thrownFailure.context.phase).toBe('integrity');
    expect(thrownFailure.context.sqliteCode).toBe(11);
    expect(thrownFailure.context.sqliteMessage).toBe('database disk image is malformed');
  });

  it('fails open with DB_INTEGRITY_CHECK_FAILED when open-level integrity fails', () => {
    const failed = wrapConnection(testDb.connection, {
      query: (sql, params) => {
        if (sql === 'PRAGMA quick_check') return [{ quick_check: 'corrupt' }];
        if (sql === 'PRAGMA integrity_check') return [{ integrity_check: 'corrupt' }];
        return testDb.connection.query(sql, params);
      },
    });
    const failure = requireDbFailure(expectErr(openAppDatabase(failed, { journalMode: 'memory' })));
    expect(failure.code).toBe(IncidentCode.DB_INTEGRITY_CHECK_FAILED);
    expect(failure.context.phase).toBe('integrity');
  });

  it('validates settings row presence and invariants on open', () => {
    const settings = expectOk(validateSettingsConnection(testDb.connection));
    expect(settings.themeMode).toBe('system');

    testDb.connection.exec('DELETE FROM app_settings');
    const missing = requireDbFailure(
      expectErr(openAppDatabase(testDb.connection, { journalMode: 'memory' })),
    );
    expect(missing.code).toBe(IncidentCode.DB_INTEGRITY_CHECK_FAILED);
    expect(missing.context).toMatchObject({ phase: 'integrity', reason: 'invalid_settings' });

    testDb.connection.exec(
      "INSERT INTO app_settings (id, theme_mode, reminder_enabled, reminder_hour, reminder_minute, created_at, updated_at) VALUES (1, 'system', 1, 21, 0, '2030-01-01T00:00:00.000Z', '2030-01-01T00:00:00.000Z')",
    );
    testDb.connection.exec(
      "UPDATE app_settings SET created_at = 'not-a-timestamp', updated_at = 'not-a-timestamp' WHERE id = 1",
    );
    const invalid = requireDbFailure(
      expectErr(openAppDatabase(testDb.connection, { journalMode: 'memory' })),
    );
    expect(invalid.code).toBe(IncidentCode.DB_INTEGRITY_CHECK_FAILED);
    expect(invalid.context.reason).toBe('invalid_settings');

    testDb.connection.exec('DROP TABLE app_settings');
    const dropped = requireDbFailure(expectErr(validateSettingsConnection(testDb.connection)));
    expect(dropped.code).toBe(IncidentCode.DB_INTEGRITY_CHECK_FAILED);
    expect(dropped.context.phase).toBe('integrity');
    expect(dropped.context.sqliteMessage).toContain('no such table');
  });

  it('maps pragma configuration failures to DB_OPEN_FAILED', async () => {
    const fresh = await createTestDatabase({ applyMigrations: false, foreignKeys: false });
    try {
      const execThrowing = wrapConnection(fresh.connection, {
        exec: (sql) => {
          if (sql === 'PRAGMA foreign_keys = ON') {
            throw new Error('database or disk is full');
          }
          fresh.connection.exec(sql);
        },
      });
      const openFailure = requireDbFailure(expectErr(openAppDatabase(execThrowing)));
      expect(openFailure.code).toBe(IncidentCode.DB_OPEN_FAILED);
      expect(openFailure.context).toMatchObject({ phase: 'open', reason: 'disk' });
      expect(openFailure.context.sqliteMessage).toBe('database or disk is full');

      const fkOff = wrapConnection(fresh.connection, {
        query: (sql, params) => {
          if (sql === 'PRAGMA foreign_keys') return [{ foreign_keys: 0 }];
          return fresh.connection.query(sql, params);
        },
      });
      expect(() => {
        applyConnectionPragmas(fkOff, { journalMode: 'memory' });
      }).toThrow(/foreign_keys/);
      const offFailure = requireDbFailure(expectErr(openAppDatabase(fkOff)));
      expect(offFailure.code).toBe(IncidentCode.DB_OPEN_FAILED);
      expect(offFailure.context.phase).toBe('open');

      const invalidTimeout = requireDbFailure(
        expectErr(openAppDatabase(fresh.connection, { busyTimeoutMs: -1 })),
      );
      expect(invalidTimeout.code).toBe(IncidentCode.DB_OPEN_FAILED);
      expect(invalidTimeout.context.phase).toBe('open');
    } finally {
      fresh.close();
    }
  });
});
