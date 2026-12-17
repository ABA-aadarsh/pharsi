import {
  archiveCategory,
  canDeleteCategory,
  createCategory,
  deleteCategory,
  findActiveCategoryByName,
  getCategoryById,
  getCategoryReferenceCounts,
  hasCategoryReferences,
  listCategories,
  nextCategorySortOrder,
  recentCategories,
  restoreCategory,
  updateCategory,
  type ArchiveCategoryInput,
  type CreateCategoryInput,
} from '@/db/repositories/categories-repo';
import { createEntry, deleteEntry } from '@/db/repositories/entries-repo';
import {
  getBudgetForMonth,
  listBudgetVersionsForTarget,
  removeBudget,
  setBudget,
} from '@/db/repositories/budgets-repo';
import { IncidentCode, isValidationError, type ValidationError } from '@/domain/errors';
import { isDbFailure, type DbFailure } from '@/db/errors';
import { categoryTarget } from '@/domain/budgets';
import {
  createTestDatabase,
  expectErr,
  expectOk,
  type TestSqlJsDatabase,
} from './helpers/sqljs-harness';
import {
  BUDGET_UUID_1,
  BUDGET_UUID_2,
  BUDGET_UUID_3,
  BUDGET_UUID_4,
  BUDGET_UUID_5,
  CATEGORY_CREATED_UUID,
  CATEGORY_UUID_2,
  CATEGORY_UUID_3,
  CURRENT_MONTH,
  ENTRY_CLOCK,
  ENTRY_CLOCK_2,
  ENTRY_UUID_1,
  ENTRY_UUID_2,
  FIXED_NOW,
  LATER_NOW,
  PRESET_FOOD,
  TODAY,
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

function requireValidationError(error: unknown): ValidationError {
  if (!isValidationError(error)) {
    throw new Error(`Expected ValidationError, got ${JSON.stringify(error)}`);
  }
  return error;
}

function createCustom(
  overrides: Partial<CreateCategoryInput> = {},
): ReturnType<typeof createCategory> {
  const input: CreateCategoryInput = {
    id: CATEGORY_CREATED_UUID,
    kind: 'expense',
    name: 'Cafe',
    iconKey: 'coffee',
    colorKey: 'brown',
    createdOn: TODAY,
    nowUtc: FIXED_NOW,
    ...overrides,
  };
  return createCategory(testDb.db, input);
}

describe('categories-repo reads and ordering', () => {
  it('lists categories by kind with active/archived ordering and lookups', () => {
    const all = expectOk(listCategories(testDb.db));
    expect(all).toHaveLength(19);

    const expense = expectOk(
      listCategories(testDb.db, { kind: 'expense', includeArchived: false }),
    );
    expect(expense.map((category) => category.id)).toEqual([
      'preset_expense_food_drink',
      'preset_expense_groceries',
      'preset_expense_transport',
      'preset_expense_rent_housing',
      'preset_expense_bills_utilities',
      'preset_expense_mobile_internet',
      'preset_expense_health',
      'preset_expense_education',
      'preset_expense_shopping',
      'preset_expense_entertainment',
      'preset_expense_family_gifts',
      'preset_expense_travel',
      'preset_expense_other',
    ]);
    const income = expectOk(listCategories(testDb.db, { kind: 'income' }));
    expect(income.map((category) => category.name)).toEqual([
      'Salary',
      'Business',
      'Freelance',
      'Allowance',
      'Gifts',
      'Other',
    ]);

    const food = expectOk(getCategoryById(testDb.db, PRESET_FOOD));
    expect(food).toMatchObject({ id: PRESET_FOOD, kind: 'expense', name: 'Food & Drink' });
    expect(expectOk(getCategoryById(testDb.db, 'missing'))).toBeNull();

    const byName = expectOk(
      findActiveCategoryByName(testDb.db, { kind: 'expense', nameKey: 'groceries' }),
    );
    expect(byName?.id).toBe('preset_expense_groceries');
    expect(
      expectOk(findActiveCategoryByName(testDb.db, { kind: 'income', nameKey: 'groceries' })),
    ).toBeNull();

    expect(expectOk(nextCategorySortOrder(testDb.db, 'expense'))).toBe(13);
    expect(expectOk(nextCategorySortOrder(testDb.db, 'income'))).toBe(6);
  });

  it('orders recent categories by latest entry use then preset order, excluding archived', () => {
    // Transport uses an earlier timestamp; Food uses a later one.
    expectOk(
      createEntry(testDb.db, {
        id: ENTRY_UUID_1,
        kind: 'expense',
        amountMinor: 1000,
        categoryId: 'preset_expense_transport',
        note: null,
        occurredOn: TODAY,
        today: TODAY,
        nowUtc: ENTRY_CLOCK,
      }),
    );
    expectOk(
      createEntry(testDb.db, {
        id: ENTRY_UUID_2,
        kind: 'expense',
        amountMinor: 2000,
        categoryId: PRESET_FOOD,
        note: null,
        occurredOn: TODAY,
        today: TODAY,
        nowUtc: ENTRY_CLOCK_2,
      }),
    );
    const recent = expectOk(recentCategories(testDb.db, 'expense'));
    expect(recent).toHaveLength(13);
    expect(recent.slice(0, 4).map((category) => category.id)).toEqual([
      PRESET_FOOD,
      'preset_expense_transport',
      'preset_expense_groceries',
      'preset_expense_rent_housing',
    ]);

    // An archived category never appears in recent ordering.
    expectOk(
      archiveCategory(testDb.db, {
        categoryId: 'preset_expense_transport',
        currentMonth: CURRENT_MONTH,
        nowUtc: LATER_NOW,
        newBudgetVersionId: BUDGET_UUID_1,
      }),
    );
    const afterArchive = expectOk(recentCategories(testDb.db, 'expense'));
    expect(afterArchive.some((category) => category.id === 'preset_expense_transport')).toBe(false);

    const incomeRecent = expectOk(recentCategories(testDb.db, 'income'));
    expect(incomeRecent.map((category) => category.id)).toEqual([
      'preset_income_salary',
      'preset_income_business',
      'preset_income_freelance',
      'preset_income_allowance',
      'preset_income_gifts',
      'preset_income_other',
    ]);
  });

  it('lists archived categories after active ones ordered by archived time descending', () => {
    expectOk(
      archiveCategory(testDb.db, {
        categoryId: 'preset_expense_transport',
        currentMonth: CURRENT_MONTH,
        nowUtc: FIXED_NOW,
        newBudgetVersionId: BUDGET_UUID_1,
      }),
    );
    expectOk(
      archiveCategory(testDb.db, {
        categoryId: 'preset_expense_shopping',
        currentMonth: CURRENT_MONTH,
        nowUtc: LATER_NOW,
        newBudgetVersionId: BUDGET_UUID_2,
      }),
    );
    const expense = expectOk(listCategories(testDb.db, { kind: 'expense' }));
    expect(expense.slice(-2).map((category) => category.id)).toEqual([
      'preset_expense_shopping',
      'preset_expense_transport',
    ]);
    expect(
      expectOk(listCategories(testDb.db, { kind: 'expense', includeArchived: false })),
    ).toHaveLength(11);
  });
});

describe('categories-repo create and update', () => {
  it('creates a category with normalized name, next sort order, and mapped row', () => {
    const created = expectOk(
      createCustom({ name: '  Cafe   &  Snacks  ', iconKey: 'coffee', colorKey: 'brown' }),
    );
    expect(created).toMatchObject({
      id: CATEGORY_CREATED_UUID,
      kind: 'expense',
      name: 'Cafe & Snacks',
      nameKey: 'cafe & snacks',
      iconKey: 'coffee',
      colorKey: 'brown',
      sortOrder: 13,
      isArchived: false,
      archivedAt: null,
      createdOn: TODAY,
      createdAt: FIXED_NOW,
      updatedAt: FIXED_NOW,
    });
    expect(expectOk(listCategories(testDb.db, { kind: 'expense' }))).toContainEqual(created);
    expect(expectOk(nextCategorySortOrder(testDb.db, 'expense'))).toBe(14);
  });

  it('validates new category inputs and duplicate active names before SQL', () => {
    const base: CreateCategoryInput = {
      id: CATEGORY_CREATED_UUID,
      kind: 'expense',
      name: 'Cafe',
      iconKey: 'coffee',
      colorKey: 'brown',
      createdOn: TODAY,
      nowUtc: FIXED_NOW,
    };
    const cases: Record<string, unknown>[] = [
      { ...base, id: 'not-an-id' },
      { ...base, createdOn: 'not-a-date' },
      { ...base, createdOn: '1999-12-31' },
      { ...base, nowUtc: 'bad' },
      { ...base, kind: 'other' },
      { ...base, name: '   ' },
      { ...base, name: 'x'.repeat(31) },
      { ...base, iconKey: 'nope' },
      { ...base, colorKey: 'nope' },
      { ...base, name: '  GROCERIES ' },
    ];
    for (const bad of cases) {
      const result = createCategory(testDb.db, bad as unknown as CreateCategoryInput);
      expect(requireValidationError(expectErr(result)).kind).toBe('validation');
    }
    const duplicated = requireValidationError(
      expectErr(createCategory(testDb.db, { ...base, name: 'Groceries' })),
    );
    expect(duplicated.code).toBe('name_in_use');
    const tooLong = requireValidationError(
      expectErr(createCategory(testDb.db, { ...base, name: 'İ'.repeat(31) })),
    );
    expect(tooLong.code).toBe('name_too_long');
    expect(
      expectOk(listCategories(testDb.db, { kind: 'expense', includeArchived: false })),
    ).toHaveLength(13);
  });

  it('allows active names that match archived categories and maps constraint failures', () => {
    const created = expectOk(createCustom());
    expectOk(
      archiveCategory(testDb.db, {
        categoryId: created.id,
        currentMonth: CURRENT_MONTH,
        nowUtc: LATER_NOW,
        newBudgetVersionId: BUDGET_UUID_1,
      }),
    );
    const recreated = expectOk(
      createCustom({ id: CATEGORY_UUID_2, name: 'Cafe', nowUtc: LATER_NOW }),
    );
    expect(recreated.nameKey).toBe('cafe');
    expect(
      expectOk(findActiveCategoryByName(testDb.db, { kind: 'expense', nameKey: 'cafe' }))?.id,
    ).toBe(CATEGORY_UUID_2);

    // Preset ID collision is not caught by validation but fails at SQL and maps safely.
    const duplicateId = requireDbFailure(expectErr(createCriticalDuplicateId()));
    expect(duplicateId.code).toBe(IncidentCode.DB_WRITE_FAILED);
    expect(duplicateId.context.reason).toBe('constraint');
  });

  it('updates active categories and validates kind, name, and missing rows', () => {
    const created = expectOk(createCustom());
    const updated = expectOk(
      updateCategory(testDb.db, {
        categoryId: created.id,
        name: '  Cafe   Updated ',
        iconKey: 'coffee',
        colorKey: 'brown',
        nowUtc: LATER_NOW,
      }),
    );
    expect(updated).toMatchObject({
      id: created.id,
      kind: created.kind,
      name: 'Cafe Updated',
      nameKey: 'cafe updated',
      iconKey: 'coffee',
      colorKey: 'brown',
      sortOrder: created.sortOrder,
      createdAt: created.createdAt,
      updatedAt: LATER_NOW,
    });

    const missing = requireValidationError(
      expectErr(updateCategory(testDb.db, { categoryId: 'missing', name: 'X', nowUtc: LATER_NOW })),
    );
    expect(missing.code).toBe('category_not_found');
    const kindMismatch = requireValidationError(
      expectErr(
        updateCategory(testDb.db, {
          categoryId: created.id,
          kind: 'income',
          nowUtc: LATER_NOW,
        }),
      ),
    );
    expect(kindMismatch.code).toBe('kind_mismatch');
    const duplicate = requireValidationError(
      expectErr(
        updateCategory(testDb.db, {
          categoryId: created.id,
          name: 'groceries',
          nowUtc: LATER_NOW,
        }),
      ),
    );
    expect(duplicate.code).toBe('name_in_use');
    const invalidIcon = requireValidationError(
      expectErr(
        updateCategory(testDb.db, {
          categoryId: created.id,
          iconKey: 'nope',
          nowUtc: LATER_NOW,
        }),
      ),
    );
    expect(invalidIcon.code).toBe('icon_invalid');
    const invalidColor = requireValidationError(
      expectErr(
        updateCategory(testDb.db, {
          categoryId: created.id,
          colorKey: 'nope',
          nowUtc: LATER_NOW,
        }),
      ),
    );
    expect(invalidColor.code).toBe('color_invalid');
    const invalidName = requireValidationError(
      expectErr(
        updateCategory(testDb.db, {
          categoryId: created.id,
          name: 'x'.repeat(31),
          nowUtc: LATER_NOW,
        }),
      ),
    );
    expect(invalidName.code).toBe('name_too_long');
    const invalidNow = requireValidationError(
      expectErr(updateCategory(testDb.db, { categoryId: created.id, name: 'Ok', nowUtc: 'bad' })),
    );
    expect(invalidNow.code).toBe('input_invalid');

    const oldTimestamp = requireDbFailure(
      expectErr(
        updateCategory(testDb.db, {
          categoryId: created.id,
          name: 'Old',
          nowUtc: '2000-01-01T00:00:00.000Z',
        }),
      ),
    );
    expect(oldTimestamp.code).toBe(IncidentCode.DB_WRITE_FAILED);
    expect(oldTimestamp.context.reason).toBe('constraint');
  });

  it('allows renaming an archived category to an active name but blocks restore conflict', () => {
    const created = expectOk(createCustom());
    expectOk(
      archiveCategory(testDb.db, {
        categoryId: created.id,
        currentMonth: CURRENT_MONTH,
        nowUtc: LATER_NOW,
        newBudgetVersionId: BUDGET_UUID_1,
      }),
    );
    const renamed = expectOk(
      updateCategory(testDb.db, {
        categoryId: created.id,
        name: 'Groceries',
        nowUtc: LATER_NOW,
      }),
    );
    expect(renamed.nameKey).toBe('groceries');
    expect(renamed.isArchived).toBe(true);
    const conflict = requireValidationError(
      expectErr(restoreCategory(testDb.db, { categoryId: created.id, nowUtc: LATER_NOW })),
    );
    expect(conflict.code).toBe('name_in_use');
    expect(expectOk(getCategoryById(testDb.db, created.id))?.isArchived).toBe(true);
  });
});

function createCriticalDuplicateId(): ReturnType<typeof createCategory> {
  return createCategory(testDb.db, {
    id: PRESET_FOOD,
    kind: 'expense',
    name: 'Unique Name',
    iconKey: 'coffee',
    colorKey: 'brown',
    createdOn: TODAY,
    nowUtc: FIXED_NOW,
  });
}

describe('categories-repo archive and restore', () => {
  it('rejects archiving the last active category of a kind and no-ops archived categories', () => {
    const expenseIds = expectOk(listCategories(testDb.db, { kind: 'expense' })).map(
      (category) => category.id,
    );
    for (const categoryId of expenseIds.slice(1)) {
      expectOk(
        archiveCategory(testDb.db, {
          categoryId,
          currentMonth: CURRENT_MONTH,
          nowUtc: FIXED_NOW,
          newBudgetVersionId: uuid(700 + expenseIds.indexOf(categoryId)),
        }),
      );
    }
    const last = requireValidationError(
      expectErr(
        archiveCategory(testDb.db, {
          categoryId: expenseIds[0] ?? '',
          currentMonth: CURRENT_MONTH,
          nowUtc: LATER_NOW,
          newBudgetVersionId: BUDGET_UUID_5,
        }),
      ),
    );
    expect(last.code).toBe('last_active_category');

    const created = expectOk(createCustom({ id: CATEGORY_UUID_2, name: 'Other Cafe' }));
    const archived = expectOk(
      archiveCategory(testDb.db, {
        categoryId: created.id,
        currentMonth: CURRENT_MONTH,
        nowUtc: FIXED_NOW,
        newBudgetVersionId: BUDGET_UUID_5,
      }),
    );
    const noop = expectOk(
      archiveCategory(testDb.db, {
        categoryId: archived.id,
        currentMonth: CURRENT_MONTH,
        nowUtc: LATER_NOW,
        newBudgetVersionId: BUDGET_UUID_4,
      }),
    );
    expect(noop).toEqual(archived);
  });

  it('validates archive inputs and missing categories', () => {
    const base: ArchiveCategoryInput = {
      categoryId: CATEGORY_CREATED_UUID,
      currentMonth: CURRENT_MONTH,
      nowUtc: FIXED_NOW,
      newBudgetVersionId: BUDGET_UUID_1,
    };
    const invalidResults = [
      archiveCategory(testDb.db, {
        ...base,
        currentMonth: 202613 as unknown as typeof CURRENT_MONTH,
      }),
      archiveCategory(testDb.db, { ...base, nowUtc: 'bad' }),
      archiveCategory(testDb.db, { ...base, newBudgetVersionId: 'bad' }),
    ];
    for (const result of invalidResults) {
      expect(requireValidationError(expectErr(result)).code).toBe('input_invalid');
    }
    const missing = requireValidationError(
      expectErr(
        archiveCategory(testDb.db, {
          ...base,
          categoryId: 'missing',
        }),
      ),
    );
    expect(missing.code).toBe('category_not_found');
  });

  it('archives without creating budget rows when no current or future budget exists', () => {
    const created = expectOk(createCustom());
    const archived = expectOk(
      archiveCategory(testDb.db, {
        categoryId: created.id,
        currentMonth: CURRENT_MONTH,
        nowUtc: LATER_NOW,
        newBudgetVersionId: BUDGET_UUID_1,
      }),
    );
    expect(archived).toMatchObject({
      isArchived: true,
      archivedAt: LATER_NOW,
      updatedAt: LATER_NOW,
    });
    expect(expectOk(listBudgetVersionsForTarget(testDb.db, created.id))).toHaveLength(0);

    // A past null-only version is not a current budget and does not trigger a null upsert.
    const other = expectOk(createCustom({ id: CATEGORY_UUID_2, name: 'Past Null' }));
    testDb.connection.run(
      `INSERT INTO budget_versions (id, target_key, scope, category_id, effective_from_month, amount_minor, created_at, updated_at)
       VALUES (?, ?, 'category', ?, 202601, NULL, ?, ?)`,
      [BUDGET_UUID_2, other.id, other.id, FIXED_NOW, FIXED_NOW],
    );
    expectOk(
      archiveCategory(testDb.db, {
        categoryId: other.id,
        currentMonth: CURRENT_MONTH,
        nowUtc: LATER_NOW,
        newBudgetVersionId: BUDGET_UUID_3,
      }),
    );
    expect(expectOk(listBudgetVersionsForTarget(testDb.db, other.id))).toHaveLength(1);
  });

  it('archives with active budget histories, deletes future versions, and ends current/future', () => {
    const created = expectOk(createCustom());
    expectOk(
      setBudget(testDb.db, {
        target: categoryTarget(created.id),
        amountMinor: 5000,
        currentMonth: mk(202601),
        nowUtc: FIXED_NOW,
        newVersionId: BUDGET_UUID_1,
      }),
    );
    expectOk(
      setBudget(testDb.db, {
        target: categoryTarget(created.id),
        amountMinor: 7000,
        currentMonth: mk(202603),
        nowUtc: FIXED_NOW,
        newVersionId: BUDGET_UUID_2,
      }),
    );
    expectOk(
      setBudget(testDb.db, {
        target: categoryTarget(created.id),
        amountMinor: 9000,
        currentMonth: mk(202605),
        nowUtc: FIXED_NOW,
        newVersionId: BUDGET_UUID_3,
      }),
    );

    const archiveMonth = mk(202604);
    expectOk(
      archiveCategory(testDb.db, {
        categoryId: created.id,
        currentMonth: archiveMonth,
        nowUtc: LATER_NOW,
        newBudgetVersionId: BUDGET_UUID_4,
      }),
    );
    const versions = expectOk(listBudgetVersionsForTarget(testDb.db, created.id));
    expect(versions.map((version) => [version.effectiveFromMonth, version.amountMinor])).toEqual([
      [202601, 5000],
      [202603, 7000],
      [202604, null],
    ]);
    const insertedNull = versions[2];
    expect(insertedNull).toMatchObject({
      id: BUDGET_UUID_4,
      targetKey: created.id,
      scope: 'category',
      categoryId: created.id,
      effectiveFromMonth: 202604,
      amountMinor: null,
      createdAt: LATER_NOW,
      updatedAt: LATER_NOW,
    });
    // Past effective values are preserved; current and future have no budget.
    expect(
      expectOk(
        getBudgetForMonth(testDb.db, { target: categoryTarget(created.id), monthKey: mk(202602) }),
      ),
    ).toBe(5000);
    expect(
      expectOk(
        getBudgetForMonth(testDb.db, { target: categoryTarget(created.id), monthKey: mk(202603) }),
      ),
    ).toBe(7000);
    expect(
      expectOk(
        getBudgetForMonth(testDb.db, { target: categoryTarget(created.id), monthKey: mk(202604) }),
      ),
    ).toBeNull();
    expect(
      expectOk(
        getBudgetForMonth(testDb.db, { target: categoryTarget(created.id), monthKey: mk(202606) }),
      ),
    ).toBeNull();

    // Existing current-month version is updated in place, preserving id and createdAt.
    const second = expectOk(createCustom({ id: CATEGORY_UUID_2, name: 'Second Cafe' }));
    expectOk(
      setBudget(testDb.db, {
        target: categoryTarget(second.id),
        amountMinor: 12000,
        currentMonth: mk(202603),
        nowUtc: FIXED_NOW,
        newVersionId: BUDGET_UUID_5,
      }),
    );
    expectOk(
      setBudget(testDb.db, {
        target: categoryTarget(second.id),
        amountMinor: 13000,
        currentMonth: mk(202605),
        nowUtc: FIXED_NOW,
        newVersionId: uuid(301),
      }),
    );
    expectOk(
      archiveCategory(testDb.db, {
        categoryId: second.id,
        currentMonth: mk(202603),
        nowUtc: LATER_NOW,
        newBudgetVersionId: uuid(302),
      }),
    );
    const secondVersions = expectOk(listBudgetVersionsForTarget(testDb.db, second.id));
    expect(secondVersions).toHaveLength(1);
    expect(secondVersions[0]).toMatchObject({
      id: BUDGET_UUID_5,
      effectiveFromMonth: 202603,
      amountMinor: null,
      createdAt: FIXED_NOW,
      updatedAt: LATER_NOW,
    });

    // Only a future version: delete it and insert a null version at the current month.
    const third = expectOk(createCustom({ id: CATEGORY_UUID_3, name: 'Third Cafe' }));
    expectOk(
      setBudget(testDb.db, {
        target: categoryTarget(third.id),
        amountMinor: 20000,
        currentMonth: mk(202606),
        nowUtc: FIXED_NOW,
        newVersionId: uuid(303),
      }),
    );
    expectOk(
      archiveCategory(testDb.db, {
        categoryId: third.id,
        currentMonth: mk(202604),
        nowUtc: LATER_NOW,
        newBudgetVersionId: uuid(304),
      }),
    );
    const thirdVersions = expectOk(listBudgetVersionsForTarget(testDb.db, third.id));
    expect(
      thirdVersions.map((version) => [version.effectiveFromMonth, version.amountMinor]),
    ).toEqual([[202604, null]]);
  });

  it('restores an archived category idempotently without reviving a budget', () => {
    const created = expectOk(createCustom());
    expectOk(
      setBudget(testDb.db, {
        target: categoryTarget(created.id),
        amountMinor: 5000,
        currentMonth: CURRENT_MONTH,
        nowUtc: FIXED_NOW,
        newVersionId: BUDGET_UUID_1,
      }),
    );
    expectOk(
      archiveCategory(testDb.db, {
        categoryId: created.id,
        currentMonth: CURRENT_MONTH,
        nowUtc: FIXED_NOW,
        newBudgetVersionId: BUDGET_UUID_2,
      }),
    );
    const restored = expectOk(
      restoreCategory(testDb.db, { categoryId: created.id, nowUtc: LATER_NOW }),
    );
    expect(restored).toMatchObject({
      id: created.id,
      isArchived: false,
      archivedAt: null,
      updatedAt: LATER_NOW,
    });
    const budget = expectOk(
      getBudgetForMonth(testDb.db, { target: categoryTarget(created.id), monthKey: CURRENT_MONTH }),
    );
    expect(budget).toBeNull();

    const noop = expectOk(
      restoreCategory(testDb.db, { categoryId: created.id, nowUtc: LATER_NOW }),
    );
    expect(noop).toEqual(restored);

    const missing = requireValidationError(
      expectErr(restoreCategory(testDb.db, { categoryId: 'missing', nowUtc: LATER_NOW })),
    );
    expect(missing.code).toBe('category_not_found');
    const invalidNow = requireValidationError(
      expectErr(restoreCategory(testDb.db, { categoryId: created.id, nowUtc: 'bad' })),
    );
    expect(invalidNow.code).toBe('input_invalid');
  });
});

describe('categories-repo references and deletion', () => {
  it('reports references from entries and budget versions including null versions', () => {
    expect(expectOk(getCategoryReferenceCounts(testDb.db, PRESET_FOOD))).toEqual({
      entries: 0,
      budgetVersions: 0,
    });
    expect(expectOk(canDeleteCategory(testDb.db, PRESET_FOOD))).toBe(true);
    expect(expectOk(hasCategoryReferences(testDb.db, PRESET_FOOD))).toBe(false);

    expectOk(
      createEntry(testDb.db, {
        id: ENTRY_UUID_1,
        kind: 'expense',
        amountMinor: 1000,
        categoryId: PRESET_FOOD,
        note: null,
        occurredOn: TODAY,
        today: TODAY,
        nowUtc: ENTRY_CLOCK,
      }),
    );
    expect(expectOk(getCategoryReferenceCounts(testDb.db, PRESET_FOOD))).toEqual({
      entries: 1,
      budgetVersions: 0,
    });
    expect(expectOk(canDeleteCategory(testDb.db, PRESET_FOOD))).toBe(false);
    expect(expectOk(hasCategoryReferences(testDb.db, PRESET_FOOD))).toBe(true);
    const blockedByEntry = requireValidationError(
      expectErr(deleteCategory(testDb.db, { categoryId: PRESET_FOOD })),
    );
    expect(blockedByEntry.code).toBe('category_in_use');
    expectOk(deleteEntry(testDb.db, ENTRY_UUID_1));
    expect(expectOk(canDeleteCategory(testDb.db, PRESET_FOOD))).toBe(true);

    const created = expectOk(createCustom());
    expectOk(
      setBudget(testDb.db, {
        target: categoryTarget(created.id),
        amountMinor: 5000,
        currentMonth: CURRENT_MONTH,
        nowUtc: FIXED_NOW,
        newVersionId: BUDGET_UUID_1,
      }),
    );
    expectOk(
      removeBudget(testDb.db, {
        target: categoryTarget(created.id),
        currentMonth: CURRENT_MONTH,
        nowUtc: LATER_NOW,
        newVersionId: BUDGET_UUID_2,
      }),
    );
    expect(expectOk(getCategoryReferenceCounts(testDb.db, created.id))).toEqual({
      entries: 0,
      budgetVersions: 1,
    });
    expect(expectOk(canDeleteCategory(testDb.db, created.id))).toBe(false);
    expect(expectOk(hasCategoryReferences(testDb.db, created.id))).toBe(true);
    const blockedByBudget = requireValidationError(
      expectErr(deleteCategory(testDb.db, { categoryId: created.id })),
    );
    expect(blockedByBudget.code).toBe('category_in_use');
  });

  it('deletes unused categories and reports missing categories', () => {
    const created = expectOk(createCustom());
    expect(expectOk(canDeleteCategory(testDb.db, created.id))).toBe(true);
    expect(expectOk(deleteCategory(testDb.db, { categoryId: created.id }))).toEqual({
      deletedId: created.id,
    });
    expect(expectOk(getCategoryById(testDb.db, created.id))).toBeNull();

    const missing = requireValidationError(
      expectErr(deleteCategory(testDb.db, { categoryId: created.id })),
    );
    expect(missing.code).toBe('category_not_found');
  });

  it('maps malformed category rows and SQL failures to safe query failures', () => {
    testDb.connection.exec('PRAGMA ignore_check_constraints = ON');
    testDb.connection.exec(
      "UPDATE categories SET created_on = 'bad' WHERE id = 'preset_expense_food_drink'",
    );
    testDb.connection.exec('PRAGMA ignore_check_constraints = OFF');
    const malformed = requireDbFailure(expectErr(getCategoryById(testDb.db, PRESET_FOOD)));
    expect(malformed.code).toBe(IncidentCode.DB_QUERY_FAILED);
    expect(malformed.context.phase).toBe('query');

    testDb.connection.exec('DROP TABLE categories');
    const dropped = requireDbFailure(expectErr(listCategories(testDb.db)));
    expect(dropped.code).toBe(IncidentCode.DB_QUERY_FAILED);
    expect(dropped.context.sqliteMessage).toContain('no such table');
  });
});
