import {
  COLOR_KEYS,
  ICON_KEYS,
  PRESET_CATEGORIES,
  PRESET_EXPENSE_CATEGORIES,
  PRESET_INCOME_CATEGORIES,
  archiveCategory,
  buildPresetCategorySeeds,
  canDeleteCategory,
  deleteCategory,
  hasActiveNameConflict,
  isPresetCategoryId,
  isValidCategoryId,
  nextSortOrder,
  restoreCategory,
  sortCategories,
  validateCategoryUpdate,
  validateNewCategory,
  type Category,
} from '@/domain/categories';
import { budgetForMonth, categoryTarget } from '@/domain/budgets';
import {
  expectErrValue,
  expectOkValue,
  TS,
  category,
  categoryVersion,
  ld,
  mk,
} from './test-builders';

const EXPECTED_EXPENSE = [
  {
    id: 'preset_expense_food_drink',
    kind: 'expense',
    name: 'Food & Drink',
    nameKey: 'food & drink',
    iconKey: 'utensils',
    colorKey: 'orange',
    sortOrder: 0,
  },
  {
    id: 'preset_expense_groceries',
    kind: 'expense',
    name: 'Groceries',
    nameKey: 'groceries',
    iconKey: 'shopping-basket',
    colorKey: 'green',
    sortOrder: 1,
  },
  {
    id: 'preset_expense_transport',
    kind: 'expense',
    name: 'Transport',
    nameKey: 'transport',
    iconKey: 'bus',
    colorKey: 'sky',
    sortOrder: 2,
  },
  {
    id: 'preset_expense_rent_housing',
    kind: 'expense',
    name: 'Rent & Housing',
    nameKey: 'rent & housing',
    iconKey: 'house',
    colorKey: 'blue',
    sortOrder: 3,
  },
  {
    id: 'preset_expense_bills_utilities',
    kind: 'expense',
    name: 'Bills & Utilities',
    nameKey: 'bills & utilities',
    iconKey: 'receipt-text',
    colorKey: 'purple',
    sortOrder: 4,
  },
  {
    id: 'preset_expense_mobile_internet',
    kind: 'expense',
    name: 'Mobile & Internet',
    nameKey: 'mobile & internet',
    iconKey: 'smartphone',
    colorKey: 'teal',
    sortOrder: 5,
  },
  {
    id: 'preset_expense_health',
    kind: 'expense',
    name: 'Health',
    nameKey: 'health',
    iconKey: 'heart-pulse',
    colorKey: 'red',
    sortOrder: 6,
  },
  {
    id: 'preset_expense_education',
    kind: 'expense',
    name: 'Education',
    nameKey: 'education',
    iconKey: 'graduation-cap',
    colorKey: 'blue',
    sortOrder: 7,
  },
  {
    id: 'preset_expense_shopping',
    kind: 'expense',
    name: 'Shopping',
    nameKey: 'shopping',
    iconKey: 'shopping-bag',
    colorKey: 'pink',
    sortOrder: 8,
  },
  {
    id: 'preset_expense_entertainment',
    kind: 'expense',
    name: 'Entertainment',
    nameKey: 'entertainment',
    iconKey: 'clapperboard',
    colorKey: 'yellow',
    sortOrder: 9,
  },
  {
    id: 'preset_expense_family_gifts',
    kind: 'expense',
    name: 'Family & Gifts',
    nameKey: 'family & gifts',
    iconKey: 'gift',
    colorKey: 'brown',
    sortOrder: 10,
  },
  {
    id: 'preset_expense_travel',
    kind: 'expense',
    name: 'Travel',
    nameKey: 'travel',
    iconKey: 'plane',
    colorKey: 'sky',
    sortOrder: 11,
  },
  {
    id: 'preset_expense_other',
    kind: 'expense',
    name: 'Other',
    nameKey: 'other',
    iconKey: 'ellipsis',
    colorKey: 'slate',
    sortOrder: 12,
  },
];

const EXPECTED_INCOME = [
  {
    id: 'preset_income_salary',
    kind: 'income',
    name: 'Salary',
    nameKey: 'salary',
    iconKey: 'briefcase',
    colorKey: 'blue',
    sortOrder: 0,
  },
  {
    id: 'preset_income_business',
    kind: 'income',
    name: 'Business',
    nameKey: 'business',
    iconKey: 'store',
    colorKey: 'purple',
    sortOrder: 1,
  },
  {
    id: 'preset_income_freelance',
    kind: 'income',
    name: 'Freelance',
    nameKey: 'freelance',
    iconKey: 'laptop',
    colorKey: 'teal',
    sortOrder: 2,
  },
  {
    id: 'preset_income_allowance',
    kind: 'income',
    name: 'Allowance',
    nameKey: 'allowance',
    iconKey: 'hand-coins',
    colorKey: 'green',
    sortOrder: 3,
  },
  {
    id: 'preset_income_gifts',
    kind: 'income',
    name: 'Gifts',
    nameKey: 'gifts',
    iconKey: 'gift',
    colorKey: 'brown',
    sortOrder: 4,
  },
  {
    id: 'preset_income_other',
    kind: 'income',
    name: 'Other',
    nameKey: 'other',
    iconKey: 'ellipsis',
    colorKey: 'slate',
    sortOrder: 5,
  },
];

describe('Preset categories', () => {
  it('matches the expense preset definition table exactly', () => {
    expect(PRESET_EXPENSE_CATEGORIES).toEqual(EXPECTED_EXPENSE);
    expect(PRESET_EXPENSE_CATEGORIES).toHaveLength(13);
  });

  it('matches the income preset definition table exactly', () => {
    expect(PRESET_INCOME_CATEGORIES).toEqual(EXPECTED_INCOME);
    expect(PRESET_INCOME_CATEGORIES).toHaveLength(6);
  });

  it('combines 19 unique presets with valid icon/colour keys and nameKeys', () => {
    expect(PRESET_CATEGORIES).toEqual([...EXPECTED_EXPENSE, ...EXPECTED_INCOME]);
    expect(PRESET_CATEGORIES).toHaveLength(19);
    expect(new Set(PRESET_CATEGORIES.map((preset) => preset.id)).size).toBe(19);
    for (const preset of PRESET_CATEGORIES) {
      expect(preset.nameKey).toBe(preset.name.toLowerCase());
      expect(ICON_KEYS).toContain(preset.iconKey);
      expect(COLOR_KEYS).toContain(preset.colorKey);
      expect(isPresetCategoryId(preset.id)).toBe(true);
      expect(isValidCategoryId(preset.id)).toBe(true);
    }
    expect(isPresetCategoryId('preset_unknown')).toBe(false);
    expect(isValidCategoryId('8f0a7b0e-5a5e-4f1c-9a67-3a2f0d6f7c11')).toBe(true);
    expect(isValidCategoryId('not-an-id')).toBe(false);
  });

  it('builds active seeds with the seed local date', () => {
    const createdOn = ld('2026-12-17');
    const seeds = buildPresetCategorySeeds(createdOn);
    expect(seeds).toHaveLength(19);
    for (const seed of seeds) {
      expect(seed.isArchived).toBe(false);
      expect(seed.archivedAt).toBeNull();
      expect(seed.createdOn).toBe(createdOn);
    }
    expect(seeds[0]).toEqual({
      ...EXPECTED_EXPENSE[0],
      isArchived: false,
      archivedAt: null,
      createdOn,
    });
    expect(seeds[18]).toEqual({
      ...EXPECTED_INCOME[5],
      isArchived: false,
      archivedAt: null,
      createdOn,
    });
  });
});

describe('Category create and update validation', () => {
  const food = category({ id: 'preset_expense_food_drink' });
  const salary = category({
    id: 'preset_income_salary',
    kind: 'income',
    name: 'Salary',
    nameKey: 'salary',
    iconKey: 'briefcase',
    colorKey: 'blue',
  });

  it('accepts and normalises a new category', () => {
    const result = expectOkValue(
      validateNewCategory(
        { kind: 'expense', name: '  Cafe\u0301   Stop ', iconKey: 'coffee', colorKey: 'brown' },
        [food, salary],
      ),
    );
    expect(result).toEqual({
      kind: 'expense',
      name: 'Café Stop',
      nameKey: 'café stop',
      iconKey: 'coffee',
      colorKey: 'brown',
    });
  });

  it('rejects invalid kind, name, icon, and colour', () => {
    expect(
      expectErrValue(
        validateNewCategory(
          { kind: 'transfer', name: 'Cafe', iconKey: 'coffee', colorKey: 'brown' },
          [],
        ),
      ),
    ).toMatchObject({ code: 'kind_invalid', field: 'kind' });
    expect(
      expectErrValue(
        validateNewCategory(
          { kind: 'expense', name: '  ', iconKey: 'coffee', colorKey: 'brown' },
          [],
        ),
      ),
    ).toMatchObject({ code: 'name_required' });
    expect(
      expectErrValue(
        validateNewCategory(
          { kind: 'expense', name: 'Cafe', iconKey: 'rocket', colorKey: 'brown' },
          [],
        ),
      ),
    ).toMatchObject({ code: 'icon_invalid', field: 'iconKey' });
    expect(
      expectErrValue(
        validateNewCategory(
          { kind: 'expense', name: 'Cafe', iconKey: 'coffee', colorKey: 'neon' },
          [],
        ),
      ),
    ).toMatchObject({ code: 'color_invalid', field: 'colorKey' });
  });

  it('enforces active name uniqueness per kind and allows archived or other-kind names', () => {
    expect(
      expectErrValue(
        validateNewCategory(
          { kind: 'expense', name: '  FOOD   & DRINK ', iconKey: 'coffee', colorKey: 'brown' },
          [food, salary],
        ),
      ),
    ).toMatchObject({ code: 'name_in_use', field: 'name' });

    expect(
      expectOkValue(
        validateNewCategory(
          { kind: 'income', name: 'Food & Drink', iconKey: 'gift', colorKey: 'brown' },
          [food, salary],
        ),
      ).kind,
    ).toBe('income');

    const archived = category({ id: 'archived_food', isArchived: true, archivedAt: TS });
    expect(
      expectOkValue(
        validateNewCategory(
          { kind: 'expense', name: 'Food & Drink', iconKey: 'utensils', colorKey: 'orange' },
          [archived],
        ),
      ).name,
    ).toBe('Food & Drink');
    expect(hasActiveNameConflict([food, salary], 'expense', 'food & drink')).toBe(true);
    expect(hasActiveNameConflict([food], 'expense', 'food & drink', food.id)).toBe(false);
    expect(hasActiveNameConflict([archived], 'expense', 'food & drink')).toBe(false);
  });

  it('validates updates with partial patches and immutable kind', () => {
    expect(
      expectOkValue(
        validateCategoryUpdate(food, { name: 'Dining', iconKey: 'coffee', colorKey: 'brown' }, [
          food,
        ]),
      ),
    ).toEqual({ name: 'Dining', nameKey: 'dining', iconKey: 'coffee', colorKey: 'brown' });
    expect(expectOkValue(validateCategoryUpdate(food, {}, [food]))).toEqual({
      name: 'Food & Drink',
      nameKey: 'food & drink',
      iconKey: 'utensils',
      colorKey: 'orange',
    });
    expect(expectOkValue(validateCategoryUpdate(food, { iconKey: 'coffee' }, [food])).iconKey).toBe(
      'coffee',
    );
    expect(expectErrValue(validateCategoryUpdate(food, { kind: 'income' }, [food]))).toMatchObject({
      code: 'kind_mismatch',
      field: 'kind',
    });
    expect(expectErrValue(validateCategoryUpdate(food, { name: '   ' }, [food]))).toMatchObject({
      code: 'name_required',
    });
    expect(
      expectErrValue(validateCategoryUpdate(food, { iconKey: 'rocket' }, [food])),
    ).toMatchObject({ code: 'icon_invalid' });
    expect(
      expectErrValue(validateCategoryUpdate(food, { colorKey: 'neon' }, [food])),
    ).toMatchObject({ code: 'color_invalid' });
  });

  it('checks active uniqueness on update excluding self and skipping archived categories', () => {
    const other = category({ id: 'other', name: 'Groceries', nameKey: 'groceries', sortOrder: 1 });
    expect(
      expectErrValue(validateCategoryUpdate(food, { name: 'GROCERIES' }, [food, other])),
    ).toMatchObject({ code: 'name_in_use', field: 'name' });
    expect(expectOkValue(validateCategoryUpdate(food, { name: 'Food & Drink' }, [food])).name).toBe(
      'Food & Drink',
    );
    const archived = category({
      id: 'archived',
      name: 'Old Food',
      nameKey: 'old food',
      isArchived: true,
      archivedAt: TS,
    });
    expect(
      expectOkValue(validateCategoryUpdate(archived, { name: 'Food & Drink' }, [food, archived]))
        .name,
    ).toBe('Food & Drink');
  });
});

describe('Category ordering', () => {
  it('computes next sort order per kind including archived rows', () => {
    expect(nextSortOrder([], 'expense')).toBe(0);
    const rows = [
      category({ id: 'a', sortOrder: 0 }),
      category({ id: 'b', sortOrder: 5 }),
      category({ id: 'arch', sortOrder: 9, isArchived: true, archivedAt: TS }),
      category({
        id: 'inc',
        kind: 'income',
        name: 'Salary',
        nameKey: 'salary',
        sortOrder: 2,
      }),
    ];
    expect(nextSortOrder(rows, 'expense')).toBe(10);
    expect(nextSortOrder(rows, 'income')).toBe(3);
  });

  it('sorts active first by sortOrder/nameKey/id, then archived by archivedAt desc/name', () => {
    const rows: Category[] = [
      category({
        id: 'arch-old',
        sortOrder: 0,
        isArchived: true,
        archivedAt: '2026-12-01T00:00:00.000Z',
      }),
      category({ id: 'active-b', sortOrder: 1, nameKey: 'b' }),
      category({ id: 'active-z', sortOrder: 0, nameKey: 'z' }),
      category({ id: 'active-a2', sortOrder: 0, nameKey: 'a' }),
      category({ id: 'active-a1', sortOrder: 0, nameKey: 'a' }),
      category({
        id: 'arch-new',
        sortOrder: 0,
        isArchived: true,
        archivedAt: '2026-12-02T00:00:00.000Z',
      }),
      category({
        id: 'arch-same-b',
        sortOrder: 0,
        nameKey: 'b',
        isArchived: true,
        archivedAt: '2026-12-02T00:00:00.000Z',
      }),
    ];
    const original = [...rows];
    expect(sortCategories(rows).map((row) => row.id)).toEqual([
      'active-a1',
      'active-a2',
      'active-z',
      'active-b',
      'arch-same-b',
      'arch-new',
      'arch-old',
    ]);
    expect(rows).toEqual(original);
  });
});

describe('Archive and restore rules', () => {
  const food = category({
    id: 'preset_expense_food_drink',
    name: 'Food & Drink',
    nameKey: 'food & drink',
  });
  const transport = category({
    id: 'preset_expense_transport',
    name: 'Transport',
    nameKey: 'transport',
    sortOrder: 2,
  });
  const salary = category({
    id: 'preset_income_salary',
    kind: 'income',
    name: 'Salary',
    nameKey: 'salary',
    iconKey: 'briefcase',
    colorKey: 'blue',
  });

  it('rejects archiving a missing category or the last active of a kind', () => {
    expect(
      expectErrValue(
        archiveCategory({
          categoryId: 'missing',
          categories: [food, salary],
          budgetVersions: [],
          currentMonth: mk(202612),
          nowUtc: TS,
          newBudgetVersionId: 'new-id',
        }),
      ),
    ).toMatchObject({ code: 'category_not_found' });
    expect(
      expectErrValue(
        archiveCategory({
          categoryId: food.id,
          categories: [food, salary],
          budgetVersions: [],
          currentMonth: mk(202612),
          nowUtc: TS,
          newBudgetVersionId: 'new-id',
        }),
      ),
    ).toMatchObject({ code: 'last_active_category' });
    expect(
      expectErrValue(
        archiveCategory({
          categoryId: salary.id,
          categories: [salary],
          budgetVersions: [],
          currentMonth: mk(202612),
          nowUtc: TS,
          newBudgetVersionId: 'new-id',
        }),
      ),
    ).toMatchObject({ code: 'last_active_category' });
  });

  it('treats archiving an already archived category as a no-op', () => {
    const archived = category({
      id: 'arch',
      isArchived: true,
      archivedAt: '2026-11-01T00:00:00.000Z',
    });
    const budgets = [categoryVersion('v1', archived.id, 202612, 5000)];
    const result = expectOkValue(
      archiveCategory({
        categoryId: archived.id,
        categories: [archived],
        budgetVersions: budgets,
        currentMonth: mk(202612),
        nowUtc: TS,
        newBudgetVersionId: 'new-id',
      }),
    );
    expect(result.category).toBe(archived);
    expect(result.budgetVersions).toEqual(budgets);
    expect(result.budgetVersions).not.toBe(budgets);
  });

  it('archives, sets archivedAt/updatedAt, and leaves other categories untouched', () => {
    const result = expectOkValue(
      archiveCategory({
        categoryId: food.id,
        categories: [food, transport, salary],
        budgetVersions: [],
        currentMonth: mk(202612),
        nowUtc: TS,
        newBudgetVersionId: 'new-id',
      }),
    );
    expect(result.category).toEqual({
      ...food,
      isArchived: true,
      archivedAt: TS,
      updatedAt: TS,
    });
    expect(result.budgetVersions).toEqual([]);
  });

  it('ends current and future category budgets while preserving past months', () => {
    const versions = [
      categoryVersion('v1', food.id, 202601, 800000),
      categoryVersion('v2', food.id, 202606, 1000000),
      categoryVersion('v3', food.id, 202607, 1200000),
      categoryVersion('v4', transport.id, 202606, 300000),
      categoryVersion('v5', food.id, 202608, 1500000),
    ];
    const result = expectOkValue(
      archiveCategory({
        categoryId: food.id,
        categories: [food, transport, salary],
        budgetVersions: versions,
        currentMonth: mk(202606),
        nowUtc: TS,
        newBudgetVersionId: 'new-id',
      }),
    );
    expect(result.budgetVersions.map((version) => version.id)).toEqual(['v1', 'v2', 'v4']);
    const current = result.budgetVersions.find((version) => version.id === 'v2');
    expect(current).toEqual({
      ...versions[1],
      amountMinor: null,
      updatedAt: TS,
    });
    expect(budgetForMonth(result.budgetVersions, categoryTarget(food.id), mk(202605))).toBe(800000);
    expect(budgetForMonth(result.budgetVersions, categoryTarget(food.id), mk(202606))).toBeNull();
    expect(budgetForMonth(result.budgetVersions, categoryTarget(food.id), mk(202607))).toBeNull();
    expect(budgetForMonth(result.budgetVersions, categoryTarget(transport.id), mk(202606))).toBe(
      300000,
    );
  });

  it('inserts a null current month version when an earlier budget is effective', () => {
    const versions = [categoryVersion('v1', food.id, 202601, 800000)];
    const result = expectOkValue(
      archiveCategory({
        categoryId: food.id,
        categories: [food, transport, salary],
        budgetVersions: versions,
        currentMonth: mk(202606),
        nowUtc: TS,
        newBudgetVersionId: 'new-null-id',
      }),
    );
    const inserted = result.budgetVersions.find((version) => version.id === 'new-null-id');
    expect(inserted).toEqual({
      id: 'new-null-id',
      targetKey: food.id,
      scope: 'category',
      categoryId: food.id,
      effectiveFromMonth: mk(202606),
      amountMinor: null,
      createdAt: TS,
      updatedAt: TS,
    });
    expect(result.budgetVersions.find((version) => version.id === 'v1')).toEqual(versions[0]);
    expect(budgetForMonth(result.budgetVersions, categoryTarget(food.id), mk(202605))).toBe(800000);
    expect(budgetForMonth(result.budgetVersions, categoryTarget(food.id), mk(202606))).toBeNull();
  });

  it('inserts a null version when future versions exist and current budget is null', () => {
    const versions = [
      categoryVersion('v1', food.id, 202601, 800000),
      categoryVersion('v2', food.id, 202605, null),
      categoryVersion('v3', food.id, 202607, 500000),
    ];
    const result = expectOkValue(
      archiveCategory({
        categoryId: food.id,
        categories: [food, transport, salary],
        budgetVersions: versions,
        currentMonth: mk(202606),
        nowUtc: TS,
        newBudgetVersionId: 'new-null-id',
      }),
    );
    expect(result.budgetVersions.map((version) => version.id)).toEqual(['v1', 'v2', 'new-null-id']);
    expect(result.budgetVersions[2]).toMatchObject({
      id: 'new-null-id',
      effectiveFromMonth: mk(202606),
      amountMinor: null,
    });
  });

  it('does not create a null row when there is no current budget and no future version', () => {
    const pastNull = [categoryVersion('v1', food.id, 202601, null)];
    const result = expectOkValue(
      archiveCategory({
        categoryId: food.id,
        categories: [food, transport, salary],
        budgetVersions: pastNull,
        currentMonth: mk(202606),
        nowUtc: TS,
        newBudgetVersionId: 'unused',
      }),
    );
    expect(result.budgetVersions).toEqual(pastNull);
    const noBudgets = expectOkValue(
      archiveCategory({
        categoryId: food.id,
        categories: [food, transport, salary],
        budgetVersions: [],
        currentMonth: mk(202606),
        nowUtc: TS,
        newBudgetVersionId: 'unused',
      }),
    );
    expect(noBudgets.budgetVersions).toEqual([]);
  });

  it('restores an archived category only when its name is free among active categories', () => {
    const archived = category({
      id: 'arch',
      name: 'Food & Drink',
      nameKey: 'food & drink',
      isArchived: true,
      archivedAt: TS,
    });
    const activeSame = category({
      id: 'active-food',
      name: 'food & drink',
      nameKey: 'food & drink',
    });
    expect(
      expectErrValue(
        restoreCategory({ categoryId: 'missing', categories: [archived], nowUtc: TS }),
      ),
    ).toMatchObject({ code: 'category_not_found' });
    expect(
      expectErrValue(
        restoreCategory({
          categoryId: archived.id,
          categories: [archived, activeSame],
          nowUtc: TS,
        }),
      ),
    ).toMatchObject({ code: 'name_in_use', field: 'name' });

    const restored = expectOkValue(
      restoreCategory({
        categoryId: archived.id,
        categories: [archived, transport, salary],
        nowUtc: TS,
      }),
    );
    expect(restored).toEqual({
      ...archived,
      isArchived: false,
      archivedAt: null,
      updatedAt: TS,
    });

    const alreadyActive = category({ id: 'active' });
    expect(
      expectOkValue(
        restoreCategory({ categoryId: alreadyActive.id, categories: [alreadyActive], nowUtc: TS }),
      ),
    ).toBe(alreadyActive);
    const incomeSameName = category({
      id: 'inc',
      kind: 'income',
      name: 'Food & Drink',
      nameKey: 'food & drink',
      iconKey: 'gift',
      colorKey: 'brown',
    });
    expect(
      expectOkValue(
        restoreCategory({
          categoryId: archived.id,
          categories: [archived, incomeSameName, salary],
          nowUtc: TS,
        }),
      ).isArchived,
    ).toBe(false);
  });

  it('does not revive a budget when restoring a category', () => {
    const archived = category({
      id: 'arch',
      isArchived: true,
      archivedAt: TS,
    });
    const budgets = [categoryVersion('v1', archived.id, 202612, null)];
    expect(
      expectOkValue(
        restoreCategory({
          categoryId: archived.id,
          categories: [archived, transport, salary],
          nowUtc: TS,
        }),
      ).isArchived,
    ).toBe(false);
    expect(budgetForMonth(budgets, categoryTarget(archived.id), mk(202612))).toBeNull();
  });
});

describe('Delete rules', () => {
  const food = category({ id: 'food' });
  const other = category({ id: 'other' });
  const versions = [categoryVersion('v1', 'food', 202612, null)];

  it('canDelete only when no entry and no budget version references the category', () => {
    expect(canDeleteCategory({ categoryId: 'food', entries: [], budgetVersions: [] })).toBe(true);
    expect(
      canDeleteCategory({
        categoryId: 'food',
        entries: [{ categoryId: 'food' }],
        budgetVersions: [],
      }),
    ).toBe(false);
    expect(
      canDeleteCategory({
        categoryId: 'food',
        entries: [],
        budgetVersions: versions,
      }),
    ).toBe(false);
    expect(
      canDeleteCategory({
        categoryId: 'food',
        entries: [{ categoryId: 'other' }],
        budgetVersions: [{ categoryId: 'other' }],
      }),
    ).toBe(true);
  });

  it('deletes unused categories and rejects used or missing ones', () => {
    expect(
      expectErrValue(
        deleteCategory({
          categoryId: 'missing',
          categories: [food],
          entries: [],
          budgetVersions: [],
        }),
      ),
    ).toMatchObject({ code: 'category_not_found' });
    expect(
      expectErrValue(
        deleteCategory({
          categoryId: 'food',
          categories: [food],
          entries: [{ categoryId: 'food' }],
          budgetVersions: [],
        }),
      ),
    ).toMatchObject({ code: 'category_in_use' });
    expect(
      expectErrValue(
        deleteCategory({
          categoryId: 'food',
          categories: [food],
          entries: [],
          budgetVersions: versions,
        }),
      ),
    ).toMatchObject({ code: 'category_in_use' });
    const result = expectOkValue(
      deleteCategory({
        categoryId: 'food',
        categories: [food, other],
        entries: [],
        budgetVersions: [],
      }),
    );
    expect(result.deletedId).toBe('food');
    expect(result.categories).toEqual([other]);
  });
});
