import { APP_DIRECTORIES, createPlatformFailure, type FileExporter } from '@/platform/contracts';
import { cancelled, IncidentCode } from '@/domain/errors';
import { createEntry } from '@/db/repositories/entries-repo';
import { getSettings } from '@/db/repositories/settings-repo';
import { replaceCaptureSources } from '@/db/repositories/capture-repo';
import { parseBackupText } from '@/core/backup-codec';
import { ld } from '../helpers/fixtures';
import { createServiceEnv, serviceFailure } from './helpers';
import { FIXED_CLOCK_ISO, TEST_TODAY, uuid } from './restore-fixtures';

async function seedOnboardedWithEntry(
  env: Awaited<ReturnType<typeof createServiceEnv>>,
): Promise<void> {
  const onboarding = await env.services.settings.completeOnboarding({
    themeMode: 'system',
    reminderEnabled: true,
    reminderHour: 21,
    reminderMinute: 0,
  });
  if (!onboarding.ok) throw new Error('onboarding seed failed');
  const entry = await createEntry(env.db, {
    id: uuid(10),
    kind: 'expense',
    amountMinor: 25_000,
    categoryId: 'preset_expense_food_drink',
    note: null,
    occurredOn: '2030-01-01',
    today: ld('2030-01-01'),
    nowUtc: FIXED_CLOCK_ISO,
  });
  if (!entry.ok) throw new Error('entry seed failed');
}

describe('backup service (data, real sql.js + fake FileExporter)', () => {
  it('exports a snapshot, saves via FileExporter, and records last backup metadata', async () => {
    const env = await createServiceEnv();
    await seedOnboardedWithEntry(env);
    const before = await getSettings(env.db);
    if (!before.ok || before.value === null) throw new Error('missing settings');

    const result = await env.services.backup.exportBackup({ source: 'backup' });
    if (!result.ok) throw new Error(`backup failed: ${serviceFailure(result).code}`);
    expect(result.value.outcome).toBe('saved');
    if (result.value.outcome !== 'saved') throw new Error('expected saved');
    expect(result.value.fileName).toBe('pharsi-backup-20300101-154500.json');
    expect(result.value.savedAt).toBe(FIXED_CLOCK_ISO);

    expect(env.fileExporter.requests).toHaveLength(1);
    const request = env.fileExporter.requests[0];
    if (request === undefined) throw new Error('missing export request');
    expect(request.fileName).toBe('pharsi-backup-20300101-154500.json');
    expect(request.mimeType).toBe('application/json');
    expect(request.tempDirectory).toEqual(APP_DIRECTORIES.exports);
    expect(request.failureCode).toBe(IncidentCode.BACKUP_WRITE_FAILED);
    expect(request.content.startsWith('\uFEFF')).toBe(false);
    expect(request.content.endsWith('\n')).toBe(true);
    expect(request.content).toContain('\n  "formatVersion": 2,');
    expect(request.content).toContain('\n      "captureSources": []\n');
    expect(request.content).not.toContain('nameKey');
    expect(request.content).not.toContain('targetKey');
    expect(request.content).not.toContain('lastBackupAt');
    expect(request.content).not.toContain('onboardingCompletedAt');
    expect(request.verify?.(request.content)).toBe(true);
    expect(request.verify?.('{not-json')).toBe(false);
    const parsed = parseBackupText(request.content, { today: TEST_TODAY });
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(parsed.value.formatVersion).toBe(2);
      expect(parsed.value.data.settings.captureSources).toEqual([]);
      expect(parsed.value.counts.entries).toBe(1);
      expect(parsed.value.counts.categories).toBe(19);
      expect(parsed.value.exportedAt).toBe(FIXED_CLOCK_ISO);
    }

    const after = await getSettings(env.db);
    if (!after.ok || after.value === null) throw new Error('missing settings');
    expect(after.value.lastBackupAt).toBe(FIXED_CLOCK_ISO);
    expect(after.value.lastBackupFileName).toBe('pharsi-backup-20300101-154500.json');
    expect(after.value.updatedAt).toBe(FIXED_CLOCK_ISO);

    const logs = await env.logger.readLogs();
    expect(logs.incidents).toHaveLength(0);
    expect(
      logs.traces.some(
        (trace) =>
          trace.operation === 'backup.export' &&
          trace.event === 'operation' &&
          trace.outcome === 'ok',
      ),
    ).toBe(true);
    env.close();
  });

  it('exports v2 with sorted watched capture sources and passes the v2 self-check', async () => {
    const env = await createServiceEnv();
    await seedOnboardedWithEntry(env);
    const seeded = await replaceCaptureSources(env.db, {
      packages: ['com.example.wallet', 'com.example.bank'],
      nowUtc: FIXED_CLOCK_ISO,
    });
    if (!seeded.ok) throw new Error('capture source seed failed');

    const result = await env.services.backup.exportBackup({ source: 'backup' });
    if (!result.ok) throw new Error(`backup failed: ${serviceFailure(result).code}`);
    expect(result.value.outcome).toBe('saved');
    const request = env.fileExporter.requests[0];
    if (request === undefined) throw new Error('missing export request');

    const parsedJson = JSON.parse(request.content) as {
      formatVersion: number;
      data: { settings: { captureSources: string[] } };
    };
    expect(parsedJson.formatVersion).toBe(2);
    expect(parsedJson.data.settings.captureSources).toEqual([
      'com.example.bank',
      'com.example.wallet',
    ]);
    expect(request.content).toContain(
      '"captureSources": [\n        "com.example.bank",\n        "com.example.wallet"\n      ]',
    );
    expect(request.verify?.(request.content)).toBe(true);
    const parsed = parseBackupText(request.content, { today: TEST_TODAY });
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(parsed.value.formatVersion).toBe(2);
      expect(parsed.value.data.settings.captureSources).toEqual([
        'com.example.bank',
        'com.example.wallet',
      ]);
    }
    const logs = await env.logger.readLogs();
    expect(logs.incidents).toHaveLength(0);
    env.close();
  });

  it('returns cancelled with no timestamp change and no incident', async () => {
    const env = await createServiceEnv();
    await seedOnboardedWithEntry(env);
    env.fileExporter.setNextOutcome({
      ok: false,
      error: cancelled(),
      cleanupFailed: false,
    });
    const result = await env.services.backup.exportBackup();
    if (!result.ok) throw new Error('expected typed cancelled result');
    expect(result.value).toEqual({ outcome: 'cancelled' });
    const settings = await getSettings(env.db);
    if (!settings.ok || settings.value === null) throw new Error('missing settings');
    expect(settings.value.lastBackupAt).toBeNull();
    expect(settings.value.lastBackupFileName).toBeNull();
    const logs = await env.logger.readLogs();
    expect(logs.incidents).toHaveLength(0);
    expect(
      logs.traces.some(
        (trace) =>
          trace.operation === 'backup.export' &&
          trace.event === 'operation' &&
          trace.outcome === 'cancelled',
      ),
    ).toBe(true);
    env.close();
  });

  it('maps missing tracking start and snapshot read failures to BACKUP_SERIALIZE_FAILED', async () => {
    const fresh = await createServiceEnv();
    const missing = serviceFailure(await fresh.services.backup.exportBackup());
    expect(missing.code).toBe(IncidentCode.BACKUP_SERIALIZE_FAILED);
    expect(missing.context).toMatchObject({ phase: 'serialize', reason: 'invalid_settings' });
    expect(fresh.fileExporter.requests).toHaveLength(0);
    const firstLogs = await fresh.logger.readLogs();
    expect(firstLogs.incidents).toHaveLength(1);
    fresh.close();

    const env = await createServiceEnv();
    await seedOnboardedWithEntry(env);
    env.failNextQuery(new Error('SQLITE_IOERR: disk I/O error'));
    const failure = serviceFailure(await env.services.backup.exportBackup());
    expect(failure.code).toBe(IncidentCode.BACKUP_SERIALIZE_FAILED);
    expect(failure.context.phase).toBe('serialize');
    expect(env.fileExporter.requests).toHaveLength(0);
    const logs = await env.logger.readLogs();
    expect(logs.incidents).toHaveLength(1);
    expect(logs.incidents[0]).toMatchObject({
      code: IncidentCode.BACKUP_SERIALIZE_FAILED,
      operation: 'backup.export',
      correlationId: failure.correlationId,
    });
    env.close();
  });

  it.each(['temp_write', 'temp_verify', 'system_copy'] as const)(
    'maps exporter %s failure to BACKUP_WRITE_FAILED without timestamp update',
    async (phase) => {
      const env = await createServiceEnv();
      await seedOnboardedWithEntry(env);
      env.fileExporter.setNextOutcome({
        ok: false,
        error: createPlatformFailure({
          code: IncidentCode.BACKUP_WRITE_FAILED,
          context: { phase, reason: 'disk' },
        }),
        cleanupFailed: true,
      });
      const failure = serviceFailure(await env.services.backup.exportBackup());
      expect(failure.code).toBe(IncidentCode.BACKUP_WRITE_FAILED);
      expect(failure.context.phase).toBe(phase);
      const settings = await getSettings(env.db);
      if (!settings.ok || settings.value === null) throw new Error('missing settings');
      expect(settings.value.lastBackupAt).toBeNull();
      const logs = await env.logger.readLogs();
      expect(logs.incidents).toHaveLength(1);
      expect(logs.incidents[0]).toMatchObject({
        code: IncidentCode.BACKUP_WRITE_FAILED,
        operation: 'backup.export',
        correlationId: failure.correlationId,
      });
      expect(
        logs.traces.some(
          (trace) =>
            trace.event === 'step' &&
            trace.context.step === 'cleanup_temp' &&
            trace.operation === 'backup.export',
        ),
      ).toBe(true);
      env.close();
    },
  );

  it('reports partial success and one incident when the timestamp update fails after save', async () => {
    const env = await createServiceEnv();
    await seedOnboardedWithEntry(env);
    // Let the five snapshot reads succeed, then fail the timestamp update query.
    env.failQueryAfter(5, new Error('SQLITE_IOERR: disk I/O error'));

    const result = await env.services.backup.exportBackup({ source: 'backup' });
    if (!result.ok) throw new Error('partial success must not be a failed result');
    expect(result.value.outcome).toBe('partial');
    if (result.value.outcome !== 'partial') throw new Error('expected partial');
    expect(result.value.fileName).toBe('pharsi-backup-20300101-154500.json');
    expect(result.value.savedAt).toBe(FIXED_CLOCK_ISO);
    expect(result.value.failure).toMatchObject({
      code: IncidentCode.BACKUP_TIMESTAMP_UPDATE_FAILED,
      operation: 'backup.export',
    });
    expect(result.value.failure.context.phase).toBe('write');
    expect(env.fileExporter.requests).toHaveLength(1);

    const settings = await getSettings(env.db);
    if (!settings.ok || settings.value === null) throw new Error('missing settings');
    expect(settings.value.lastBackupAt).toBeNull();
    expect(settings.value.lastBackupFileName).toBeNull();

    const logs = await env.logger.readLogs();
    expect(logs.incidents).toHaveLength(1);
    expect(logs.incidents[0]).toMatchObject({
      code: IncidentCode.BACKUP_TIMESTAMP_UPDATE_FAILED,
      operation: 'backup.export',
      incidentId: result.value.failure.incidentId,
      correlationId: result.value.failure.correlationId,
    });
    expect(logs.traces.some((trace) => trace.outcome === 'failed')).toBe(true);
    env.close();
  });

  it('emits only a cleanup trace when cleanup fails after a saved backup', async () => {
    const env = await createServiceEnv();
    await seedOnboardedWithEntry(env);
    env.fileExporter.setNextOutcome({
      ok: true,
      value: { fileName: 'pharsi-backup-20300101-154500.json' },
      cleanupFailed: true,
    });
    const result = await env.services.backup.exportBackup({
      source: 'backup',
      trigger: 'mutation',
    });
    if (!result.ok || result.value.outcome !== 'saved') throw new Error('expected saved');
    const logs = await env.logger.readLogs();
    expect(logs.incidents).toHaveLength(0);
    expect(
      logs.traces.some(
        (trace) =>
          trace.operation === 'backup.export' &&
          trace.event === 'step' &&
          trace.context.step === 'cleanup_temp' &&
          trace.outcome === 'info',
      ),
    ).toBe(true);
    env.close();
  });

  it('maps an invalid serialized document (bad appVersion) to BACKUP_SERIALIZE_FAILED', async () => {
    const env = await createServiceEnv();
    await seedOnboardedWithEntry(env);
    env.appInfo.set({ appVersion: 'bad-version' });
    const failure = serviceFailure(await env.services.backup.exportBackup());
    expect(failure.code).toBe(IncidentCode.BACKUP_SERIALIZE_FAILED);
    expect(failure.context).toMatchObject({ phase: 'serialize', reason: 'schema' });
    expect(env.fileExporter.requests).toHaveLength(0);
    const logs = await env.logger.readLogs();
    expect(logs.incidents).toHaveLength(1);
    expect(logs.incidents[0]?.code).toBe(IncidentCode.BACKUP_SERIALIZE_FAILED);
    env.close();
  });

  it('maps a rejected FileExporter call to BACKUP_WRITE_FAILED with phase write', async () => {
    const throwingExporter: FileExporter = {
      saveTextFile: () => Promise.reject(new Error('exporter exploded')),
    };
    const env = await createServiceEnv({ fileExporter: throwingExporter });
    await seedOnboardedWithEntry(env);
    const failure = serviceFailure(await env.services.backup.exportBackup());
    expect(failure.code).toBe(IncidentCode.BACKUP_WRITE_FAILED);
    expect(failure.context).toMatchObject({ phase: 'write', reason: 'unknown' });
    const settings = await getSettings(env.db);
    if (!settings.ok || settings.value === null) throw new Error('missing settings');
    expect(settings.value.lastBackupAt).toBeNull();
    const logs = await env.logger.readLogs();
    expect(logs.incidents).toHaveLength(1);
    expect(logs.incidents[0]).toMatchObject({
      code: IncidentCode.BACKUP_WRITE_FAILED,
      operation: 'backup.export',
      correlationId: failure.correlationId,
    });
    env.close();
  });
});
