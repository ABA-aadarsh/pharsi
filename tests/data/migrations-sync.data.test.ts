import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { APP_MIGRATIONS } from '@/db/migrations';
import { splitMigrationStatements } from '@/db/database';
import { DRIZZLE_DIR, createTestDatabase, queryValues } from './helpers/sqljs-harness';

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

function readJournal(): Journal {
  const raw = fs.readFileSync(path.join(DRIZZLE_DIR, 'meta', '_journal.json'), 'utf8');
  return JSON.parse(raw) as Journal;
}

describe('runtime migration bundle sync', () => {
  it('matches drizzle/meta/_journal.json and every committed SQL file byte-for-byte', () => {
    const journal = readJournal();
    expect(journal.entries).toHaveLength(APP_MIGRATIONS.length);
    expect(APP_MIGRATIONS.length).toBeGreaterThan(0);

    journal.entries.forEach((entry, index) => {
      const migration = APP_MIGRATIONS[index];
      expect(migration).toBeDefined();
      if (migration === undefined) return;
      const sql = fs.readFileSync(path.join(DRIZZLE_DIR, `${entry.tag}.sql`), 'utf8');
      const hash = crypto.createHash('sha256').update(sql).digest('hex');
      expect(migration.tag).toBe(entry.tag);
      expect(migration.folderMillis).toBe(entry.when);
      expect(migration.hash).toBe(hash);
      expect(migration.sql).toBe(sql);
    });
  });

  it('applies the exact committed SQL files in order on an empty database and is safely rejected on raw re-apply', async () => {
    const testDb = await createTestDatabase({ applyMigrations: false, foreignKeys: false });
    try {
      const journal = readJournal();
      const connection = testDb.connection;
      await connection.exec('PRAGMA foreign_keys = ON');
      for (const entry of journal.entries) {
        const sql = fs.readFileSync(path.join(DRIZZLE_DIR, `${entry.tag}.sql`), 'utf8');
        const statements = splitMigrationStatements(sql);
        expect(statements.length).toBeGreaterThan(0);
        await connection.exec('BEGIN');
        for (const statement of statements) {
          await connection.exec(statement);
        }
        await connection.exec('COMMIT');
      }
      expect(queryValues(testDb.raw, 'PRAGMA user_version')[0]?.[0]).toBe(1);
      expect((await connection.query('SELECT COUNT(*) AS count FROM categories'))[0]?.count).toBe(
        19,
      );
      expect((await connection.query('SELECT COUNT(*) AS count FROM app_settings'))[0]?.count).toBe(
        1,
      );
      expect((await connection.query('SELECT COUNT(*) AS count FROM entries'))[0]?.count).toBe(0);
      expect(
        (await connection.query('SELECT COUNT(*) AS count FROM budget_versions'))[0]?.count,
      ).toBe(0);

      const firstSql = fs.readFileSync(
        path.join(DRIZZLE_DIR, `${journal.entries[0]?.tag ?? ''}.sql`),
        'utf8',
      );
      await expect(
        (async () => {
          for (const statement of splitMigrationStatements(firstSql)) {
            await connection.exec(statement);
          }
        })(),
      ).rejects.toThrow(/already exists/);
      expect(queryValues(testDb.raw, 'PRAGMA user_version')[0]?.[0]).toBe(1);
      expect((await connection.query('SELECT COUNT(*) AS count FROM categories'))[0]?.count).toBe(
        19,
      );
      const quickCheck = await testDb.connection.query('PRAGMA quick_check');
      expect(quickCheck[0]?.quick_check).toBe('ok');
    } finally {
      testDb.close();
    }
  });
});
