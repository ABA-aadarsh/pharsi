/**
 * React Query configuration, typed query keys, throwing helpers, and
 * invalidation rules (architecture spec §5, §5.1).
 */
import { QueryClient } from '@tanstack/react-query';
import { en } from '@/copy/en';
import { buildIncidentNoticeView, type IncidentNoticeView } from '@/copy/presenters';
import {
  isAppFailure,
  isCancelled,
  isValidationError,
  type AppError,
  type AppFailure,
  type Cancelled,
} from '@/domain/errors';
import { unwrapServiceResult, type ServiceResult } from '@/services/results';

export { runServiceQuery, unwrapServiceResult } from '@/services/results';

/** Typed query key constants (architecture §5). */
export const queryKeys = {
  entries: {
    all: ['entries'] as const,
    today: (localDate: string) => ['entries', 'today', localDate] as const,
    history: (monthKey: number) => ['entries', 'history', monthKey] as const,
    byId: (id: string) => ['entries', 'byId', id] as const,
  },
  categories: {
    all: ['categories'] as const,
    list: (kind?: string) =>
      kind === undefined ? (['categories'] as const) : (['categories', kind] as const),
    recent: (kind: string) => ['categories', 'recent', kind] as const,
  },
  budgets: {
    all: ['budgets'] as const,
    thisMonth: (monthKey: number) => ['budgets', 'thisMonth', monthKey] as const,
    history: (scopeId: string) => ['budgets', 'history', scopeId] as const,
    editor: (scopeId: string) => ['budgets', 'editor', scopeId] as const,
  },
  settings: ['settings'] as const,
  diagnostics: ['diagnostics'] as const,
  reminderState: ['reminderState'] as const,
  backupStatus: ['backupStatus'] as const,
  capture: {
    all: ['capture'] as const,
    settings: ['capture', 'settings'] as const,
  },
} as const;

/** QueryClient with retries disabled, no focus refetch, and 5-minute GC time. */
export function createAppQueryClient(): QueryClient {
  return new QueryClient({
    defaultOptions: {
      queries: {
        retry: false,
        refetchOnWindowFocus: false,
        gcTime: 5 * 60_000,
      },
      mutations: {
        retry: false,
      },
    },
  });
}

const WRITE_INVALIDATION_PREFIXES = [
  queryKeys.entries.all,
  queryKeys.categories.all,
  queryKeys.budgets.all,
  queryKeys.settings,
] as const;

/** After any successful write invalidate entries, categories, budgets, settings. */
export async function invalidateAfterWrite(queryClient: QueryClient): Promise<void> {
  await Promise.all(
    WRITE_INVALIDATION_PREFIXES.map((queryKey) => queryClient.invalidateQueries({ queryKey })),
  );
}

/** Local-date-derived queries refreshed when the local date changes. */
export async function invalidateLocalDateQueries(queryClient: QueryClient): Promise<void> {
  await Promise.all([
    queryClient.invalidateQueries({ queryKey: queryKeys.entries.all }),
    queryClient.invalidateQueries({ queryKey: queryKeys.budgets.all }),
  ]);
}

/** Refresh the reminder state query after reconcile/foreground actions. */
export async function invalidateReminderState(queryClient: QueryClient): Promise<void> {
  await queryClient.invalidateQueries({ queryKey: queryKeys.reminderState });
}

/** Mutation helper for screens: runs a service call and throws the typed error. */
export async function runServiceMutation<T>(execute: () => Promise<ServiceResult<T>>): Promise<T> {
  return unwrapServiceResult(await execute());
}

/** Extract the typed AppFailure carried by a thrown query/mutation error. */
export function toAppFailure(error: unknown): AppFailure | null {
  return isAppFailure(error) ? error : null;
}

/** Extract the typed AppError or cancellation carried by a thrown error. */
export function toAppError(error: unknown): AppError | Cancelled | null {
  if (isAppFailure(error) || isValidationError(error) || isCancelled(error)) return error;
  return null;
}

/** Plain fallback view used when no incident record exists (never raw errors). */
export function fallbackNoticeView(): IncidentNoticeView {
  return {
    code: 'UNEXPECTED_ERROR',
    incidentId: '',
    shortRef: '',
    title: en.incident.unknownTitle,
    body: en.incident.unknownBody,
    codeLine: '',
    technicalSummary: null,
    known: false,
  };
}

export function incidentViewFromFailure(failure: AppFailure): IncidentNoticeView {
  return buildIncidentNoticeView({
    code: failure.code,
    incidentId: failure.incidentId,
    summary: failure.summary,
  });
}

/**
 * Build a safe notice view from an error value. AppFailure carries its real
 * incident reference; validation/cancelled/unknown values get the generic
 * fallback view with no code line.
 */
export function incidentViewFromUnknown(error: unknown): IncidentNoticeView {
  const failure = toAppFailure(error);
  return failure !== null ? incidentViewFromFailure(failure) : fallbackNoticeView();
}

/** Notice view for a failed service Result, or null for non-incident outcomes. */
export function incidentViewFromError(error: unknown): IncidentNoticeView | null {
  const failure = toAppFailure(error);
  return failure !== null ? incidentViewFromFailure(failure) : null;
}
