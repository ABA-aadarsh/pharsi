import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { APP_MIGRATIONS } from '@/db/migrations';
import { splitMigrationStatements } from '@/db/database';
import {
  DRIZZLE_DIR,
  createTestDatabase,
  queryValues,
  type TestSqlJsDatabase,
} from './helpers/sqljs-harness';
import {
  BUDGET_UUID_1,
  BUDGET_UUID_2,
  ENTRY_UUID_1,
  FIXED_NOW,
  LATER_NOW,
  uuid,
} from './helpers/fixtures';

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

function readMigrationSql(tag: string): string {
  return fs.readFileSync(path.join(DRIZZLE_DIR, `${tag}.sql`), 'utf8');
}

async function applyMigrationSql(testDb: TestSqlJsDatabase, sql: string): Promise<void> {
  const statements = splitMigrationStatements(sql);
  expect(statements.length).toBeGreaterThan(0);
  await testDb.connection.exec('BEGIN');
  for (const statement of statements) {
    await testDb.connection.exec(statement);
  }
  await testDb.connection.exec('COMMIT');
}

describe('runtime migration bundle sync', () => {
  it('matches drizzle/meta/_journal.json and every committed SQL file byte-for-byte', () => {
    const journal = readJournal();
    expect(journal.entries.map((entry) => entry.tag)).toEqual([
      '0000_init',
      '0001_capture_settings',
    ]);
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
        await applyMigrationSql(testDb, readMigrationSql(entry.tag));
      }
      expect(queryValues(testDb.raw, 'PRAGMA user_version')[0]?.[0]).toBe(2);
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
      expect(
        (await connection.query('SELECT COUNT(*) AS count FROM capture_sources'))[0]?.count,
      ).toBe(0);

      const firstSql = readMigrationSql(journal.entries[0]?.tag ?? '');
      await expect(
        (async () => {
          for (const statement of splitMigrationStatements(firstSql)) {
            await connection.exec(statement);
          }
        })(),
      ).rejects.toThrow(/already exists/);
      expect(queryValues(testDb.raw, 'PRAGMA user_version')[0]?.[0]).toBe(2);
      expect((await connection.query('SELECT COUNT(*) AS count FROM categories'))[0]?.count).toBe(
        19,
      );

      const secondSql = readMigrationSql(journal.entries[1]?.tag ?? '');
      await expect(
        (async () => {
          for (const statement of splitMigrationStatements(secondSql)) {
            await connection.exec(statement);
          }
        })(),
      ).rejects.toThrow(/already exists/);
      expect(queryValues(testDb.raw, 'PRAGMA user_version')[0]?.[0]).toBe(2);

      const quickCheck = await testDb.connection.query('PRAGMA quick_check');
      expect(quickCheck[0]?.quick_check).toBe('ok');
    } finally {
      testDb.close();
    }
  });

  it('upgrades a v1 database with data to v2 without changing existing rows', async () => {
    const testDb = await createTestDatabase({ applyMigrations: false, foreignKeys: false });
    try {
      const journal = readJournal();
      const initEntry = journal.entries[0];
      const upgradeEntry = journal.entries[1];
      expect(initEntry?.tag).toBe('0000_init');
      expect(upgradeEntry?.tag).toBe('0001_capture_settings');
      if (initEntry === undefined || upgradeEntry === undefined) return;
      await testDb.connection.exec('PRAGMA foreign_keys = ON');
      await applyMigrationSql(testDb, readMigrationSql(initEntry.tag));
      expect(queryValues(testDb.raw, 'PRAGMA user_version')[0]?.[0]).toBe(1);

      const customCategoryId = uuid(500);
      await testDb.connection.run(
        `UPDATE app_settings
            SET theme_mode = ?, reminder_enabled = ?, reminder_hour = ?, reminder_minute = ?,
                onboarding_completed_at = ?, tracking_started_on = ?, last_backup_at = ?,
                last_backup_file_name = ?, updated_at = ?
          WHERE id = 1`,
        [
          'dark',
          0,
          8,
          30,
          FIXED_NOW,
          '2026-12-01',
          FIXED_NOW,
          'pharsi-backup-2026-12-20.json',
          LATER_NOW,
        ],
      );
      await testDb.connection.run(
        `INSERT INTO categories
          (id, kind, name, name_key, icon_key, color_key, sort_order, is_archived, archived_at, created_on, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          customCategoryId,
          'expense',
          'Custom',
          'custom',
          'coffee',
          'brown',
          20,
          0,
          null,
          '2026-12-17',
          FIXED_NOW,
          LATER_NOW,
        ],
      );
      await testDb.connection.run(
        `INSERT INTO entries
          (id, kind, amount_minor, category_id, note, occurred_on, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          ENTRY_UUID_1,
          'expense',
          25000,
          customCategoryId,
          'Lunch',
          '2026-12-17',
          FIXED_NOW,
          LATER_NOW,
        ],
      );
      await testDb.connection.run(
        `INSERT INTO budget_versions
          (id, target_key, scope, category_id, effective_from_month, amount_minor, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        [BUDGET_UUID_1, 'overall', 'overall', null, 202612, 500000, FIXED_NOW, LATER_NOW],
      );
      await testDb.connection.run(
        `INSERT INTO budget_versions
          (id, target_key, scope, category_id, effective_from_month, amount_minor, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          BUDGET_UUID_2,
          customCategoryId,
          'category',
          customCategoryId,
          202611,
          100000,
          FIXED_NOW,
          LATER_NOW,
        ],
      );

      const priorTables = ['app_settings', 'categories', 'entries', 'budget_versions'] as const;
      const snapshotRows = async (): Promise<Readonly<Record<string, string>>> => {
        const rowsByTable: Record<string, string> = {};
        for (const table of priorTables) {
          const rows = await testDb.connection.query(`SELECT * FROM ${table} ORDER BY id`);
          rowsByTable[table] = JSON.stringify(rows);
        }
        return rowsByTable;
      };
      const before = await snapshotRows();
      expect(JSON.parse(before.categories ?? '[]')).toHaveLength(20);
      expect(JSON.parse(before.entries ?? '[]')).toHaveLength(1);
      expect(JSON.parse(before.budget_versions ?? '[]')).toHaveLength(2);

      await applyMigrationSql(testDb, readMigrationSql(upgradeEntry.tag));

      expect(queryValues(testDb.raw, 'PRAGMA user_version')[0]?.[0]).toBe(2);
      const after = await snapshotRows();
      expect(after).toEqual(before);
      expect(JSON.stringify(after)).toBe(JSON.stringify(before));

      const captureTable = await testDb.connection.query(
        "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'capture_sources'",
      );
      expect(captureTable).toHaveLength(1);
      expect(
        (await testDb.connection.query('SELECT COUNT(*) AS count FROM capture_sources'))[0]?.count,
      ).toBe(0);
      const quickCheck = await testDb.connection.query('PRAGMA quick_check');
      expect(quickCheck[0]?.quick_check).toBe('ok');
    } finally {
      testDb.close();
    }
  });
});
