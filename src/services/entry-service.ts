/**
 * Entry service (domain spec §8.2; FR-010 to FR-018, FR-040 to FR-043).
 *
 * Create/update/delete validate through the repository/domain and run inside
 * runOperation boundaries. Reads return view data for Today, History, and the
 * edit screen. All local dates derive from the injected clock and its zone.
 */
import { mappedFailure } from '@/core/operations';
import {
  createEntry as createEntryRepo,
  deleteEntry as deleteEntryRepo,
  getEntryById,
  getEntryDateRange,
  listEntriesForDate,
  listEntriesForMonth,
  updateEntry as updateEntryRepo,
  type CreateEntryInput,
  type UpdateEntryInput,
  type UpdateEntryOutcome,
} from '@/db/repositories/entries-repo';
import { getCategoryById, listCategories } from '@/db/repositories/categories-repo';
import { monthLabelLong, parseMonthKey, type LocalDate, type MonthKey } from '@/domain/dates';
import {
  IncidentCode,
  validationError,
  type AppFailure,
  type SafeSource,
  type SafeTrigger,
} from '@/domain/errors';
import {
  earliestHistoryMonth,
  summarizeEntries,
  type Entry,
  type EntryKind,
  type EntryTotals,
} from '@/domain/entries';
import { ok, err } from '@/domain/result';
import { isKind } from '@/domain/validation';
import type { Category } from '@/domain/categories';
import type { ServiceResult } from '@/services/results';
import {
  contextOptions,
  createServiceRunner,
  mapDbResult,
  queryOperationOptions,
  writeOperationOptions,
} from '@/services/results';
import {
  loadSettingsRow,
  takeClockSnapshot,
  type BaseServiceDeps,
} from '@/services/service-helpers';

export interface EntryView {
  readonly entry: Entry;
  readonly category: Category;
}

export interface TodayView {
  readonly localDate: LocalDate;
  readonly entries: readonly EntryView[];
  readonly totals: EntryTotals;
}

export interface HistoryQueryInput {
  readonly monthKey: number;
  readonly kind?: EntryKind;
  readonly categoryId?: string;
  readonly source?: SafeSource;
  readonly trigger?: SafeTrigger;
}

export interface HistoryView {
  readonly localDate: LocalDate;
  readonly monthKey: MonthKey;
  readonly monthLabelLong: string;
  readonly currentMonthKey: MonthKey;
  readonly earliestMonthKey: MonthKey;
  readonly canGoPrevious: boolean;
  readonly canGoNext: boolean;
  readonly summary: EntryTotals;
  readonly entries: readonly EntryView[];
  readonly categoryOptions: readonly Category[];
  readonly kind: EntryKind | null;
  readonly categoryId: string | null;
}

export interface ReadEntryOptions {
  readonly source?: SafeSource;
  readonly trigger?: SafeTrigger;
}

export interface CreateEntryServiceInput {
  readonly kind: string;
  readonly amountMinor: number;
  readonly categoryId: string;
  readonly note: string | null;
  readonly occurredOn: string;
  readonly source?: SafeSource;
}

export interface UpdateEntryServiceInput {
  readonly id: string;
  readonly kind: string;
  readonly amountMinor: number;
  readonly categoryId: string;
  readonly note: string | null;
  readonly occurredOn: string;
  readonly source?: SafeSource;
}

export interface EntryWriteOptions {
  readonly source?: SafeSource;
  readonly trigger?: SafeTrigger;
}

export interface EntryService {
  createEntry(input: CreateEntryServiceInput): Promise<ServiceResult<Entry>>;
  updateEntry(input: UpdateEntryServiceInput): Promise<ServiceResult<UpdateEntryOutcome>>;
  deleteEntry(
    id: string,
    options?: EntryWriteOptions,
  ): Promise<ServiceResult<{ readonly deleted: boolean }>>;
  getEntry(id: string, options?: ReadEntryOptions): Promise<ServiceResult<EntryView | null>>;
  getTodayView(options?: ReadEntryOptions): Promise<ServiceResult<TodayView>>;
  getHistoryView(input: HistoryQueryInput): Promise<ServiceResult<HistoryView>>;
}

function joinEntriesWithCategories(
  entries: readonly Entry[],
  categories: readonly Category[],
): readonly EntryView[] | null {
  const byId = new Map<string, Category>();
  for (const category of categories) byId.set(category.id, category);
  const views: EntryView[] = [];
  for (const entry of entries) {
    const category = byId.get(entry.categoryId);
    if (category === undefined) return null;
    views.push({ entry, category });
  }
  return views;
}

function orderHistoryCategoryOptions(categories: readonly Category[]): readonly Category[] {
  return [...categories].sort((a, b) => {
    if (a.kind !== b.kind) return a.kind === 'expense' ? -1 : 1;
    if (a.isArchived !== b.isArchived) return a.isArchived ? 1 : -1;
    if (a.nameKey < b.nameKey) return -1;
    if (a.nameKey > b.nameKey) return 1;
    return a.id.localeCompare(b.id);
  });
}

function missingCategoryFailure(): AppFailure {
  return mappedFailure(IncidentCode.DB_QUERY_FAILED, { phase: 'query', reason: 'unknown' });
}

export function createEntryService(deps: BaseServiceDeps): EntryService {
  const runner = createServiceRunner(deps);

  return {
    createEntry(input: CreateEntryServiceInput): Promise<ServiceResult<Entry>> {
      const snapshot = takeClockSnapshot(deps.clock);
      const repoInput: CreateEntryInput = {
        id: deps.ids.newId(),
        kind: input.kind,
        amountMinor: input.amountMinor,
        categoryId: input.categoryId,
        note: input.note,
        occurredOn: input.occurredOn,
        today: snapshot.localDate,
        nowUtc: snapshot.nowUtc,
      };
      return runner.run(
        writeOperationOptions('entry.create', {
          source: input.source ?? 'add',
          trigger: 'mutation',
        }),
        async () => mapDbResult(await createEntryRepo(deps.db, repoInput)),
      );
    },

    updateEntry(input: UpdateEntryServiceInput): Promise<ServiceResult<UpdateEntryOutcome>> {
      const snapshot = takeClockSnapshot(deps.clock);
      const repoInput: UpdateEntryInput = {
        id: input.id,
        kind: input.kind,
        amountMinor: input.amountMinor,
        categoryId: input.categoryId,
        note: input.note,
        occurredOn: input.occurredOn,
        today: snapshot.localDate,
        nowUtc: snapshot.nowUtc,
      };
      return runner.run(
        writeOperationOptions('entry.update', {
          source: input.source ?? 'edit',
          trigger: 'mutation',
        }),
        async () => mapDbResult(await updateEntryRepo(deps.db, repoInput)),
      );
    },

    deleteEntry(
      id: string,
      options?: EntryWriteOptions,
    ): Promise<ServiceResult<{ readonly deleted: boolean }>> {
      return runner.run(
        writeOperationOptions('entry.delete', {
          source: options?.source ?? 'edit',
          trigger: options?.trigger ?? 'mutation',
        }),
        async () => mapDbResult(await deleteEntryRepo(deps.db, id)),
      );
    },

    getEntry(id: string, options?: ReadEntryOptions): Promise<ServiceResult<EntryView | null>> {
      return runner.run(queryOperationOptions(contextOptions(options)), async () => {
        const entryResult = await getEntryById(deps.db, id);
        if (!entryResult.ok) return mapDbResult(entryResult);
        if (entryResult.value === null) return ok(null);
        const categoryResult = await getCategoryById(deps.db, entryResult.value.categoryId);
        if (!categoryResult.ok) return mapDbResult(categoryResult);
        if (categoryResult.value === null) return err(missingCategoryFailure());
        return ok({ entry: entryResult.value, category: categoryResult.value });
      });
    },

    getTodayView(options?: ReadEntryOptions): Promise<ServiceResult<TodayView>> {
      return runner.run(queryOperationOptions(contextOptions(options)), async () => {
        const snapshot = takeClockSnapshot(deps.clock);
        const entriesResult = await listEntriesForDate(deps.db, {
          occurredOn: snapshot.localDate,
        });
        if (!entriesResult.ok) return mapDbResult(entriesResult);
        const categoriesResult = await listCategories(deps.db);
        if (!categoriesResult.ok) return mapDbResult(categoriesResult);
        const views = joinEntriesWithCategories(entriesResult.value, categoriesResult.value);
        if (views === null) return err(missingCategoryFailure());
        return ok({
          localDate: snapshot.localDate,
          entries: views,
          totals: summarizeEntries(entriesResult.value),
        });
      });
    },

    getHistoryView(input: HistoryQueryInput): Promise<ServiceResult<HistoryView>> {
      return runner.run(queryOperationOptions(contextOptions(input)), async () => {
        const monthKey = parseMonthKey(input.monthKey);
        if (monthKey === null) {
          return err(validationError('input_invalid', { field: 'monthKey' }));
        }
        if (input.kind !== undefined && !isKind(input.kind)) {
          return err(validationError('kind_invalid', { field: 'kind' }));
        }
        const kind: EntryKind | null = input.kind ?? null;
        const categoryId = input.categoryId ?? null;

        const snapshot = takeClockSnapshot(deps.clock);
        const settingsResult = await loadSettingsRow(deps.db);
        if (!settingsResult.ok) return settingsResult;
        const trackingStartedOn: LocalDate =
          settingsResult.value.trackingStartedOn ?? snapshot.localDate;

        const allEntriesResult = await listEntriesForMonth(deps.db, { monthKey });
        if (!allEntriesResult.ok) return mapDbResult(allEntriesResult);
        const allEntries = allEntriesResult.value;

        const categoriesResult = await listCategories(deps.db);
        if (!categoriesResult.ok) return mapDbResult(categoriesResult);
        const allViews = joinEntriesWithCategories(allEntries, categoriesResult.value);
        if (allViews === null) return err(missingCategoryFailure());

        const monthCategories: Category[] = [];
        const seenCategoryIds = new Set<string>();
        for (const view of allViews) {
          if (!seenCategoryIds.has(view.category.id)) {
            seenCategoryIds.add(view.category.id);
            monthCategories.push(view.category);
          }
        }
        const views = allViews.filter(
          (view) =>
            (kind === null || view.entry.kind === kind) &&
            (categoryId === null || view.entry.categoryId === categoryId),
        );

        const rangeResult = await getEntryDateRange(deps.db);
        if (!rangeResult.ok) return mapDbResult(rangeResult);
        const minDate = rangeResult.value.min;
        const earliestMonthKey = earliestHistoryMonth(
          trackingStartedOn,
          minDate !== null ? [{ occurredOn: minDate }] : [],
        );
        const currentMonthKey = snapshot.monthKey;

        return ok({
          localDate: snapshot.localDate,
          monthKey,
          monthLabelLong: monthLabelLong(monthKey),
          currentMonthKey,
          earliestMonthKey,
          canGoPrevious: monthKey > earliestMonthKey,
          canGoNext: monthKey < currentMonthKey,
          summary: summarizeEntries(allEntries),
          entries: views,
          categoryOptions: orderHistoryCategoryOptions(monthCategories),
          kind,
          categoryId,
        });
      });
    },
  };
}
