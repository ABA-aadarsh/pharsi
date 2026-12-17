/**
 * Category presets and pure category business rules (domain spec §7, §8.3).
 */
import { endCategoryBudgetOnArchive, type BudgetVersion } from '@/domain/budgets';
import type { LocalDate, MonthKey } from '@/domain/dates';
import { err, ok, type Result } from '@/domain/result';
import { validationError, type ValidationError } from '@/domain/errors';
import {
  deriveNameKey,
  isColorKey,
  isIconKey,
  isKind,
  isUuidV4,
  validateCategoryName,
  type ColorKey,
  type IconKey,
  type Kind,
} from '@/domain/validation';

export type CategoryKind = Kind;
export { COLOR_KEYS, ICON_KEYS, isColorKey, isIconKey } from '@/domain/validation';
export type { ColorKey, IconKey } from '@/domain/validation';

export interface CategoryPreset {
  readonly id: string;
  readonly kind: CategoryKind;
  readonly name: string;
  readonly nameKey: string;
  readonly iconKey: IconKey;
  readonly colorKey: ColorKey;
  readonly sortOrder: number;
}

export const PRESET_EXPENSE_CATEGORIES = [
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
] as const satisfies readonly CategoryPreset[];

export const PRESET_INCOME_CATEGORIES = [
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
] as const satisfies readonly CategoryPreset[];

export const PRESET_CATEGORIES: readonly CategoryPreset[] = [
  ...PRESET_EXPENSE_CATEGORIES,
  ...PRESET_INCOME_CATEGORIES,
];

const PRESET_CATEGORY_ID_SET: ReadonlySet<string> = new Set<string>(
  PRESET_CATEGORIES.map((preset) => preset.id),
);

export function isPresetCategoryId(id: string): boolean {
  return PRESET_CATEGORY_ID_SET.has(id);
}

export function isValidCategoryId(id: string): boolean {
  return isPresetCategoryId(id) || isUuidV4(id);
}

export interface PresetCategorySeed extends CategoryPreset {
  readonly isArchived: false;
  readonly archivedAt: null;
  readonly createdOn: LocalDate;
}

/** Preset rows with active flags and the seed local date (domain spec §7). */
export function buildPresetCategorySeeds(createdOn: LocalDate): readonly PresetCategorySeed[] {
  return PRESET_CATEGORIES.map((preset) => ({
    ...preset,
    isArchived: false,
    archivedAt: null,
    createdOn,
  }));
}

export interface Category {
  readonly id: string;
  readonly kind: CategoryKind;
  readonly name: string;
  readonly nameKey: string;
  readonly iconKey: IconKey;
  readonly colorKey: ColorKey;
  readonly sortOrder: number;
  readonly isArchived: boolean;
  readonly archivedAt: string | null;
  readonly createdOn: LocalDate;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface CategoryCreateInput {
  readonly kind: string;
  readonly name: string;
  readonly iconKey: string;
  readonly colorKey: string;
}

export interface ValidatedCategoryFields {
  readonly name: string;
  readonly nameKey: string;
  readonly iconKey: IconKey;
  readonly colorKey: ColorKey;
}

export interface ValidatedNewCategoryFields extends ValidatedCategoryFields {
  readonly kind: CategoryKind;
}

export function hasActiveNameConflict(
  categories: readonly Category[],
  kind: CategoryKind,
  nameKey: string,
  excludeId?: string,
): boolean {
  return categories.some(
    (category) =>
      !category.isArchived &&
      category.kind === kind &&
      category.nameKey === nameKey &&
      category.id !== excludeId,
  );
}

/** Validate a new category: kind, normalised name, keys, active uniqueness. */
export function validateNewCategory(
  input: CategoryCreateInput,
  categories: readonly Category[],
): Result<ValidatedNewCategoryFields, ValidationError> {
  if (!isKind(input.kind)) {
    return err(validationError('kind_invalid', { field: 'kind' }));
  }
  const kind = input.kind;
  const nameResult = validateCategoryName(input.name);
  if (!nameResult.ok) return nameResult;
  if (!isIconKey(input.iconKey)) {
    return err(validationError('icon_invalid', { field: 'iconKey' }));
  }
  if (!isColorKey(input.colorKey)) {
    return err(validationError('color_invalid', { field: 'colorKey' }));
  }
  const { name, nameKey } = nameResult.value;
  if (hasActiveNameConflict(categories, kind, nameKey)) {
    return err(validationError('name_in_use', { field: 'name' }));
  }
  return ok({
    kind,
    name,
    nameKey,
    iconKey: input.iconKey,
    colorKey: input.colorKey,
  });
}

export interface CategoryUpdatePatch {
  readonly kind?: string;
  readonly name?: string;
  readonly iconKey?: string;
  readonly colorKey?: string;
}

/**
 * Validate an edit. Kind is immutable. Uniqueness is checked only when the
 * edited category is active; archived categories may share names with active
 * ones until restored.
 */
export function validateCategoryUpdate(
  existing: Category,
  patch: CategoryUpdatePatch,
  categories: readonly Category[],
): Result<ValidatedCategoryFields, ValidationError> {
  if (patch.kind !== undefined && patch.kind !== existing.kind) {
    return err(validationError('kind_mismatch', { field: 'kind' }));
  }
  const nameResult = validateCategoryName(patch.name ?? existing.name);
  if (!nameResult.ok) return nameResult;
  const iconKey = patch.iconKey ?? existing.iconKey;
  if (!isIconKey(iconKey)) {
    return err(validationError('icon_invalid', { field: 'iconKey' }));
  }
  const colorKey = patch.colorKey ?? existing.colorKey;
  if (!isColorKey(colorKey)) {
    return err(validationError('color_invalid', { field: 'colorKey' }));
  }
  const { name, nameKey } = nameResult.value;
  if (
    !existing.isArchived &&
    hasActiveNameConflict(categories, existing.kind, nameKey, existing.id)
  ) {
    return err(validationError('name_in_use', { field: 'name' }));
  }
  return ok({ name, nameKey, iconKey, colorKey });
}

/** Next sort order for a kind: max existing sort order plus one, or zero. */
export function nextSortOrder(categories: readonly Category[], kind: CategoryKind): number {
  let max = -1;
  for (const category of categories) {
    if (category.kind === kind && category.sortOrder > max) {
      max = category.sortOrder;
    }
  }
  return max + 1;
}

function compareStrings(a: string, b: string): number {
  if (a < b) return -1;
  if (a > b) return 1;
  return 0;
}

/** Active first by sortOrder, nameKey, id; archived by archivedAt desc then name. */
export function sortCategories(categories: readonly Category[]): readonly Category[] {
  return [...categories].sort((a, b) => {
    if (a.isArchived !== b.isArchived) return a.isArchived ? 1 : -1;
    if (!a.isArchived) {
      return (
        a.sortOrder - b.sortOrder ||
        compareStrings(a.nameKey, b.nameKey) ||
        compareStrings(a.id, b.id)
      );
    }
    return (
      compareStrings(b.archivedAt as string, a.archivedAt as string) ||
      compareStrings(a.nameKey, b.nameKey) ||
      compareStrings(a.id, b.id)
    );
  });
}

export interface ArchiveCategoryInput {
  readonly categoryId: string;
  readonly categories: readonly Category[];
  readonly budgetVersions: readonly BudgetVersion[];
  readonly currentMonth: MonthKey;
  readonly nowUtc: string;
  readonly newBudgetVersionId: string;
}

export interface ArchiveCategoryResult {
  readonly category: Category;
  readonly budgetVersions: readonly BudgetVersion[];
}

/**
 * Archive a category atomically: reject last active of a kind; end current and
 * future category budgets with a null version, preserving past months.
 */
export function archiveCategory(
  input: ArchiveCategoryInput,
): Result<ArchiveCategoryResult, ValidationError> {
  const category = input.categories.find((item) => item.id === input.categoryId);
  if (category === undefined) {
    return err(validationError('category_not_found', { field: 'categoryId' }));
  }
  if (category.isArchived) {
    return ok({ category, budgetVersions: [...input.budgetVersions] });
  }
  const activeSameKind = input.categories.filter(
    (item) => !item.isArchived && item.kind === category.kind,
  ).length;
  if (activeSameKind <= 1) {
    return err(validationError('last_active_category', { field: 'categoryId' }));
  }
  const updated: Category = {
    ...category,
    isArchived: true,
    archivedAt: input.nowUtc,
    updatedAt: input.nowUtc,
  };
  const budgetResult = endCategoryBudgetOnArchive({
    versions: input.budgetVersions,
    categoryId: category.id,
    currentMonth: input.currentMonth,
    nowUtc: input.nowUtc,
    newVersionId: input.newBudgetVersionId,
  });
  return ok({ category: updated, budgetVersions: budgetResult.versions });
}

export interface RestoreCategoryInput {
  readonly categoryId: string;
  readonly categories: readonly Category[];
  readonly nowUtc: string;
}

/** Restore an archived category if no active category has the same name. */
export function restoreCategory(input: RestoreCategoryInput): Result<Category, ValidationError> {
  const category = input.categories.find((item) => item.id === input.categoryId);
  if (category === undefined) {
    return err(validationError('category_not_found', { field: 'categoryId' }));
  }
  if (!category.isArchived) return ok(category);
  if (hasActiveNameConflict(input.categories, category.kind, category.nameKey)) {
    return err(validationError('name_in_use', { field: 'name' }));
  }
  return ok({
    ...category,
    isArchived: false,
    archivedAt: null,
    updatedAt: input.nowUtc,
  });
}

export interface CanDeleteCategoryInput {
  readonly categoryId: string;
  readonly entries: readonly { readonly categoryId: string }[];
  readonly budgetVersions: readonly { readonly categoryId: string | null }[];
}

/** Deletable only when no entry and no budget version (including null) references it. */
export function canDeleteCategory(input: CanDeleteCategoryInput): boolean {
  if (input.entries.some((entry) => entry.categoryId === input.categoryId)) return false;
  if (input.budgetVersions.some((version) => version.categoryId === input.categoryId)) return false;
  return true;
}

export interface DeleteCategoryInput extends CanDeleteCategoryInput {
  readonly categories: readonly Category[];
}

export interface DeleteCategoryResult {
  readonly categories: readonly Category[];
  readonly deletedId: string;
}

export function deleteCategory(
  input: DeleteCategoryInput,
): Result<DeleteCategoryResult, ValidationError> {
  const exists = input.categories.some((category) => category.id === input.categoryId);
  if (!exists) {
    return err(validationError('category_not_found', { field: 'categoryId' }));
  }
  if (!canDeleteCategory(input)) {
    return err(validationError('category_in_use', { field: 'categoryId' }));
  }
  return ok({
    categories: input.categories.filter((category) => category.id !== input.categoryId),
    deletedId: input.categoryId,
  });
}

export { deriveNameKey, validateCategoryName };
