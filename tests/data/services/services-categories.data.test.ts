import { PRESET_EXPENSE_CATEGORIES, PRESET_INCOME_CATEGORIES } from '@/domain/categories';
import { IncidentCode } from '@/domain/errors';
import {
  createServiceEnv,
  serviceFailure,
  serviceValidation,
  type ServiceTestEnvironment,
} from './helpers';

function rawValues(env: ServiceTestEnvironment, sql: string): unknown[][] {
  const result = env.raw.exec(sql);
  return result[0]?.values ?? [];
}

describe('category service (data, sql.js)', () => {
  let env: ServiceTestEnvironment;

  beforeEach(async () => {
    env = await createServiceEnv();
  });

  afterEach(() => {
    env.close();
  });

  it('exposes the 19 seeded preset categories and the single settings row', async () => {
    expect(rawValues(env, 'SELECT COUNT(*) FROM app_settings')).toEqual([[1]]);
    expect(rawValues(env, 'SELECT COUNT(*) FROM categories')).toEqual([[19]]);

    const expense = await env.services.categories.listCategories({
      kind: 'expense',
      includeArchived: false,
    });
    if (!expense.ok) throw new Error('expected expense categories');
    expect(
      expense.value.map((category) => ({
        id: category.id,
        name: category.name,
        iconKey: category.iconKey,
        colorKey: category.colorKey,
        sortOrder: category.sortOrder,
        isArchived: category.isArchived,
      })),
    ).toEqual(
      PRESET_EXPENSE_CATEGORIES.map((preset) => ({
        id: preset.id,
        name: preset.name,
        iconKey: preset.iconKey,
        colorKey: preset.colorKey,
        sortOrder: preset.sortOrder,
        isArchived: false,
      })),
    );

    const income = await env.services.categories.listCategories({
      kind: 'income',
      includeArchived: false,
    });
    if (!income.ok) throw new Error('expected income categories');
    expect(income.value.map((category) => category.id)).toEqual(
      PRESET_INCOME_CATEGORIES.map((preset) => preset.id),
    );

    const all = await env.services.categories.listCategories();
    if (!all.ok) throw new Error('expected all categories');
    expect(all.value).toHaveLength(19);
    expect(all.value.every((category) => !category.isArchived)).toBe(true);

    const incomeOnly = await env.services.categories.listCategories({ kind: 'income' });
    if (!incomeOnly.ok) throw new Error('expected income categories');
    expect(incomeOnly.value).toHaveLength(6);
    const archivedIncluded = await env.services.categories.listCategories({
      includeArchived: true,
    });
    if (!archivedIncluded.ok) throw new Error('expected included archives');
    expect(archivedIncluded.value).toHaveLength(19);
  });

  it('creates, updates, and validates categories with validation errors as outcomes', async () => {
    env.clock.setNow('2030-01-01T20:00:00.000Z');
    const created = await env.services.categories.createCategory({
      kind: 'expense',
      name: '  Cafe  ',
      iconKey: 'coffee',
      colorKey: 'brown',
      source: 'settings',
    });
    if (!created.ok) throw new Error('expected category create');
    expect(created.value).toMatchObject({
      kind: 'expense',
      name: 'Cafe',
      nameKey: 'cafe',
      iconKey: 'coffee',
      colorKey: 'brown',
      isArchived: false,
      archivedAt: null,
      createdOn: '2030-01-02',
      sortOrder: 13,
    });
    expect(created.value.createdAt).toBe('2030-01-01T20:00:00.000Z');
    const categoryId = created.value.id;

    const duplicate = await env.services.categories.createCategory({
      kind: 'expense',
      name: 'cafe',
      iconKey: 'coffee',
      colorKey: 'brown',
    });
    expect(serviceValidation(duplicate)).toMatchObject({ code: 'name_in_use', field: 'name' });

    const emptyName = await env.services.categories.createCategory({
      kind: 'expense',
      name: '   ',
      iconKey: 'coffee',
      colorKey: 'brown',
    });
    expect(serviceValidation(emptyName)).toMatchObject({ code: 'name_required' });

    const longName = await env.services.categories.createCategory({
      kind: 'expense',
      name: 'a'.repeat(31),
      iconKey: 'coffee',
      colorKey: 'brown',
    });
    expect(serviceValidation(longName)).toMatchObject({ code: 'name_too_long' });

    const badIcon = await env.services.categories.createCategory({
      kind: 'expense',
      name: 'Tea',
      iconKey: 'invalid-icon',
      colorKey: 'brown',
    });
    expect(serviceValidation(badIcon)).toMatchObject({ code: 'icon_invalid' });

    const badColor = await env.services.categories.createCategory({
      kind: 'expense',
      name: 'Tea',
      iconKey: 'coffee',
      colorKey: 'chartreuse',
    });
    expect(serviceValidation(badColor)).toMatchObject({ code: 'color_invalid' });

    const badKind = await env.services.categories.createCategory({
      kind: 'other',
      name: 'Tea',
      iconKey: 'coffee',
      colorKey: 'brown',
    });
    expect(serviceValidation(badKind)).toMatchObject({ code: 'kind_invalid' });

    env.clock.advance(60_000);
    const updated = await env.services.categories.updateCategory({
      categoryId,
      name: 'Cafe & Snacks',
      iconKey: 'book-open',
      source: 'settings',
    });
    if (!updated.ok) throw new Error('expected category update');
    expect(updated.value).toMatchObject({
      id: categoryId,
      name: 'Cafe & Snacks',
      nameKey: 'cafe & snacks',
      iconKey: 'book-open',
      colorKey: 'brown',
      createdOn: '2030-01-02',
      createdAt: '2030-01-01T20:00:00.000Z',
      updatedAt: '2030-01-01T20:01:00.000Z',
    });

    const kindChange = await env.services.categories.updateCategory({
      categoryId,
      kind: 'income',
    });
    expect(serviceValidation(kindChange)).toMatchObject({ code: 'kind_mismatch' });

    const dupUpdate = await env.services.categories.updateCategory({
      categoryId,
      name: 'Groceries',
    });
    expect(serviceValidation(dupUpdate)).toMatchObject({ code: 'name_in_use' });

    const missing = await env.services.categories.updateCategory({
      categoryId: '00000000-0000-4000-8000-00000000ffff',
      name: 'Missing',
    });
    expect(serviceValidation(missing)).toMatchObject({ code: 'category_not_found' });

    const logs = await env.logger.readLogs();
    expect(logs.incidents).toHaveLength(0);
    expect(
      logs.traces.filter(
        (trace) => trace.operation === 'category.create' && trace.outcome === 'ok',
      ),
    ).toHaveLength(1);
    expect(
      logs.traces.filter(
        (trace) => trace.operation === 'category.update' && trace.outcome === 'ok',
      ),
    ).toHaveLength(1);
  });

  it('orders recent categories by latest entry timestamp and excludes archived', async () => {
    const foodId = 'preset_expense_food_drink';
    const transportId = 'preset_expense_transport';
    const today = '2030-01-01';

    env.clock.setNow('2030-01-01T10:00:00.000Z');
    const first = await env.services.entries.createEntry({
      kind: 'expense',
      amountMinor: 1000,
      categoryId: foodId,
      note: null,
      occurredOn: today,
    });
    if (!first.ok) throw new Error('expected first entry');

    env.clock.setNow('2030-01-01T10:01:00.000Z');
    const second = await env.services.entries.createEntry({
      kind: 'expense',
      amountMinor: 2000,
      categoryId: transportId,
      note: null,
      occurredOn: today,
    });
    if (!second.ok) throw new Error('expected second entry');

    const recent = await env.services.categories.listRecent('expense');
    if (!recent.ok) throw new Error('expected recent categories');
    expect(recent.value.slice(0, 2).map((category) => category.id)).toEqual([transportId, foodId]);
    expect(recent.value).toHaveLength(13);

    const archived = await env.services.categories.archiveCategory(foodId, {
      source: 'settings',
      trigger: 'mutation',
    });
    if (!archived.ok) throw new Error('expected archive');
    const recentAfter = await env.services.categories.listRecent('expense', {
      source: 'add',
      trigger: 'screen_load',
    });
    if (!recentAfter.ok) throw new Error('expected recent after archive');
    expect(recentAfter.value.some((category) => category.id === foodId)).toBe(false);
    expect(recentAfter.value[0]?.id).toBe(transportId);
    expect(recentAfter.value).toHaveLength(12);
  });

  it('archives with budget-ending semantics, preserves past, and deletes future versions', async () => {
    const foodId = 'preset_expense_food_drink';
    env.clock.setNow('2030-01-15T10:00:00.000Z');
    const janBudget = await env.services.budgets.setBudget({
      target: { scope: 'category', categoryId: foodId },
      amountMinor: 50_000,
    });
    if (!janBudget.ok) throw new Error('expected january budget');

    env.clock.setNow('2030-02-10T10:00:00.000Z');
    const febBudget = await env.services.budgets.setBudget({
      target: { scope: 'category', categoryId: foodId },
      amountMinor: 60_000,
    });
    if (!febBudget.ok) throw new Error('expected february budget');

    env.raw.run(
      `INSERT INTO budget_versions
        (id, target_key, scope, category_id, effective_from_month, amount_minor, created_at, updated_at)
       VALUES
        ('00000000-0000-4000-8000-00000000f001', 'preset_expense_food_drink', 'category',
         'preset_expense_food_drink', 203003, 100000, '2030-02-10T10:00:00.000Z',
         '2030-02-10T10:00:00.000Z')`,
    );

    env.clock.setNow('2030-02-20T10:00:00.000Z');
    const archived = await env.services.categories.archiveCategory(foodId);
    if (!archived.ok) throw new Error('expected archive');
    expect(archived.value).toMatchObject({
      id: foodId,
      isArchived: true,
      archivedAt: '2030-02-20T10:00:00.000Z',
      updatedAt: '2030-02-20T10:00:00.000Z',
    });

    const versions = rawValues(
      env,
      `SELECT effective_from_month, amount_minor FROM budget_versions
       WHERE category_id = 'preset_expense_food_drink'
       ORDER BY effective_from_month`,
    );
    expect(versions).toEqual([
      [203001, 50_000],
      [203002, null],
    ]);

    const view = await env.services.budgets.getThisMonthView();
    if (!view.ok) throw new Error('expected this month view');
    expect(view.value.categoryRows.some((row) => row.category.id === foodId)).toBe(false);

    // Archiving again is an idempotent no-op success with the same stored row.
    const again = await env.services.categories.archiveCategory(foodId);
    if (!again.ok) throw new Error('expected idempotent archive');
    expect(again.value.archivedAt).toBe('2030-02-20T10:00:00.000Z');

    expect((await env.logger.readLogs()).incidents).toHaveLength(0);
  });

  it('rejects archiving the last active category of a kind without an incident', async () => {
    const incomeIds = PRESET_INCOME_CATEGORIES.map((preset) => preset.id);
    for (const [index, id] of incomeIds.entries()) {
      if (index === incomeIds.length - 1) break;
      const archived = await env.services.categories.archiveCategory(id);
      if (!archived.ok) throw new Error('expected income archive');
    }
    const lastId = incomeIds[incomeIds.length - 1];
    if (lastId === undefined) throw new Error('missing last income preset');
    const failure = serviceValidation(await env.services.categories.archiveCategory(lastId));
    expect(failure).toMatchObject({ code: 'last_active_category', field: 'categoryId' });
    expect((await env.logger.readLogs()).incidents).toHaveLength(0);
  });

  it('restores with conflict validation and does not revive budgets', async () => {
    const created = await env.services.categories.createCategory({
      kind: 'expense',
      name: 'Cafe',
      iconKey: 'coffee',
      colorKey: 'brown',
    });
    if (!created.ok) throw new Error('expected category create');
    const cafeId = created.value.id;
    const archived = await env.services.categories.archiveCategory(cafeId);
    if (!archived.ok) throw new Error('expected archive');

    const replacement = await env.services.categories.createCategory({
      kind: 'expense',
      name: 'Cafe',
      iconKey: 'coffee',
      colorKey: 'brown',
    });
    if (!replacement.ok) throw new Error('expected replacement category');

    const conflict = await env.services.categories.restoreCategory(cafeId);
    expect(serviceValidation(conflict)).toMatchObject({ code: 'name_in_use', field: 'name' });

    // Archived categories may be renamed to name of an active category.
    const renamedArchived = await env.services.categories.updateCategory({
      categoryId: cafeId,
      name: 'Cafe',
      iconKey: 'coffee',
      colorKey: 'brown',
    });
    if (!renamedArchived.ok) throw new Error('expected archived rename');
    expect(renamedArchived.value.name).toBe('Cafe');

    const renamedToFree = await env.services.categories.updateCategory({
      categoryId: cafeId,
      name: 'Cafe Old',
    });
    if (!renamedToFree.ok) throw new Error('expected rename to free name');
    const budgetCountBefore = rawValues(env, 'SELECT COUNT(*) FROM budget_versions');

    env.clock.advance(60_000);
    const restored = await env.services.categories.restoreCategory(cafeId, {
      source: 'settings',
      trigger: 'mutation',
    });
    if (!restored.ok) throw new Error('expected restore');
    expect(restored.value).toMatchObject({
      id: cafeId,
      name: 'Cafe Old',
      isArchived: false,
      archivedAt: null,
    });
    const budgetCountAfter = rawValues(env, 'SELECT COUNT(*) FROM budget_versions');
    expect(budgetCountAfter).toEqual(budgetCountBefore);

    const missing = await env.services.categories.restoreCategory(
      '00000000-0000-4000-8000-00000000ffff',
    );
    expect(serviceValidation(missing)).toMatchObject({ code: 'category_not_found' });
    expect((await env.logger.readLogs()).incidents).toHaveLength(0);
  });

  it('reports reference counts, allows deleting only unused categories, and blocks referenced deletes', async () => {
    const created = await env.services.categories.createCategory({
      kind: 'expense',
      name: 'Temp',
      iconKey: 'coffee',
      colorKey: 'brown',
    });
    if (!created.ok) throw new Error('expected category create');
    const tempId = created.value.id;

    const counts = await env.services.categories.getReferenceCounts(tempId);
    if (!counts.ok) throw new Error('expected counts');
    expect(counts.value).toEqual({ entries: 0, budgetVersions: 0 });
    expect(await env.services.categories.canDelete(tempId)).toEqual({
      ok: true,
      value: true,
    });

    const deleted = await env.services.categories.deleteCategory(tempId, {
      source: 'settings',
      trigger: 'mutation',
    });
    if (!deleted.ok) throw new Error('expected delete');
    expect(deleted.value).toEqual({ deletedId: tempId });
    const missing = await env.services.categories.getCategory(tempId, {
      source: 'settings',
      trigger: 'screen_load',
    });
    if (!missing.ok) throw new Error('expected get category');
    expect(missing.value).toBeNull();

    const foodId = 'preset_expense_food_drink';
    const entry = await env.services.entries.createEntry({
      kind: 'expense',
      amountMinor: 2500,
      categoryId: foodId,
      note: null,
      occurredOn: '2030-01-01',
    });
    if (!entry.ok) throw new Error('expected entry');
    expect(await env.services.categories.canDelete(foodId)).toEqual({
      ok: true,
      value: false,
    });
    const foodCounts = await env.services.categories.getReferenceCounts(foodId);
    if (!foodCounts.ok) throw new Error('expected food counts');
    expect(foodCounts.value.entries).toBe(1);

    const blocked = await env.services.categories.deleteCategory(foodId);
    expect(serviceValidation(blocked)).toMatchObject({ code: 'category_in_use' });

    // Budget versions (including null versions) also block deletion.
    const other = await env.services.categories.createCategory({
      kind: 'expense',
      name: 'Budgeted',
      iconKey: 'coffee',
      colorKey: 'brown',
    });
    if (!other.ok) throw new Error('expected budgeted category');
    const budget = await env.services.budgets.setBudget({
      target: { scope: 'category', categoryId: other.value.id },
      amountMinor: 10_000,
    });
    if (!budget.ok) throw new Error('expected budget set');
    const removed = await env.services.budgets.removeBudget({
      target: { scope: 'category', categoryId: other.value.id },
    });
    if (!removed.ok) throw new Error('expected budget remove');
    const budgetedCounts = await env.services.categories.getReferenceCounts(other.value.id);
    if (!budgetedCounts.ok) throw new Error('expected budgeted counts');
    expect(budgetedCounts.value.budgetVersions).toBeGreaterThan(0);
    const blockedBudget = await env.services.categories.deleteCategory(other.value.id);
    expect(serviceValidation(blockedBudget)).toMatchObject({ code: 'category_in_use' });

    const missingDelete = await env.services.categories.deleteCategory(
      '00000000-0000-4000-8000-00000000ffff',
    );
    expect(serviceValidation(missingDelete)).toMatchObject({ code: 'category_not_found' });
    expect((await env.logger.readLogs()).incidents).toHaveLength(0);
  });

  it('rolls back the whole archive transaction when budget ending fails', async () => {
    const foodId = 'preset_expense_food_drink';
    const set = await env.services.budgets.setBudget({
      target: { scope: 'category', categoryId: foodId },
      amountMinor: 50_000,
    });
    if (!set.ok) throw new Error('expected budget set');
    env.raw.run(
      "CREATE TRIGGER abort_budget_update BEFORE UPDATE ON budget_versions BEGIN SELECT RAISE(ABORT, 'disk I/O error'); END;",
    );

    const failure = serviceFailure(await env.services.categories.archiveCategory(foodId));
    expect(failure.code).toBe(IncidentCode.DB_WRITE_FAILED);
    expect(failure.operation).toBe('category.archive');

    const category = await env.services.categories.getCategory(foodId);
    if (!category.ok) throw new Error('expected category');
    expect(category.value?.isArchived).toBe(false);
    const view = await env.services.budgets.getThisMonthView();
    if (!view.ok) throw new Error('expected budget view');
    expect(view.value.categoryRows.find((row) => row.category.id === foodId)?.budget).toBe(50_000);

    const logs = await env.logger.readLogs();
    expect(logs.incidents).toHaveLength(1);
    expect(logs.incidents[0]).toMatchObject({
      code: IncidentCode.DB_WRITE_FAILED,
      operation: 'category.archive',
      correlationId: failure.correlationId,
      incidentId: failure.incidentId,
    });
  });

  it('maps a category create write failure and a read failure to single correlated incidents', async () => {
    env.raw.run(
      "CREATE TRIGGER abort_category_insert BEFORE INSERT ON categories BEGIN SELECT RAISE(ABORT, 'disk I/O error'); END;",
    );
    const createFailure = serviceFailure(
      await env.services.categories.createCategory({
        kind: 'expense',
        name: 'Cafe',
        iconKey: 'coffee',
        colorKey: 'brown',
      }),
    );
    expect(createFailure.code).toBe(IncidentCode.DB_WRITE_FAILED);
    expect(createFailure.operation).toBe('category.create');
    let logs = await env.logger.readLogs();
    expect(logs.incidents).toHaveLength(1);
    expect(logs.incidents[0]?.correlationId).toBe(createFailure.correlationId);

    env.failNextQuery();
    const readFailure = serviceFailure(await env.services.categories.listCategories());
    expect(readFailure.code).toBe(IncidentCode.DB_QUERY_FAILED);
    expect(readFailure.operation).toBe('db.query');
    logs = await env.logger.readLogs();
    expect(logs.incidents).toHaveLength(2);
    expect(
      logs.incidents.some((incident) => incident.correlationId === readFailure.correlationId),
    ).toBe(true);
  });
});
