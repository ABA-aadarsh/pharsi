import { APP_DIRECTORIES, createPlatformFailure, type FileExporter } from '@/platform/contracts';
import { IncidentCode, cancelled } from '@/domain/errors';
import { createEntry } from '@/db/repositories/entries-repo';
import { getSettings, updateLastBackupInfo } from '@/db/repositories/settings-repo';
import { createServiceEnv, serviceFailure } from './helpers';
import { ld, uuid } from './restore-fixtures';

async function seedCsvData(env: Awaited<ReturnType<typeof createServiceEnv>>): Promise<void> {
  const onboarding = await env.services.settings.completeOnboarding({
    themeMode: 'system',
    reminderEnabled: true,
    reminderHour: 21,
    reminderMinute: 0,
  });
  if (!onboarding.ok) throw new Error('onboarding seed failed');
  const entries = [
    {
      id: uuid(10),
      kind: 'expense' as const,
      amountMinor: 25_000,
      categoryId: 'preset_expense_food_drink',
      note: 'Lunch, "special"',
      occurredOn: '2030-01-01',
      createdAt: '2030-01-01T09:00:00.000Z',
    },
    {
      id: uuid(11),
      kind: 'expense' as const,
      amountMinor: 5_000,
      categoryId: 'preset_expense_transport',
      note: null,
      occurredOn: '2029-12-31',
      createdAt: '2030-01-01T09:10:00.000Z',
    },
    {
      id: uuid(12),
      kind: 'expense' as const,
      amountMinor: 12_550,
      categoryId: 'preset_expense_health',
      note: 'vitamins',
      occurredOn: '2030-01-01',
      createdAt: '2030-01-01T09:30:00.000Z',
    },
  ];
  for (const entry of entries) {
    const created = await createEntry(env.db, {
      id: entry.id,
      kind: entry.kind,
      amountMinor: entry.amountMinor,
      categoryId: entry.categoryId,
      note: entry.note,
      occurredOn: entry.occurredOn,
      today: ld('2030-01-01'),
      nowUtc: entry.createdAt,
    });
    if (!created.ok) throw new Error('entry seed failed');
  }
  // Archive the health category after its entry exists so the CSV must keep its name.
  await env.connection.run(
    "UPDATE categories SET is_archived = 1, archived_at = '2029-12-31T10:00:00.000Z', updated_at = '2029-12-31T10:00:00.000Z' WHERE id = 'preset_expense_health'",
  );
  const updated = await updateLastBackupInfo(env.db, {
    lastBackupAt: '2029-12-31T10:00:00.000Z',
    lastBackupFileName: 'older-backup.json',
    nowUtc: '2029-12-31T10:00:00.000Z',
  });
  if (!updated.ok) throw new Error('last backup seed failed');
}

describe('csv service (data, real sql.js + fake FileExporter)', () => {
  it('exports all entries with archived category names and never touches last-backup fields', async () => {
    const env = await createServiceEnv();
    await seedCsvData(env);
    const before = await getSettings(env.db);
    if (!before.ok || before.value === null) throw new Error('missing settings');

    const result = await env.services.csv.exportCsv({ source: 'backup', trigger: 'mutation' });
    if (!result.ok) throw new Error(`csv failed: ${serviceFailure(result).code}`);
    expect(result.value.fileName).toBe('pharsi-entries-20300101-154500.csv');

    expect(env.fileExporter.requests).toHaveLength(1);
    const request = env.fileExporter.requests[0];
    if (request === undefined) throw new Error('missing csv request');
    expect(request.fileName).toBe('pharsi-entries-20300101-154500.csv');
    expect(request.mimeType).toBe('text/csv');
    expect(request.tempDirectory).toEqual(APP_DIRECTORIES.exports);
    expect(request.failureCode).toBe(IncidentCode.CSV_EXPORT_FAILED);
    expect(request.verify?.(request.content)).toBe(true);
    expect(request.verify?.('Date,Type')).toBe(false);
    expect(
      request.verify?.('\uFEFFDate,Type,Category,Amount (Rs),Note\r\n2029-12-31,Expense,X,1.00,'),
    ).toBe(false);

    const content = request.content;
    expect(content.startsWith('\uFEFF')).toBe(true);
    expect(content).toContain('\r\n');
    const lines = content.slice(1).split('\r\n');
    expect(lines[0]).toBe('Date,Type,Category,Amount (Rs),Note');
    expect(lines[1]).toBe('2029-12-31,Expense,Transport,50.00,');
    expect(lines[2]).toBe('2030-01-01,Expense,Food & Drink,250.00,"Lunch, ""special"""');
    expect(lines[3]).toBe('2030-01-01,Expense,Health,125.50,vitamins');
    expect(lines[4]).toBe('');

    const after = await getSettings(env.db);
    if (!after.ok || after.value === null) throw new Error('missing settings');
    expect(after.value.lastBackupAt).toBe('2029-12-31T10:00:00.000Z');
    expect(after.value.lastBackupFileName).toBe('older-backup.json');
    expect(after.value.updatedAt).toBe('2029-12-31T10:00:00.000Z');

    const logs = await env.logger.readLogs();
    expect(logs.incidents).toHaveLength(0);
    expect(
      logs.traces.some(
        (trace) =>
          trace.operation === 'csv.export' && trace.event === 'operation' && trace.outcome === 'ok',
      ),
    ).toBe(true);
    env.close();
  });

  it('returns cancelled silently with no incident or data change', async () => {
    const env = await createServiceEnv();
    await seedCsvData(env);
    env.fileExporter.setNextOutcome({ ok: false, error: cancelled(), cleanupFailed: false });
    const result = await env.services.csv.exportCsv();
    expect(result.ok).toBe(false);
    if (result.ok) throw new Error('expected cancel');
    expect(result.error.kind).toBe('cancelled');
    const logs = await env.logger.readLogs();
    expect(logs.incidents).toHaveLength(0);
    expect(
      logs.traces.some(
        (trace) =>
          trace.operation === 'csv.export' &&
          trace.event === 'operation' &&
          trace.outcome === 'cancelled',
      ),
    ).toBe(true);
    const after = await getSettings(env.db);
    if (!after.ok || after.value === null) throw new Error('missing settings');
    expect(after.value.lastBackupAt).toBe('2029-12-31T10:00:00.000Z');
    env.close();
  });

  it('maps snapshot serialization failure to CSV_EXPORT_FAILED serialize', async () => {
    const env = await createServiceEnv();
    env.failNextQuery(new Error('SQLITE_IOERR: disk I/O error'));
    const failure = serviceFailure(await env.services.csv.exportCsv());
    expect(failure.code).toBe(IncidentCode.CSV_EXPORT_FAILED);
    expect(failure.context.phase).toBe('serialize');
    expect(env.fileExporter.requests).toHaveLength(0);
    const logs = await env.logger.readLogs();
    expect(logs.incidents).toHaveLength(1);
    expect(logs.incidents[0]).toMatchObject({
      code: IncidentCode.CSV_EXPORT_FAILED,
      operation: 'csv.export',
      correlationId: failure.correlationId,
    });
    env.close();
  });

  it.each(['temp_write', 'temp_verify', 'system_copy'] as const)(
    'maps exporter %s failure to CSV_EXPORT_FAILED with phase and cleanup trace',
    async (phase) => {
      const env = await createServiceEnv();
      await seedCsvData(env);
      env.fileExporter.setNextOutcome({
        ok: false,
        error: createPlatformFailure({
          code: IncidentCode.CSV_EXPORT_FAILED,
          context: { phase, reason: 'disk' },
        }),
        cleanupFailed: true,
      });
      const failure = serviceFailure(await env.services.csv.exportCsv());
      expect(failure.code).toBe(IncidentCode.CSV_EXPORT_FAILED);
      expect(failure.context.phase).toBe(phase);
      const logs = await env.logger.readLogs();
      expect(logs.incidents).toHaveLength(1);
      expect(logs.incidents[0]).toMatchObject({
        code: IncidentCode.CSV_EXPORT_FAILED,
        operation: 'csv.export',
        correlationId: failure.correlationId,
      });
      expect(
        logs.traces.some(
          (trace) =>
            trace.operation === 'csv.export' &&
            trace.event === 'step' &&
            trace.context.step === 'cleanup_temp',
        ),
      ).toBe(true);
      const after = await getSettings(env.db);
      if (!after.ok || after.value === null) throw new Error('missing settings');
      expect(after.value.lastBackupAt).toBe('2029-12-31T10:00:00.000Z');
      env.close();
    },
  );

  it('writes only a cleanup trace when temp cleanup fails after success', async () => {
    const env = await createServiceEnv();
    await seedCsvData(env);
    env.fileExporter.setNextOutcome({
      ok: true,
      value: { fileName: 'pharsi-entries-20300101-154500.csv' },
      cleanupFailed: true,
    });
    const result = await env.services.csv.exportCsv();
    if (!result.ok) throw new Error('expected csv success');
    const logs = await env.logger.readLogs();
    expect(logs.incidents).toHaveLength(0);
    expect(
      logs.traces.some(
        (trace) =>
          trace.operation === 'csv.export' &&
          trace.event === 'step' &&
          trace.context.step === 'cleanup_temp',
      ),
    ).toBe(true);
    env.close();
  });

  it('maps a rejected FileExporter call to CSV_EXPORT_FAILED with phase write', async () => {
    const throwingExporter: FileExporter = {
      saveTextFile: () => Promise.reject(new Error('exporter exploded')),
    };
    const env = await createServiceEnv({ fileExporter: throwingExporter });
    await seedCsvData(env);
    const failure = serviceFailure(await env.services.csv.exportCsv());
    expect(failure.code).toBe(IncidentCode.CSV_EXPORT_FAILED);
    expect(failure.context).toMatchObject({ phase: 'write', reason: 'unknown' });
    const logs = await env.logger.readLogs();
    expect(logs.incidents).toHaveLength(1);
    expect(logs.incidents[0]).toMatchObject({
      code: IncidentCode.CSV_EXPORT_FAILED,
      operation: 'csv.export',
      correlationId: failure.correlationId,
    });
    env.close();
  });

  it('maps CSV encoder failures (entry referencing a missing category) to CSV_EXPORT_FAILED serialize', async () => {
    const env = await createServiceEnv();
    await env.services.settings.completeOnboarding({
      themeMode: 'system',
      reminderEnabled: true,
      reminderHour: 21,
      reminderMinute: 0,
    });
    await env.connection.exec('PRAGMA foreign_keys = OFF');
    await env.connection.run(
      `INSERT INTO entries (id, kind, amount_minor, category_id, note, occurred_on, created_at, updated_at)
       VALUES (?, 'expense', 5000, 'missing_category', NULL, '2030-01-01', ?, ?)`,
      [uuid(90), '2030-01-01T09:00:00.000Z', '2030-01-01T09:00:00.000Z'],
    );
    const failure = serviceFailure(await env.services.csv.exportCsv());
    expect(failure.code).toBe(IncidentCode.CSV_EXPORT_FAILED);
    expect(failure.context.phase).toBe('serialize');
    expect(env.fileExporter.requests).toHaveLength(0);
    const logs = await env.logger.readLogs();
    expect(logs.incidents).toHaveLength(1);
    env.close();
  });
});
