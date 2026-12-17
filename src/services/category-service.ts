/**
 * Category service (domain spec §8.3; FR-020 to FR-024).
 *
 * Wraps the categories repository with operation boundaries. Validation
 * outcomes (duplicate active name, last active category, category in use,
 * archived conflicts) pass through untouched and never create incidents.
 */
import {
  archiveCategory as archiveCategoryRepo,
  canDeleteCategory as canDeleteCategoryRepo,
  createCategory as createCategoryRepo,
  deleteCategory as deleteCategoryRepo,
  getCategoryById,
  getCategoryReferenceCounts,
  listCategories as listCategoriesRepo,
  recentCategories,
  restoreCategory as restoreCategoryRepo,
  updateCategory as updateCategoryRepo,
  type ArchiveCategoryInput,
  type CategoryListFilter,
  type CategoryReferenceCounts,
  type CreateCategoryInput,
  type DeleteCategoryInput,
  type RestoreCategoryInput,
  type UpdateCategoryInput,
} from '@/db/repositories/categories-repo';
import type { Category, CategoryKind } from '@/domain/categories';
import type { SafeSource, SafeTrigger } from '@/domain/errors';
import type { ServiceResult } from '@/services/results';
import {
  contextOptions,
  createServiceRunner,
  mapDbResult,
  queryOperationOptions,
  writeOperationOptions,
} from '@/services/results';
import { takeClockSnapshot, type BaseServiceDeps } from '@/services/service-helpers';

export interface ListCategoriesOptions {
  readonly kind?: CategoryKind;
  readonly includeArchived?: boolean;
  readonly source?: SafeSource;
  readonly trigger?: SafeTrigger;
}

export interface ReadCategoryOptions {
  readonly source?: SafeSource;
  readonly trigger?: SafeTrigger;
}

export interface CreateCategoryServiceInput {
  readonly kind: string;
  readonly name: string;
  readonly iconKey: string;
  readonly colorKey: string;
  readonly source?: SafeSource;
}

export interface UpdateCategoryServiceInput {
  readonly categoryId: string;
  readonly kind?: string;
  readonly name?: string;
  readonly iconKey?: string;
  readonly colorKey?: string;
  readonly source?: SafeSource;
}

export interface CategoryWriteOptions {
  readonly source?: SafeSource;
  readonly trigger?: SafeTrigger;
}

export interface CategoryService {
  listCategories(options?: ListCategoriesOptions): Promise<ServiceResult<Category[]>>;
  listRecent(kind: CategoryKind, options?: ReadCategoryOptions): Promise<ServiceResult<Category[]>>;
  getCategory(
    categoryId: string,
    options?: ReadCategoryOptions,
  ): Promise<ServiceResult<Category | null>>;
  createCategory(input: CreateCategoryServiceInput): Promise<ServiceResult<Category>>;
  updateCategory(input: UpdateCategoryServiceInput): Promise<ServiceResult<Category>>;
  archiveCategory(
    categoryId: string,
    options?: CategoryWriteOptions,
  ): Promise<ServiceResult<Category>>;
  restoreCategory(
    categoryId: string,
    options?: CategoryWriteOptions,
  ): Promise<ServiceResult<Category>>;
  deleteCategory(
    categoryId: string,
    options?: CategoryWriteOptions,
  ): Promise<ServiceResult<{ readonly deletedId: string }>>;
  getReferenceCounts(
    categoryId: string,
    options?: ReadCategoryOptions,
  ): Promise<ServiceResult<CategoryReferenceCounts>>;
  canDelete(categoryId: string, options?: ReadCategoryOptions): Promise<ServiceResult<boolean>>;
}

function writeContext(
  options: CategoryWriteOptions | undefined,
  defaultSource: SafeSource,
): { readonly source: SafeSource; readonly trigger: SafeTrigger } {
  return {
    source: options?.source ?? defaultSource,
    trigger: options?.trigger ?? 'mutation',
  };
}

export function createCategoryService(deps: BaseServiceDeps): CategoryService {
  const runner = createServiceRunner(deps);

  return {
    listCategories(options?: ListCategoriesOptions): Promise<ServiceResult<Category[]>> {
      const filter: CategoryListFilter = {
        ...(options?.kind !== undefined ? { kind: options.kind } : {}),
        ...(options?.includeArchived !== undefined
          ? { includeArchived: options.includeArchived }
          : {}),
      };
      return runner.run(queryOperationOptions(contextOptions(options)), async () =>
        mapDbResult(await listCategoriesRepo(deps.db, filter)),
      );
    },

    listRecent(
      kind: CategoryKind,
      options?: ReadCategoryOptions,
    ): Promise<ServiceResult<Category[]>> {
      return runner.run(queryOperationOptions(contextOptions(options)), async () =>
        mapDbResult(await recentCategories(deps.db, kind)),
      );
    },

    getCategory(
      categoryId: string,
      options?: ReadCategoryOptions,
    ): Promise<ServiceResult<Category | null>> {
      return runner.run(queryOperationOptions(contextOptions(options)), async () =>
        mapDbResult(await getCategoryById(deps.db, categoryId)),
      );
    },

    createCategory(input: CreateCategoryServiceInput): Promise<ServiceResult<Category>> {
      const snapshot = takeClockSnapshot(deps.clock);
      const repoInput: CreateCategoryInput = {
        id: deps.ids.newId(),
        kind: input.kind,
        name: input.name,
        iconKey: input.iconKey,
        colorKey: input.colorKey,
        createdOn: snapshot.localDate,
        nowUtc: snapshot.nowUtc,
      };
      return runner.run(
        writeOperationOptions(
          'category.create',
          writeContext(
            input.source !== undefined ? { source: input.source } : undefined,
            'settings',
          ),
        ),
        async () => mapDbResult(await createCategoryRepo(deps.db, repoInput)),
      );
    },

    updateCategory(input: UpdateCategoryServiceInput): Promise<ServiceResult<Category>> {
      const snapshot = takeClockSnapshot(deps.clock);
      const repoInput: UpdateCategoryInput = {
        categoryId: input.categoryId,
        ...(input.kind !== undefined ? { kind: input.kind } : {}),
        ...(input.name !== undefined ? { name: input.name } : {}),
        ...(input.iconKey !== undefined ? { iconKey: input.iconKey } : {}),
        ...(input.colorKey !== undefined ? { colorKey: input.colorKey } : {}),
        nowUtc: snapshot.nowUtc,
      };
      return runner.run(
        writeOperationOptions(
          'category.update',
          writeContext(
            input.source !== undefined ? { source: input.source } : undefined,
            'settings',
          ),
        ),
        async () => mapDbResult(await updateCategoryRepo(deps.db, repoInput)),
      );
    },

    archiveCategory(
      categoryId: string,
      options?: CategoryWriteOptions,
    ): Promise<ServiceResult<Category>> {
      const snapshot = takeClockSnapshot(deps.clock);
      const repoInput: ArchiveCategoryInput = {
        categoryId,
        currentMonth: snapshot.monthKey,
        nowUtc: snapshot.nowUtc,
        newBudgetVersionId: deps.ids.newId(),
      };
      return runner.run(
        writeOperationOptions('category.archive', writeContext(options, 'settings')),
        async () => mapDbResult(await archiveCategoryRepo(deps.db, repoInput)),
      );
    },

    restoreCategory(
      categoryId: string,
      options?: CategoryWriteOptions,
    ): Promise<ServiceResult<Category>> {
      const snapshot = takeClockSnapshot(deps.clock);
      const repoInput: RestoreCategoryInput = {
        categoryId,
        nowUtc: snapshot.nowUtc,
      };
      return runner.run(
        writeOperationOptions('category.restore', writeContext(options, 'settings')),
        async () => mapDbResult(await restoreCategoryRepo(deps.db, repoInput)),
      );
    },

    deleteCategory(
      categoryId: string,
      options?: CategoryWriteOptions,
    ): Promise<ServiceResult<{ readonly deletedId: string }>> {
      const repoInput: DeleteCategoryInput = { categoryId };
      return runner.run(
        writeOperationOptions('category.delete', writeContext(options, 'settings')),
        async () => mapDbResult(await deleteCategoryRepo(deps.db, repoInput)),
      );
    },

    getReferenceCounts(
      categoryId: string,
      options?: ReadCategoryOptions,
    ): Promise<ServiceResult<CategoryReferenceCounts>> {
      return runner.run(queryOperationOptions(contextOptions(options)), async () =>
        mapDbResult(await getCategoryReferenceCounts(deps.db, categoryId)),
      );
    },

    canDelete(categoryId: string, options?: ReadCategoryOptions): Promise<ServiceResult<boolean>> {
      return runner.run(queryOperationOptions(contextOptions(options)), async () =>
        mapDbResult(await canDeleteCategoryRepo(deps.db, categoryId)),
      );
    },
  };
}
