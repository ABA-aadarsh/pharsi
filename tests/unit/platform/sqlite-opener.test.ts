import type { SQLiteDatabase } from 'expo-sqlite';
import { IncidentCode } from '@/domain/errors';
import { DATABASE_PATHS, stagingDatabasePath, type SqliteConnection } from '@/platform/contracts';
import {
  applySqlitePragmas,
  createSqliteConnection,
  createSqliteOpener,
} from '@/platform/sqlite-opener';
import {
  createFakeSqliteConnection,
  createMemoryFileStore,
  type MemoryAppFileStore,
} from '@/testing/platform-fakes';

interface FakeExpoDatabase {
  readonly calls: { readonly method: string; readonly args: readonly unknown[] }[];
  readonly syncCalls: string[];
  rows: readonly Record<string, unknown>[];
  mode: string;
  failOnExec: string | null;
  failOnClose: boolean;
  execAsync(sql: string): Promise<void>;
  runAsync(
    sql: string,
    params: readonly unknown[],
  ): Promise<{ lastInsertRowId: number; changes: number }>;
  getAllAsync(sql: string, params: readonly unknown[]): Promise<unknown[]>;
  closeAsync(): Promise<void>;
  execSync(sql: string): void;
  runSync(sql: string): void;
  getAllSync(sql: string): unknown[];
  closeSync(): void;
}

function createFakeExpoDatabase(): FakeExpoDatabase {
  const db: FakeExpoDatabase = {
    calls: [],
    syncCalls: [],
    rows: [],
    mode: 'delete',
    failOnExec: null,
    failOnClose: false,

    execAsync(sql: string): Promise<void> {
      db.calls.push({ method: 'execAsync', args: [sql] });
      if (db.failOnExec !== null && sql.includes(db.failOnExec)) {
        return Promise.reject(
          Object.assign(new Error('exec failed /data/SECRET.db'), { code: 'EIO' }),
        );
      }
      if (sql.startsWith('PRAGMA journal_mode = ')) {
        db.mode = sql.toLowerCase().includes('wal') ? 'wal' : 'delete';
      }
      return Promise.resolve();
    },

    runAsync(
      sql: string,
      params: readonly unknown[],
    ): Promise<{ lastInsertRowId: number; changes: number }> {
      db.calls.push({ method: 'runAsync', args: [sql, params] });
      return Promise.resolve({ lastInsertRowId: 1, changes: 1 });
    },

    getAllAsync(sql: string, params: readonly unknown[]): Promise<unknown[]> {
      db.calls.push({ method: 'getAllAsync', args: [sql, params] });
      if (sql === 'PRAGMA foreign_keys') return Promise.resolve([{ foreign_keys: 1 }]);
      if (sql === 'PRAGMA journal_mode') return Promise.resolve([{ journal_mode: db.mode }]);
      if (sql === 'PRAGMA wal_checkpoint(TRUNCATE)') {
        return Promise.resolve([{ busy: 0, log: 1, checkpointed: 1 }]);
      }
      return Promise.resolve([...db.rows]);
    },

    closeAsync(): Promise<void> {
      db.calls.push({ method: 'closeAsync', args: [] });
      if (db.failOnClose) return Promise.reject(new Error('close failed'));
      return Promise.resolve();
    },

    execSync(sql: string): void {
      db.syncCalls.push(`execSync:${sql}`);
      throw new Error('sync expo-sqlite API must not be called');
    },

    runSync(sql: string): void {
      db.syncCalls.push(`runSync:${sql}`);
      throw new Error('sync expo-sqlite API must not be called');
    },

    getAllSync(sql: string): unknown[] {
      db.syncCalls.push(`getAllSync:${sql}`);
      throw new Error('sync expo-sqlite API must not be called');
    },

    closeSync(): void {
      db.syncCalls.push('closeSync');
      throw new Error('sync expo-sqlite API must not be called');
    },
  };
  return db;
}

const mockOpenDatabaseAsync = jest.fn<
  Promise<FakeExpoDatabase>,
  [databaseName: string, options?: unknown, directory?: string]
>();

jest.mock('expo-sqlite', () => ({
  openDatabaseAsync: (databaseName: string, options?: unknown, directory?: string) =>
    mockOpenDatabaseAsync(databaseName, options, directory),
}));

function expectedPragmaSql(mode: 'WAL' | 'DELETE'): string[] {
  return [
    'PRAGMA foreign_keys = ON',
    'PRAGMA busy_timeout = 5000',
    `PRAGMA journal_mode = ${mode}`,
    'PRAGMA synchronous = NORMAL',
  ];
}

function asSqliteDatabase(database: FakeExpoDatabase): SQLiteDatabase {
  return database as unknown as SQLiteDatabase;
}

describe('SQLite opener adapter', () => {
  let database: FakeExpoDatabase;

  beforeEach(() => {
    database = createFakeExpoDatabase();
    mockOpenDatabaseAsync.mockReset();
    mockOpenDatabaseAsync.mockResolvedValue(database);
  });

  it('exposes the live and staging database paths in the document/database directory', () => {
    const opener = createSqliteOpener();
    expect(opener.paths).toBe(DATABASE_PATHS);
    expect(opener.paths.directory).toEqual({ root: 'document', segments: ['database'] });
    expect(opener.paths.live).toEqual({ root: 'document', segments: ['database', 'pharsi.db'] });
    expect(stagingDatabasePath('abc')).toEqual({
      root: 'document',
      segments: ['database', 'pharsi.restore.abc.db'],
    });
  });

  it('opens the live database with async APIs, useNewConnection, WAL, and PRAGMAs', async () => {
    const fileStore = createMemoryFileStore();
    const opener = createSqliteOpener({ fileStore });

    const result = await opener.openLive();
    expect(result.ok).toBe(true);
    expect(mockOpenDatabaseAsync).toHaveBeenCalledWith(
      'pharsi.db',
      { useNewConnection: true },
      'file:///fake/document/database',
    );
    expect(fileStore.operations).toContain('ensureDirectory:document/database');

    const execSql = database.calls
      .filter((call) => call.method === 'execAsync')
      .map((call) => call.args[0]);
    expect(execSql).toEqual(expectedPragmaSql('WAL'));
    expect(
      database.calls.filter((call) => call.method === 'getAllAsync').map((call) => call.args[0]),
    ).toEqual(['PRAGMA foreign_keys', 'PRAGMA journal_mode']);
    expect(database.syncCalls).toEqual([]);

    if (result.ok) {
      expect(result.value.file).toEqual(DATABASE_PATHS.live);
      expect(result.value.journalMode).toBe('wal');
      expect(result.value.staging).toBe(false);
    }
  });

  it('opens a fresh staging database with DELETE journal mode and a unique restore name', async () => {
    const fileStore = createMemoryFileStore();
    const opener = createSqliteOpener({ fileStore, newId: () => 'stage-uuid' });

    const result = await opener.openStaging();
    expect(result.ok).toBe(true);
    expect(mockOpenDatabaseAsync).toHaveBeenCalledWith(
      'pharsi.restore.stage-uuid.db',
      { useNewConnection: true },
      'file:///fake/document/database',
    );
    const execSql = database.calls
      .filter((call) => call.method === 'execAsync')
      .map((call) => call.args[0]);
    expect(execSql).toEqual(expectedPragmaSql('DELETE'));
    expect(database.syncCalls).toEqual([]);
    if (result.ok) {
      expect(result.value.file).toEqual({
        root: 'document',
        segments: ['database', 'pharsi.restore.stage-uuid.db'],
      });
      expect(result.value.journalMode).toBe('delete');
      expect(result.value.staging).toBe(true);
    }
  });

  it('maps an open rejection to DB_OPEN_FAILED with safe context and no raw path', async () => {
    mockOpenDatabaseAsync.mockRejectedValue(
      Object.assign(new Error('unable to open database file /data/SECRET.db'), { code: 14 }),
    );
    const opener = createSqliteOpener({ fileStore: createMemoryFileStore() });

    const result = await opener.openLive();
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error).toMatchObject({
      kind: 'platform_failure',
      code: IncidentCode.DB_OPEN_FAILED,
      context: { phase: 'open', sqliteCode: 14 },
    });
    expect(JSON.stringify(result)).not.toContain('SECRET.db');
  });

  it('maps a staging open rejection to RESTORE_STAGING_FAILED', async () => {
    mockOpenDatabaseAsync.mockRejectedValue(new Error('could not open staging'));
    const opener = createSqliteOpener({
      fileStore: createMemoryFileStore(),
      newId: () => 'stage-fail',
    });
    const result = await opener.openStaging();
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error).toMatchObject({
        kind: 'platform_failure',
        code: IncidentCode.RESTORE_STAGING_FAILED,
        context: { phase: 'stage' },
      });
    }
  });

  it('closes the native database when a PRAGMA fails and reports a safe failure', async () => {
    database.failOnExec = 'PRAGMA journal_mode';
    const opener = createSqliteOpener({ fileStore: createMemoryFileStore() });
    const result = await opener.openLive();
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error).toMatchObject({
        kind: 'platform_failure',
        code: IncidentCode.DB_OPEN_FAILED,
        context: { phase: 'open', systemErrorCode: 'EIO' },
      });
      expect(JSON.stringify(result)).not.toContain('SECRET.db');
    }
    expect(database.calls.some((call) => call.method === 'closeAsync')).toBe(true);
  });

  it('fails open when PRAGMA checks return unexpected values', async () => {
    const originalGetAll = database.getAllAsync.bind(database);
    database.getAllAsync = (sql: string, params: readonly unknown[]) => {
      if (sql === 'PRAGMA foreign_keys') return Promise.resolve([{ foreign_keys: 0 }]);
      return originalGetAll(sql, params);
    };
    const opener = createSqliteOpener({ fileStore: createMemoryFileStore() });
    const result = await opener.openLive();
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error).toMatchObject({ code: IncidentCode.DB_OPEN_FAILED });
    }
  });

  it('wraps the async expo database connection without calling sync APIs', async () => {
    database.rows = [{ s: 'text', n: 5, z: null, b: true, bytes: new Uint8Array([1, 2]) }];
    const connection = createSqliteConnection(asSqliteDatabase(database));
    await connection.exec('PRAGMA foreign_keys = ON');
    await connection.run('INSERT INTO t (a) VALUES (?)', ['x', 2, null]);
    const rows = await connection.query('SELECT * FROM t WHERE a = ?', ['x']);
    await connection.close();

    expect(rows).toEqual([{ s: 'text', n: 5, z: null, b: 1, bytes: new Uint8Array([1, 2]) }]);
    expect(database.calls).toEqual([
      { method: 'execAsync', args: ['PRAGMA foreign_keys = ON'] },
      { method: 'runAsync', args: ['INSERT INTO t (a) VALUES (?)', ['x', 2, null]] },
      { method: 'getAllAsync', args: ['SELECT * FROM t WHERE a = ?', ['x']] },
      { method: 'closeAsync', args: [] },
    ]);
    expect(database.syncCalls).toEqual([]);
  });

  it('rejects unsupported query result values via the raw connection', async () => {
    database.rows = [{ bad: { nested: true } }];
    const connection = createSqliteConnection(asSqliteDatabase(database));
    await expect(connection.query('SELECT 1')).rejects.toThrow('Unsupported SQLite result value');
  });

  it('checkpoints with WAL TRUNCATE, verifies busy=0, and maps failures safely', async () => {
    const connection = createFakeSqliteConnection();
    connection.rows = [{ busy: 0, log: 2, checkpointed: 2 }];
    const opener = createSqliteOpener({ fileStore: createMemoryFileStore() });
    expect(await opener.checkpoint(connection)).toEqual({ ok: true, value: undefined });
    expect(connection.queryCalls).toEqual([{ sql: 'PRAGMA wal_checkpoint(TRUNCATE)', params: [] }]);

    connection.rows = [{ busy: 1, log: 2, checkpointed: 0 }];
    const busy = await opener.checkpoint(connection);
    expect(busy).toMatchObject({
      ok: false,
      error: {
        kind: 'platform_failure',
        code: IncidentCode.RESTORE_SWAP_FAILED,
        context: { phase: 'checkpoint', reason: 'unavailable' },
        retryable: true,
      },
    });

    connection.failNext('query', new Error('checkpoint failed /secret'));
    const failed = await opener.checkpoint(connection);
    expect(failed).toMatchObject({
      ok: false,
      error: { code: IncidentCode.RESTORE_SWAP_FAILED, context: { phase: 'checkpoint' } },
    });
    expect(JSON.stringify(failed)).not.toContain('/secret');
  });

  it('closes an opened database and maps close failures to RESTORE_SWAP_FAILED', async () => {
    const fileStore = createMemoryFileStore();
    const opener = createSqliteOpener({ fileStore });
    const opened = await opener.openLive();
    expect(opened.ok).toBe(true);
    if (!opened.ok) return;
    expect(await opener.close(opened.value)).toEqual({ ok: true, value: undefined });
    expect(database.calls.some((call) => call.method === 'closeAsync')).toBe(true);

    database.failOnClose = true;
    const failed = await opener.close(opened.value);
    expect(failed).toMatchObject({
      ok: false,
      error: {
        kind: 'platform_failure',
        code: IncidentCode.RESTORE_SWAP_FAILED,
        context: { phase: 'checkpoint', step: 'close_live' },
      },
    });
    expect(JSON.stringify(failed)).not.toContain('close failed');
  });

  it('removes a database file with its -wal, -shm, and -journal sidecars', async () => {
    const fileStore = createMemoryFileStore();
    const opener = createSqliteOpener({ fileStore });
    const file = stagingDatabasePath('cleanup');
    for (const suffix of ['', '-wal', '-shm', '-journal']) {
      await fileStore.writeText(
        {
          root: file.root,
          segments: [
            ...file.segments.slice(0, -1),
            `${file.segments[file.segments.length - 1] ?? ''}${suffix}`,
          ],
        },
        'x',
      );
    }
    expect(await opener.removeDatabaseFile(file)).toEqual({ ok: true, value: undefined });
    for (const suffix of ['', '-wal', '-shm', '-journal']) {
      const target = {
        root: file.root,
        segments: [
          ...file.segments.slice(0, -1),
          `${file.segments[file.segments.length - 1] ?? ''}${suffix}`,
        ],
      };
      expect(await fileStore.exists(target)).toEqual({ ok: true, value: false });
    }
    // Removing an already-missing file succeeds.
    expect(await opener.removeDatabaseFile(file)).toEqual({ ok: true, value: undefined });
  });

  it('recodes file-store failures during cleanup and swap helpers', async () => {
    const fileStore: MemoryAppFileStore = createMemoryFileStore();
    const opener = createSqliteOpener({ fileStore });
    const file = DATABASE_PATHS.live;

    fileStore.failNext('delete', { reason: 'permission' });
    const cleanup = await opener.removeDatabaseFile(file);
    expect(cleanup).toMatchObject({
      ok: false,
      error: {
        kind: 'platform_failure',
        code: IncidentCode.RESTORE_STAGING_FAILED,
        context: { phase: 'cleanup', reason: 'permission' },
      },
    });

    fileStore.failNext('move', { reason: 'os_error' });
    const swap = await opener.moveDatabaseFile(DATABASE_PATHS.live, DATABASE_PATHS.old);
    expect(swap).toMatchObject({
      ok: false,
      error: {
        kind: 'platform_failure',
        code: IncidentCode.RESTORE_SWAP_FAILED,
        context: { phase: 'swap' },
      },
    });

    await fileStore.writeText(DATABASE_PATHS.old, 'old-db');
    await fileStore.writeText(DATABASE_PATHS.live, 'new-db');
    expect(await opener.moveDatabaseFile(DATABASE_PATHS.live, DATABASE_PATHS.old)).toEqual({
      ok: true,
      value: undefined,
    });
    expect(await fileStore.readText(DATABASE_PATHS.old)).toEqual({ ok: true, value: 'new-db' });
  });

  it('rejects invalid open paths before calling expo-sqlite', async () => {
    const badStore = createMemoryFileStore();
    badStore.ensureDirectory = () =>
      Promise.resolve({
        ok: false,
        error: {
          kind: 'platform_failure',
          code: IncidentCode.UNEXPECTED_ERROR,
          summary: 'An unexpected error occurred during an operation.',
          context: { phase: 'write', reason: 'unknown' },
          retryable: false,
        },
      });
    const opener = createSqliteOpener({ fileStore: badStore });
    const result = await opener.openLive();
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error).toMatchObject({
        code: IncidentCode.DB_OPEN_FAILED,
        context: { phase: 'open' },
      });
    }
    expect(mockOpenDatabaseAsync).not.toHaveBeenCalled();
  });

  it('applies pragmas directly on any SqliteConnection', async () => {
    const execCalls: string[] = [];
    const wrapped: SqliteConnection = {
      exec: (sql) => {
        execCalls.push(sql);
        return Promise.resolve();
      },
      run: () => Promise.resolve(),
      query: (sql) => {
        if (sql === 'PRAGMA foreign_keys') return Promise.resolve([{ foreign_keys: 1 }]);
        if (sql === 'PRAGMA journal_mode') return Promise.resolve([{ journal_mode: 'wal' }]);
        return Promise.resolve([]);
      },
      close: () => Promise.resolve(),
    };
    await applySqlitePragmas(wrapped, { journalMode: 'wal', busyTimeoutMs: 5000 });
    expect(execCalls).toEqual(expectedPragmaSql('WAL'));
  });
});
