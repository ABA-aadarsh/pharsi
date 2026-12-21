import { PRESET_CATEGORIES } from '@/domain/categories';
import { MAX_AMOUNT_MINOR } from '@/domain/money';
import { categories as categoriesTable } from '@/db/schema';
import {
  createTestDatabase,
  expectOk,
  queryValues,
  type TestSqlJsDatabase,
} from './helpers/sqljs-harness';
import {
  BUDGET_UUID_1,
  BUDGET_UUID_2,
  ENTRY_UUID_1,
  FIXED_NOW,
  LATER_NOW,
  PRESET_FOOD,
  uuid,
} from './helpers/fixtures';
import { listBudgetVersionsForExport } from '@/db/repositories/budgets-repo';

let testDb: TestSqlJsDatabase;

beforeEach(async () => {
  testDb = await createTestDatabase();
});

afterEach(() => {
  testDb.close();
});

async function run(sql: string, params: readonly (string | number | null)[] = []): Promise<void> {
  await testDb.connection.run(sql, params);
}

async function expectFailure(
  sql: string,
  params: readonly (string | number | null)[] = [],
): Promise<void> {
  await expect(run(sql, params)).rejects.toThrow(
    /CHECK constraint failed|UNIQUE constraint failed|FOREIGN KEY constraint failed|NOT NULL constraint failed|table .* already exists/,
  );
}

async function insertCategory(
  overrides: Record<string, string | number | null> = {},
): Promise<void> {
  const values = {
    id: uuid(500),
    kind: 'expense',
    name: 'Custom',
    name_key: 'custom',
    icon_key: 'coffee',
    color_key: 'brown',
    sort_order: 20,
    is_archived: 0,
    archived_at: null,
    created_on: '2026-12-17',
    created_at: FIXED_NOW,
    updated_at: FIXED_NOW,
    ...overrides,
  };
  await run(
    `INSERT INTO categories
      (id, kind, name, name_key, icon_key, color_key, sort_order, is_archived, archived_at, created_on, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      values.id,
      values.kind,
      values.name,
      values.name_key,
      values.icon_key,
      values.color_key,
      values.sort_order,
      values.is_archived,
      values.archived_at,
      values.created_on,
      values.created_at,
      values.updated_at,
    ],
  );
}

async function insertEntry(overrides: Record<string, string | number | null> = {}): Promise<void> {
  const values = {
    id: ENTRY_UUID_1,
    kind: 'expense',
    amount_minor: 25000,
    category_id: PRESET_FOOD,
    note: null,
    occurred_on: '2026-12-17',
    created_at: FIXED_NOW,
    updated_at: FIXED_NOW,
    ...overrides,
  };
  await run(
    `INSERT INTO entries
      (id, kind, amount_minor, category_id, note, occurred_on, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      values.id,
      values.kind,
      values.amount_minor,
      values.category_id,
      values.note,
      values.occurred_on,
      values.created_at,
      values.updated_at,
    ],
  );
}

async function insertBudget(overrides: Record<string, string | number | null> = {}): Promise<void> {
  const values = {
    id: BUDGET_UUID_1,
    target_key: 'overall',
    scope: 'overall',
    category_id: null,
    effective_from_month: 202612,
    amount_minor: 500000,
    created_at: FIXED_NOW,
    updated_at: FIXED_NOW,
    ...overrides,
  };
  await run(
    `INSERT INTO budget_versions
      (id, target_key, scope, category_id, effective_from_month, amount_minor, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      values.id,
      values.target_key,
      values.scope,
      values.category_id,
      values.effective_from_month,
      values.amount_minor,
      values.created_at,
      values.updated_at,
    ],
  );
}

describe('schema smoke', () => {
  it('creates all tables, indexes, foreign keys, and checks', async () => {
    const objects = await testDb.connection.query(
      "SELECT type, name, sql FROM sqlite_master WHERE name NOT LIKE 'sqlite_%'",
    );
    const tableNames = objects
      .filter((row) => row.type === 'table')
      .map((row) => row.name)
      .sort();
    expect(tableNames).toEqual(
      [
        '__drizzle_migrations',
        'app_settings',
        'budget_versions',
        'capture_sources',
        'categories',
        'entries',
      ].sort(),
    );

    const indexNames = objects
      .filter((row) => row.type === 'index' && row.name !== '__drizzle_migrations')
      .map((row) => row.name)
      .sort();
    expect(indexNames).toEqual(
      [
        'budget_versions_category_idx',
        'budget_versions_target_month_uq',
        'categories_active_name_uq',
        'categories_kind_id_uq',
        'categories_list_idx',
        'entries_category_occurred_idx',
        'entries_created_idx',
        'entries_kind_occurred_idx',
        'entries_occurred_idx',
      ].sort(),
    );

    const sqlByName = new Map(objects.map((row) => [String(row.name), String(row.sql)]));
    const activeNameIndex = sqlByName.get('categories_active_name_uq') ?? '';
    expect(activeNameIndex).toContain('UNIQUE');
    expect(activeNameIndex).toContain('WHERE is_archived = 0');
    const schemaSql = [...sqlByName.entries()]
      .filter(([name]) =>
        ['app_settings', 'capture_sources', 'categories', 'entries', 'budget_versions'].includes(
          name,
        ),
      )
      .map(([, sql]) => sql)
      .join('\n');
    for (const fragment of [
      'CHECK',
      'FOREIGN KEY',
      'length(name) BETWEEN 1 AND 30',
      'length(name_key) BETWEEN 1 AND 60',
      'created_on GLOB',
      'occurred_on GLOB',
      'effective_from_month BETWEEN 200001 AND 999912',
      'length(package_name) BETWEEN 3 AND 255',
      "package_name NOT GLOB '*[^A-Za-z0-9_.]*'",
      "package_name LIKE '%.%'",
      "package_name <> 'com.pharsi.app'",
    ]) {
      expect(schemaSql).toContain(fragment);
    }

    const entryFks = await testDb.connection.query('PRAGMA foreign_key_list(entries)');
    expect(entryFks).toHaveLength(2);
    const fkPairs = entryFks
      .map((row) => `${String(row.from)}->${String(row.table)}.${String(row.to)}`)
      .sort();
    expect(fkPairs).toEqual(['category_id->categories.id', 'kind->categories.kind']);
    for (const fk of entryFks) {
      expect(fk.on_update).toBe('RESTRICT');
      expect(fk.on_delete).toBe('RESTRICT');
    }
    const budgetFks = await testDb.connection.query('PRAGMA foreign_key_list(budget_versions)');
    expect(budgetFks).toHaveLength(1);
    expect(budgetFks[0]?.table).toBe('categories');
    expect(budgetFks[0]?.on_delete).toBe('RESTRICT');
  });

  it('seeds settings, 19 presets, timestamps, and user_version = 2', async () => {
    const beforeMs = Date.now();
    const fresh = await createTestDatabase();
    try {
      const afterMs = Date.now();
      const settingsRows = await fresh.connection.query('SELECT * FROM app_settings');
      expect(settingsRows).toHaveLength(1);
      const settings = settingsRows[0];
      expect(settings?.id).toBe(1);
      expect(settings?.theme_mode).toBe('system');
      expect(settings?.reminder_enabled).toBe(1);
      expect(settings?.reminder_hour).toBe(21);
      expect(settings?.reminder_minute).toBe(0);
      expect(settings?.onboarding_completed_at).toBeNull();
      expect(settings?.tracking_started_on).toBeNull();
      expect(settings?.last_backup_at).toBeNull();
      expect(settings?.last_backup_file_name).toBeNull();

      const sqlNow = (
        await fresh.connection.query(
          "SELECT strftime('%Y-%m-%dT%H:%M:%fZ','now') AS now_utc, date('now','localtime') AS today_local",
        )
      )[0];
      const createdAt = String(settings?.created_at);
      const updatedAt = String(settings?.updated_at);
      expect(createdAt).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
      expect(updatedAt).toBe(createdAt);
      const createdMs = Date.parse(createdAt);
      expect(createdMs).toBeGreaterThanOrEqual(beforeMs - 2000);
      expect(createdMs).toBeLessThanOrEqual(afterMs + 2000);
      expect(sqlNow?.now_utc).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);

      const categoryRows = await fresh.db.select().from(categoriesTable).all();
      expect(categoryRows).toHaveLength(19);
      expect(categoryRows.filter((row) => row.kind === 'expense')).toHaveLength(13);
      expect(categoryRows.filter((row) => row.kind === 'income')).toHaveLength(6);

      const byId = new Map(categoryRows.map((row) => [row.id, row]));
      for (const preset of PRESET_CATEGORIES) {
        const row = byId.get(preset.id);
        expect(row).toMatchObject({
          id: preset.id,
          kind: preset.kind,
          name: preset.name,
          nameKey: preset.nameKey,
          iconKey: preset.iconKey,
          colorKey: preset.colorKey,
          sortOrder: preset.sortOrder,
          isArchived: false,
          archivedAt: null,
          createdOn: String(sqlNow?.today_local),
        });
        expect(row?.createdOn).toMatch(/^\d{4}-\d{2}-\d{2}$/);
        expect(row?.createdAt).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
        expect(row?.updatedAt).toBe(row?.createdAt);
      }

      expect(queryValues(fresh.raw, 'PRAGMA user_version')[0]?.[0]).toBe(2);
      expect(
        (await fresh.connection.query('SELECT COUNT(*) AS count FROM capture_sources'))[0]?.count,
      ).toBe(0);
      const ledger = await fresh.connection.query(
        'SELECT hash, created_at FROM __drizzle_migrations',
      );
      expect(ledger).toHaveLength(2);
      for (const row of ledger) {
        expect(typeof row.hash).toBe('string');
      }
    } finally {
      fresh.close();
    }
  });

  it('re-running the Drizzle migrator is a no-op and leaves seeded data intact', async () => {
    const before = (await testDb.connection.query('SELECT COUNT(*) AS count FROM categories'))[0]
      ?.count;
    const ledgerBefore = (
      await testDb.connection.query('SELECT COUNT(*) AS count FROM __drizzle_migrations')
    )[0]?.count;
    await testDb.applyCommittedMigrations();
    expect(
      (await testDb.connection.query('SELECT COUNT(*) AS count FROM categories'))[0]?.count,
    ).toBe(before);
    expect(
      (await testDb.connection.query('SELECT COUNT(*) AS count FROM __drizzle_migrations'))[0]
        ?.count,
    ).toBe(ledgerBefore);
    expect(queryValues(testDb.raw, 'PRAGMA user_version')[0]?.[0]).toBe(2);
  });

  it('enables foreign keys on the test connection and keeps them enforced', () => {
    expect(queryValues(testDb.raw, 'PRAGMA foreign_keys')[0]?.[0]).toBe(1);
  });
});

describe('database constraints', () => {
  it('rejects entries with missing categories or wrong-kind categories at the DB level', async () => {
    await expectFailure(
      `INSERT INTO entries (id, kind, amount_minor, category_id, note, occurred_on, created_at, updated_at)
       VALUES (?, 'expense', 100, 'missing_category', NULL, '2026-12-17', ?, ?)`,
      [uuid(900), FIXED_NOW, FIXED_NOW],
    );
    // Income category on an expense entry is rejected by the composite FK.
    await expectFailure(
      `INSERT INTO entries (id, kind, amount_minor, category_id, note, occurred_on, created_at, updated_at)
       VALUES (?, 'expense', 100, 'preset_income_salary', NULL, '2026-12-17', ?, ?)`,
      [uuid(901), FIXED_NOW, FIXED_NOW],
    );
    // Expense category on an income entry is rejected too.
    await expectFailure(
      `INSERT INTO entries (id, kind, amount_minor, category_id, note, occurred_on, created_at, updated_at)
       VALUES (?, 'income', 100, 'preset_expense_food_drink', NULL, '2026-12-17', ?, ?)`,
      [uuid(902), FIXED_NOW, FIXED_NOW],
    );
    // A matching-kind row succeeds.
    await insertEntry();
    expect((await testDb.connection.query('SELECT COUNT(*) AS count FROM entries'))[0]?.count).toBe(
      1,
    );
    // Changing kind while keeping the old category is rejected.
    await expectFailure("UPDATE entries SET kind = 'income' WHERE id = ?", [ENTRY_UUID_1]);
  });

  it('rejects deleting referenced categories, including budget-only references', async () => {
    await insertEntry();
    await expectFailure('DELETE FROM categories WHERE id = ?', [PRESET_FOOD]);

    await insertCategory({
      id: uuid(510),
      name: 'Budget Only',
      name_key: 'budget only',
      sort_order: 21,
    });
    await insertBudget({
      id: BUDGET_UUID_1,
      target_key: uuid(510),
      scope: 'category',
      category_id: uuid(510),
      amount_minor: null,
    });
    await expectFailure('DELETE FROM categories WHERE id = ?', [uuid(510)]);
    // Non-null budget version also blocks deletion.
    await insertBudget({
      id: BUDGET_UUID_2,
      target_key: uuid(510),
      scope: 'category',
      category_id: uuid(510),
      effective_from_month: 202611,
      amount_minor: 1000,
    });
    await expectFailure('DELETE FROM categories WHERE id = ?', [uuid(510)]);
  });

  it('enforces partial unique active category names case-insensitively', async () => {
    await expectFailure(
      `INSERT INTO categories (id, kind, name, name_key, icon_key, color_key, sort_order, is_archived, archived_at, created_on, created_at, updated_at)
       VALUES (?, 'expense', 'GROCERIES', 'groceries', 'coffee', 'brown', 30, 0, NULL, '2026-12-17', ?, ?)`,
      [uuid(520), FIXED_NOW, FIXED_NOW],
    );
    // Same name in the other kind is allowed.
    await insertCategory({
      id: uuid(521),
      kind: 'income',
      name: 'Groceries',
      name_key: 'groceries',
    });
    // Archived duplicates are allowed, including two archived rows with the same key.
    await insertCategory({
      id: uuid(522),
      name: 'Groceries',
      name_key: 'groceries',
      is_archived: 1,
      archived_at: FIXED_NOW,
    });
    await insertCategory({
      id: uuid(523),
      name: 'Groceries',
      name_key: 'groceries',
      is_archived: 1,
      archived_at: LATER_NOW,
    });
    // An active duplicate still fails after archived copies exist.
    await expectFailure(
      `INSERT INTO categories (id, kind, name, name_key, icon_key, color_key, sort_order, is_archived, archived_at, created_on, created_at, updated_at)
       VALUES (?, 'expense', 'Groceries', 'groceries', 'coffee', 'brown', 31, 0, NULL, '2026-12-17', ?, ?)`,
      [uuid(524), FIXED_NOW, FIXED_NOW],
    );
  });

  it('enforces amount constraints including integer type and bounds', async () => {
    for (const amount of [0, -1, MAX_AMOUNT_MINOR + 1]) {
      await expectFailure(
        `INSERT INTO entries (id, kind, amount_minor, category_id, note, occurred_on, created_at, updated_at)
         VALUES (?, 'expense', ?, 'preset_expense_food_drink', NULL, '2026-12-17', ?, ?)`,
        [uuid(600 + Math.abs(amount)), amount, FIXED_NOW, FIXED_NOW],
      );
    }
    await expectFailure(
      `INSERT INTO entries (id, kind, amount_minor, category_id, note, occurred_on, created_at, updated_at)
       VALUES (?, 'expense', 12.5, 'preset_expense_food_drink', NULL, '2026-12-17', ?, ?)`,
      [uuid(610), FIXED_NOW, FIXED_NOW],
    );
    await expectFailure(
      `INSERT INTO entries (id, kind, amount_minor, category_id, note, occurred_on, created_at, updated_at)
       VALUES (?, 'expense', 'not-a-number', 'preset_expense_food_drink', NULL, '2026-12-17', ?, ?)`,
      [uuid(611), FIXED_NOW, FIXED_NOW],
    );
    for (const amount of [0, -5, MAX_AMOUNT_MINOR + 1, 1.5]) {
      await expectFailure(
        `INSERT INTO budget_versions (id, target_key, scope, category_id, effective_from_month, amount_minor, created_at, updated_at)
         VALUES (?, 'overall', 'overall', NULL, 202612, ?, ?, ?)`,
        [
          uuid(620 + (typeof amount === 'number' ? Math.abs(amount) % 100 : 0)),
          amount,
          FIXED_NOW,
          FIXED_NOW,
        ],
      );
    }
    await insertEntry({ amount_minor: MAX_AMOUNT_MINOR });
    await insertBudget({ amount_minor: MAX_AMOUNT_MINOR });
    expect((await testDb.connection.query('SELECT COUNT(*) AS count FROM entries'))[0]?.count).toBe(
      1,
    );
  });

  it('enforces date shapes for occurred_on and created_on', async () => {
    await expectFailure(
      `INSERT INTO entries (id, kind, amount_minor, category_id, note, occurred_on, created_at, updated_at)
       VALUES (?, 'expense', 100, 'preset_expense_food_drink', NULL, '2026-2-3', ?, ?)`,
      [uuid(700), FIXED_NOW, FIXED_NOW],
    );
    await expectFailure(
      `INSERT INTO entries (id, kind, amount_minor, category_id, note, occurred_on, created_at, updated_at)
       VALUES (?, 'expense', 100, 'preset_expense_food_drink', NULL, 'not-a-date', ?, ?)`,
      [uuid(701), FIXED_NOW, FIXED_NOW],
    );
    await expectFailure(
      `INSERT INTO categories (id, kind, name, name_key, icon_key, color_key, sort_order, is_archived, archived_at, created_on, created_at, updated_at)
       VALUES (?, 'expense', 'Bad Date', 'bad date', 'coffee', 'brown', 40, 0, NULL, '17-12-2026', ?, ?)`,
      [uuid(702), FIXED_NOW, FIXED_NOW],
    );
  });

  it('enforces boolean and archived-state checks', async () => {
    await expectFailure(
      `INSERT INTO categories (id, kind, name, name_key, icon_key, color_key, sort_order, is_archived, archived_at, created_on, created_at, updated_at)
       VALUES (?, 'expense', 'Bad Bool', 'bad bool', 'coffee', 'brown', 41, 2, NULL, '2026-12-17', ?, ?)`,
      [uuid(710), FIXED_NOW, FIXED_NOW],
    );
    await expectFailure(
      `INSERT INTO categories (id, kind, name, name_key, icon_key, color_key, sort_order, is_archived, archived_at, created_on, created_at, updated_at)
       VALUES (?, 'expense', 'Archived No Date', 'archived no date', 'coffee', 'brown', 42, 1, NULL, '2026-12-17', ?, ?)`,
      [uuid(711), FIXED_NOW, FIXED_NOW],
    );
    await expectFailure(
      `INSERT INTO categories (id, kind, name, name_key, icon_key, color_key, sort_order, is_archived, archived_at, created_on, created_at, updated_at)
       VALUES (?, 'expense', 'Active With Date', 'active with date', 'coffee', 'brown', 43, 0, ?, '2026-12-17', ?, ?)`,
      [uuid(712), FIXED_NOW, FIXED_NOW, FIXED_NOW],
    );
    await expectFailure('UPDATE app_settings SET reminder_enabled = 2 WHERE id = 1');
    await expectFailure('UPDATE app_settings SET reminder_enabled = 0.5 WHERE id = 1');
    await expectFailure("UPDATE app_settings SET theme_mode = 'sepia' WHERE id = 1");
    await expectFailure('UPDATE app_settings SET reminder_hour = 24 WHERE id = 1');
    await expectFailure('UPDATE app_settings SET reminder_minute = 60 WHERE id = 1');
    await expectFailure('UPDATE app_settings SET onboarding_completed_at = ? WHERE id = 1', [
      FIXED_NOW,
    ]);
    await expectFailure("UPDATE app_settings SET tracking_started_on = '2026-12-17' WHERE id = 1");
    await expectFailure('UPDATE app_settings SET last_backup_at = ? WHERE id = 1', [FIXED_NOW]);
    await expectFailure("UPDATE app_settings SET last_backup_file_name = 'x.json' WHERE id = 1");
    await expectFailure('UPDATE categories SET kind = ? WHERE id = ?', ['other', PRESET_FOOD]);
    await expectFailure('UPDATE categories SET name = ? WHERE id = ?', ['', PRESET_FOOD]);
    await expectFailure('UPDATE categories SET name = ? WHERE id = ?', [
      'x'.repeat(31),
      PRESET_FOOD,
    ]);
    await expectFailure('UPDATE categories SET name_key = ? WHERE id = ?', ['', PRESET_FOOD]);
    await expectFailure('UPDATE categories SET name_key = ? WHERE id = ?', [
      'x'.repeat(61),
      PRESET_FOOD,
    ]);
    await expectFailure('UPDATE categories SET sort_order = -1 WHERE id = ?', [PRESET_FOOD]);
  });

  it('enforces settings row id, single row, and pair constraints', async () => {
    await expectFailure(
      `INSERT INTO app_settings (id, theme_mode, reminder_enabled, reminder_hour, reminder_minute, created_at, updated_at)
       VALUES (2, 'system', 1, 21, 0, ?, ?)`,
      [FIXED_NOW, FIXED_NOW],
    );
    await expectFailure(
      `INSERT INTO app_settings (id, theme_mode, reminder_enabled, reminder_hour, reminder_minute, created_at, updated_at)
       VALUES (1, 'system', 1, 21, 0, ?, ?)`,
      [FIXED_NOW, FIXED_NOW],
    );
  });

  it('enforces budget month validity, target consistency, and unique target/month', async () => {
    for (const month of [199912, 200000, 202600, 202613, 1000000]) {
      await expectFailure(
        `INSERT INTO budget_versions (id, target_key, scope, category_id, effective_from_month, amount_minor, created_at, updated_at)
         VALUES (?, 'overall', 'overall', NULL, ?, 1000, ?, ?)`,
        [uuid(800), month, FIXED_NOW, FIXED_NOW],
      );
    }
    await expectFailure(
      `INSERT INTO budget_versions (id, target_key, scope, category_id, effective_from_month, amount_minor, created_at, updated_at)
       VALUES (?, 'overall', 'overall', 'preset_expense_food_drink', 202612, 1000, ?, ?)`,
      [uuid(801), FIXED_NOW, FIXED_NOW],
    );
    await expectFailure(
      `INSERT INTO budget_versions (id, target_key, scope, category_id, effective_from_month, amount_minor, created_at, updated_at)
       VALUES (?, 'overall', 'category', 'preset_expense_food_drink', 202612, 1000, ?, ?)`,
      [uuid(802), FIXED_NOW, FIXED_NOW],
    );
    await expectFailure(
      `INSERT INTO budget_versions (id, target_key, scope, category_id, effective_from_month, amount_minor, created_at, updated_at)
       VALUES (?, 'preset_income_salary', 'overall', NULL, 202612, 1000, ?, ?)`,
      [uuid(803), FIXED_NOW, FIXED_NOW],
    );
    await insertBudget({ id: BUDGET_UUID_1, effective_from_month: 202601, amount_minor: 1000 });
    await expectFailure(
      `INSERT INTO budget_versions (id, target_key, scope, category_id, effective_from_month, amount_minor, created_at, updated_at)
       VALUES (?, 'overall', 'overall', NULL, 202601, 2000, ?, ?)`,
      [uuid(804), FIXED_NOW, FIXED_NOW],
    );
    // A category budget can reference an expense category but not an income category.
    await insertBudget({
      id: BUDGET_UUID_2,
      target_key: PRESET_FOOD,
      scope: 'category',
      category_id: PRESET_FOOD,
      effective_from_month: 202612,
      amount_minor: 10000,
    });
    await expectFailure(
      `INSERT INTO budget_versions (id, target_key, scope, category_id, effective_from_month, amount_minor, created_at, updated_at)
       VALUES (?, 'missing_category', 'category', 'missing_category', 202612, 10000, ?, ?)`,
      [uuid(805), FIXED_NOW, FIXED_NOW],
    );
    expect(
      (await expectOk(listBudgetVersionsForExport(testDb.db))).map((version) => version.id),
    ).toEqual([BUDGET_UUID_1, BUDGET_UUID_2]);
  });

  it('enforces updated_at >= created_at on all timestamped tables', async () => {
    await expectFailure('UPDATE app_settings SET updated_at = ? WHERE id = 1', [
      '2000-01-01T00:00:00.000Z',
    ]);
    await expectFailure('UPDATE categories SET updated_at = ? WHERE id = ?', [
      '2000-01-01T00:00:00.000Z',
      PRESET_FOOD,
    ]);
    await insertEntry();
    await expectFailure('UPDATE entries SET updated_at = ? WHERE id = ?', [
      '2000-01-01T00:00:00.000Z',
      ENTRY_UUID_1,
    ]);
    await insertBudget();
    await expectFailure('UPDATE budget_versions SET updated_at = ? WHERE id = ?', [
      '2000-01-01T00:00:00.000Z',
      BUDGET_UUID_1,
    ]);
  });
});
