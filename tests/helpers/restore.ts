/**
 * Shared valid restore-preview fixture for component tests.
 */
import type { PreparedRestore } from '@/services/restore-service';
import {
  emptyEntriesFixture,
  makeBackupFixture,
  validateFixture,
} from '../data/services/restore-fixtures';

export interface PreparedRestoreOptions {
  readonly hasCurrentDataToBackUp?: boolean;
  readonly empty?: boolean;
  readonly pickedDisplayName?: string;
  readonly exportedAt?: string;
}

export function makePreparedRestore(options: PreparedRestoreOptions = {}): PreparedRestore {
  const fixture = options.empty === true ? emptyEntriesFixture() : makeBackupFixture();
  if (options.exportedAt !== undefined) fixture.exportedAt = options.exportedAt;
  const backup = validateFixture(fixture);
  return {
    backup,
    pickedDisplayName: options.pickedDisplayName ?? 'pharsi-backup-20291231-154500.json',
    preview: {
      exportedAt: backup.exportedAt,
      appVersion: backup.appVersion,
      buildNumber: backup.buildNumber,
      entryCount: backup.counts.entries,
      categoryCount: backup.counts.categories,
      dateRange: backup.dateRange,
      trackingStartedOn: backup.data.settings.trackingStartedOn,
    },
    hasCurrentDataToBackUp: options.hasCurrentDataToBackUp ?? false,
  };
}
