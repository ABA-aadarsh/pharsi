/**
 * Reusable sql.js + Drizzle harness for data tests (testing spec §2, §3.3).
 * It applies the exact committed migration files from drizzle/ through
 * Drizzle's SQL.js migrator and exposes the same raw connection contract the
 * Phase 4 platform adapter implements.
 */
import path from 'node:path';
import { createRequire } from 'node:module';
import initSqlJs, { type Database, type SqlJsStatic, type SqlValue } from 'sql.js';
import { drizzle, type SQLJsDatabase } from 'drizzle-orm/sql-js';
import { migrate } from 'drizzle-orm/sql-js/migrator';
import * as schema from '@/db/schema';
import type { SqliteConnection, SqliteValue } from '@/db/database';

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

export function createSqlJsConnection(database: Database): SqliteConnection {
  return {
    exec(sql: string): void {
      database.run(sql);
    },
    run(sql: string, params: readonly SqliteValue[] = []): void {
      const statement = database.prepare(sql);
      try {
        statement.run([...params]);
      } finally {
        statement.free();
      }
    },
    query(
      sql: string,
      params: readonly SqliteValue[] = [],
    ): readonly Record<string, SqliteValue>[] {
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
    },
    close(): void {
      database.close();
    },
  };
}

export interface TestSqlJsDatabase {
  readonly raw: Database;
  readonly db: SQLJsDatabase<typeof schema>;
  readonly connection: SqliteConnection;
  readonly log: QueryLog;
  applyCommittedMigrations(): void;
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
  const db = drizzle(raw, {
    schema,
    logger: {
      logQuery(query: string, _params: unknown[]): void {
        queries.push(query);
      },
    },
  });
  const connection = createSqlJsConnection(raw);
  if (options.foreignKeys ?? true) {
    raw.run('PRAGMA foreign_keys = ON');
  }
  const applyCommittedMigrations = (): void => {
    migrate(db, { migrationsFolder: DRIZZLE_DIR });
  };
  if (options.applyMigrations ?? true) {
    applyCommittedMigrations();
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

export function expectOk<T>(
  result:
    { readonly ok: true; readonly value: T } | { readonly ok: false; readonly error: unknown },
): T {
  if (!result.ok) {
    throw new Error(`Expected ok result but got error: ${JSON.stringify(result.error)}`);
  }
  return result.value;
}

export function expectErr<E>(
  result:
    { readonly ok: true; readonly value: unknown } | { readonly ok: false; readonly error: E },
): E {
  if (result.ok) {
    throw new Error(`Expected error result but got value: ${JSON.stringify(result.value)}`);
  }
  return result.error;
}

/** Convert a sql.js query result scalar to a plain JS value array. */
export function queryValues(raw: Database, sql: string): SqlValue[][] {
  const result = raw.exec(sql);
  return result[0]?.values ?? [];
}
