/**
 * Reusable sql.js + async Drizzle harness for data tests (testing spec §2,
 * §3.3). It applies the exact committed migration files from drizzle/ through
 * the production async migration pipeline and exposes the same Promise-based
 * raw connection contract the Phase 4 platform adapter implements.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import initSqlJs, { type Database, type SqlJsStatic, type SqlValue } from 'sql.js';
import {
  createAppDatabase,
  ensureSchemaVersion,
  type AppDatabase,
  type SqliteConnection,
  type SqliteValue,
} from '@/db/database';
import type { AppMigration } from '@/db/migrations';

export const DRIZZLE_DIR = path.join(process.cwd(), 'drizzle');

let sqlPromise: Promise<SqlJsStatic> | null = null;

export function loadSqlJs(): Promise<SqlJsStatic> {
  if (sqlPromise === null) {
    const requireFromProject = createRequire(path.join(process.cwd(), 'package.json'));
    const entry = requireFromProject.resolve('sql.js');
    const wasmPath = path.join(path.dirname(entry), 'sql-wasm.wasm');
    sqlPromise = initSqlJs({ locateFile: () => wasmPath });
  }
  return sqlPromise;
}

export interface QueryLog {
  readonly queries: string[];
  clear(): void;
}

interface JournalEntry {
  readonly idx: number;
  readonly tag: string;
  readonly when: number;
  readonly breakpoints: boolean;
}

interface Journal {
  readonly version: string;
  readonly dialect: string;
  readonly entries: readonly JournalEntry[];
}

/** Load the exact committed migration SQL files and journal metadata. */
export function loadCommittedMigrations(): readonly AppMigration[] {
  const journalRaw = fs.readFileSync(path.join(DRIZZLE_DIR, 'meta', '_journal.json'), 'utf8');
  const journal = JSON.parse(journalRaw) as Journal;
  return journal.entries.map((entry) => {
    const sql = fs.readFileSync(path.join(DRIZZLE_DIR, `${entry.tag}.sql`), 'utf8');
    return {
      tag: entry.tag,
      folderMillis: entry.when,
      hash: crypto.createHash('sha256').update(sql).digest('hex'),
      sql,
    };
  });
}

export function createSqlJsConnection(database: Database): SqliteConnection {
  return {
    exec(sql: string): Promise<void> {
      return Promise.resolve().then(() => {
        database.run(sql);
      });
    },
    run(sql: string, params: readonly SqliteValue[] = []): Promise<void> {
      return Promise.resolve().then(() => {
        const statement = database.prepare(sql);
        try {
          statement.run([...params]);
        } finally {
          statement.free();
        }
      });
    },
    query(
      sql: string,
      params: readonly SqliteValue[] = [],
    ): Promise<readonly Record<string, SqliteValue>[]> {
      return Promise.resolve().then(() => {
        const statement = database.prepare(sql);
        try {
          statement.bind([...params]);
          const rows: Record<string, SqliteValue>[] = [];
          while (statement.step()) {
            rows.push(statement.getAsObject());
          }
          return rows;
        } finally {
          statement.free();
        }
      });
    },
    close(): Promise<void> {
      return Promise.resolve().then(() => {
        database.close();
      });
    },
  };
}

export interface TestSqlJsDatabase {
  readonly raw: Database;
  readonly db: AppDatabase;
  readonly connection: SqliteConnection;
  readonly log: QueryLog;
  applyCommittedMigrations(): Promise<void>;
  close(): void;
}

export interface CreateTestDatabaseOptions {
  readonly applyMigrations?: boolean;
  readonly foreignKeys?: boolean;
}

export async function createTestDatabase(
  options: CreateTestDatabaseOptions = {},
): Promise<TestSqlJsDatabase> {
  const SQL = await loadSqlJs();
  const raw = new SQL.Database();
  const queries: string[] = [];
  const log: QueryLog = {
    queries,
    clear(): void {
      queries.length = 0;
    },
  };
  const baseConnection = createSqlJsConnection(raw);
  const connection: SqliteConnection = {
    async exec(sql: string): Promise<void> {
      queries.push(sql);
      await baseConnection.exec(sql);
    },
    async run(sql: string, params?: readonly SqliteValue[]): Promise<void> {
      queries.push(sql);
      await baseConnection.run(sql, params);
    },
    async query(
      sql: string,
      params?: readonly SqliteValue[],
    ): Promise<readonly Record<string, SqliteValue>[]> {
      queries.push(sql);
      return baseConnection.query(sql, params);
    },
    async close(): Promise<void> {
      await baseConnection.close();
    },
  };
  const db = createAppDatabase(connection);
  if (options.foreignKeys ?? true) {
    await connection.exec('PRAGMA foreign_keys = ON');
  }
  const committedMigrations = loadCommittedMigrations();
  const applyCommittedMigrations = async (): Promise<void> => {
    const result = await ensureSchemaVersion(connection, committedMigrations);
    if (!result.ok) {
      throw new Error(`Committed migration failed: ${result.error.code}`);
    }
  };
  if (options.applyMigrations ?? true) {
    await applyCommittedMigrations();
  }
  return {
    raw,
    db,
    connection,
    log,
    applyCommittedMigrations,
    close: () => {
      raw.close();
    },
  };
}

type ResultLike<T> =
  { readonly ok: true; readonly value: T } | { readonly ok: false; readonly error: unknown };

export async function expectOk<T>(result: ResultLike<T> | Promise<ResultLike<T>>): Promise<T> {
  const resolved = await result;
  if (!resolved.ok) {
    throw new Error(`Expected ok result but got error: ${JSON.stringify(resolved.error)}`);
  }
  return resolved.value;
}

export async function expectErr<E>(
  result:
    | { readonly ok: true; readonly value: unknown }
    | { readonly ok: false; readonly error: E }
    | Promise<
        { readonly ok: true; readonly value: unknown } | { readonly ok: false; readonly error: E }
      >,
): Promise<E> {
  const resolved = await result;
  if (resolved.ok) {
    throw new Error(`Expected error result but got value: ${JSON.stringify(resolved.value)}`);
  }
  return resolved.error;
}

/** Convert a sql.js query result scalar to a plain JS value array. */
export function queryValues(raw: Database, sql: string): SqlValue[][] {
  const result = raw.exec(sql);
  return result[0]?.values ?? [];
}
