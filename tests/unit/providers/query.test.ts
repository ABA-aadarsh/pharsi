import { ok, err } from '@/domain/result';
import { IncidentCode, cancelled, validationError } from '@/domain/errors';
import { buildIncidentNoticeView } from '@/copy/presenters';
import { en } from '@/copy/en';
import {
  createAppQueryClient,
  fallbackNoticeView,
  incidentViewFromError,
  incidentViewFromFailure,
  incidentViewFromUnknown,
  invalidateAfterWrite,
  invalidateLocalDateQueries,
  invalidateReminderState,
  queryKeys,
  runServiceMutation,
  toAppError,
  toAppFailure,
} from '@/providers/query';
import { makeAppFailure } from '../../helpers/ui';

describe('React Query configuration and keys', () => {
  it('configures retry off, no focus refetch, 5 minute gc time', () => {
    const client = createAppQueryClient();
    const defaults = client.getDefaultOptions();
    expect(defaults.queries?.retry).toBe(false);
    expect(defaults.queries?.refetchOnWindowFocus).toBe(false);
    expect(defaults.queries?.gcTime).toBe(5 * 60_000);
    expect(defaults.mutations?.retry).toBe(false);
    client.clear();
  });

  it('exposes the architecture query key constants', () => {
    expect(queryKeys.entries.today('2026-12-17')).toEqual(['entries', 'today', '2026-12-17']);
    expect(queryKeys.entries.history(202612)).toEqual(['entries', 'history', 202612]);
    expect(queryKeys.entries.history(202612)).toHaveLength(3);
    expect(queryKeys.entries.byId('id-1')).toEqual(['entries', 'byId', 'id-1']);
    expect(queryKeys.categories.all).toEqual(['categories']);
    expect(queryKeys.categories.list('expense')).toEqual(['categories', 'expense']);
    expect(queryKeys.categories.list()).toEqual(['categories']);
    expect(queryKeys.categories.recent('expense')).toEqual(['categories', 'recent', 'expense']);
    expect(queryKeys.budgets.thisMonth(202612)).toEqual(['budgets', 'thisMonth', 202612]);
    expect(queryKeys.budgets.history('overall')).toEqual(['budgets', 'history', 'overall']);
    expect(queryKeys.budgets.editor('food')).toEqual(['budgets', 'editor', 'food']);
    expect(queryKeys.settings).toEqual(['settings']);
    expect(queryKeys.diagnostics).toEqual(['diagnostics']);
    expect(queryKeys.reminderState).toEqual(['reminderState']);
    expect(queryKeys.backupStatus).toEqual(['backupStatus']);
    expect(queryKeys.capture.all).toEqual(['capture']);
    expect(queryKeys.capture.settings).toEqual(['capture', 'settings']);
  });

  it('invalidates the four write prefixes and local-date/reminder queries', async () => {
    const client = createAppQueryClient();
    const spy = jest.spyOn(client, 'invalidateQueries');
    await invalidateAfterWrite(client);
    expect(spy).toHaveBeenCalledTimes(4);
    for (const prefix of [['entries'], ['categories'], ['budgets'], ['settings']]) {
      expect(spy).toHaveBeenCalledWith({ queryKey: prefix });
    }
    spy.mockClear();
    await invalidateLocalDateQueries(client);
    expect(spy).toHaveBeenCalledWith({ queryKey: ['entries'] });
    expect(spy).toHaveBeenCalledWith({ queryKey: ['budgets'] });
    spy.mockClear();
    await invalidateReminderState(client);
    expect(spy).toHaveBeenCalledWith({ queryKey: ['reminderState'] });
    spy.mockRestore();
    client.clear();
  });
});

describe('service result and notice helpers', () => {
  it('runs throwing mutations and returns unwrapped values', async () => {
    await expect(runServiceMutation(() => Promise.resolve(ok(42)))).resolves.toBe(42);
    const failure = makeAppFailure();
    await expect(runServiceMutation(() => Promise.resolve(err(failure)))).rejects.toMatchObject({
      kind: 'failure',
      code: failure.code,
      incidentId: failure.incidentId,
    });
  });

  it('extracts typed errors from thrown values', () => {
    const failure = makeAppFailure();
    const validation = validationError('name_in_use');
    const cancel = cancelled();
    expect(toAppFailure(failure)).toBe(failure);
    expect(toAppFailure(validation)).toBeNull();
    expect(toAppFailure(new Error('plain'))).toBeNull();
    expect(toAppError(failure)).toBe(failure);
    expect(toAppError(validation)).toBe(validation);
    expect(toAppError(cancel)).toBe(cancel);
    expect(toAppError('nope')).toBeNull();
  });

  it('builds safe notice views and fallback views', () => {
    const failure = makeAppFailure({ code: IncidentCode.DB_OPEN_FAILED });
    const view = incidentViewFromFailure(failure);
    expect(view).toEqual(
      buildIncidentNoticeView({
        code: failure.code,
        incidentId: failure.incidentId,
        summary: failure.summary,
      }),
    );
    expect(view.codeLine).toContain('DB_OPEN_FAILED');
    expect(incidentViewFromError(failure)).toEqual(view);
    expect(incidentViewFromError(validationError('name_required'))).toBeNull();
    expect(incidentViewFromUnknown(new Error('raw secret'))).toEqual(fallbackNoticeView());
    expect(incidentViewFromUnknown(failure)).toEqual(view);
    expect(fallbackNoticeView()).toMatchObject({
      code: IncidentCode.UNEXPECTED_ERROR,
      title: en.incident.unknownTitle,
      body: en.incident.unknownBody,
      codeLine: '',
    });
  });
});
