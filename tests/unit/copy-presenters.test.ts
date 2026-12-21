import {
  INCIDENT_PRESENTERS,
  UNKNOWN_INCIDENT_PRESENTER,
  buildIncidentNoticeView,
  getIncidentPresenter,
  getIncidentTechnicalSummary,
  incidentCodeLine,
  isKnownIncidentCode,
  shortIncidentRef,
} from '@/copy/presenters';
import { INCIDENT_CODES, IncidentCode } from '@/domain/errors';

const EXPECTED: Record<IncidentCode, readonly [string, string, string]> = {
  [IncidentCode.ASSET_LOAD_FAILED]: [
    "Some visual assets didn't load",
    'Text may look different, but Pharsi still works.',
    'A bundled font or visual asset could not be loaded.',
  ],
  [IncidentCode.UNCAUGHT_EXCEPTION]: [
    'Something went wrong',
    'Pharsi recorded the problem. You can export it from Settings, Diagnostics.',
    'An uncaught JavaScript exception reached the global handler.',
  ],
  [IncidentCode.UNHANDLED_PROMISE_REJECTION]: [
    'Something went wrong',
    'Pharsi recorded the problem. You can export it from Settings, Diagnostics.',
    'An unhandled promise rejection reached the global handler.',
  ],
  [IncidentCode.REACT_RENDER_ERROR]: [
    'Pharsi hit a snag',
    'Something unexpected went wrong. The details were saved in Diagnostics.',
    'A React component failed while rendering.',
  ],
  [IncidentCode.UNEXPECTED_ERROR]: [
    'Something went wrong',
    'The problem was recorded. Try again, or check Diagnostics if it keeps happening.',
    'An unexpected error occurred during an operation.',
  ],
  [IncidentCode.DB_OPEN_FAILED]: [
    "Pharsi couldn't open your data",
    'Your data file was not deleted. Restore from a backup or export diagnostics.',
    'The SQLite database could not be opened or configured.',
  ],
  [IncidentCode.DB_MIGRATION_FAILED]: [
    "Pharsi couldn't update your data",
    'Your data file was not deleted. Restore from a backup or export diagnostics.',
    'Applying database migrations failed.',
  ],
  [IncidentCode.DB_SCHEMA_NEWER_THAN_APP]: [
    'This data needs a newer Pharsi',
    "This phone's data was saved by a newer version of Pharsi. Install that version and try again. No data was deleted.",
    'The database schema is newer than this app supports.',
  ],
  [IncidentCode.DB_INTEGRITY_CHECK_FAILED]: [
    "Pharsi couldn't verify your data",
    'The data file did not pass its integrity check and was not changed. Restore a backup or export diagnostics.',
    'The database failed its integrity check or settings were invalid.',
  ],
  [IncidentCode.DB_QUERY_FAILED]: [
    "Couldn't load this screen",
    'Something went wrong while reading your data. Try again, or check Diagnostics if it keeps happening.',
    'A database read failed.',
  ],
  [IncidentCode.DB_WRITE_FAILED]: [
    "Couldn't save that change",
    "Nothing was changed. Check your phone's storage and try again.",
    'A database write or transaction failed.',
  ],
  [IncidentCode.BACKUP_SERIALIZE_FAILED]: [
    "Couldn't prepare the backup",
    "The backup wasn't saved. Try again.",
    'Building the backup JSON failed.',
  ],
  [IncidentCode.BACKUP_WRITE_FAILED]: [
    "Couldn't save the backup",
    "The backup file wasn't saved. Check your phone's storage and try again.",
    'Writing or copying the backup file failed.',
  ],
  [IncidentCode.BACKUP_TIMESTAMP_UPDATE_FAILED]: [
    "Backup saved, but the reminder time wasn't updated",
    "Your backup file was saved. Pharsi couldn't record when it was made, so the backup reminder may be out of date.",
    'The backup was saved but updating the last-backup fields failed.',
  ],
  [IncidentCode.CSV_EXPORT_FAILED]: [
    "Couldn't export the CSV",
    "The file wasn't saved. Check your phone's storage and try again.",
    'Building or saving the CSV file failed.',
  ],
  [IncidentCode.RESTORE_FILE_READ_FAILED]: [
    "Couldn't open that file",
    "Pharsi couldn't read the selected file. Your current data was not changed.",
    'Copying or reading the selected restore file failed.',
  ],
  [IncidentCode.RESTORE_FILE_TOO_LARGE]: [
    'That file is too large',
    "It can't be a Pharsi backup. Your current data was not changed.",
    'The selected restore file exceeds the size limit.',
  ],
  [IncidentCode.RESTORE_PARSE_FAILED]: [
    "That file isn't valid JSON",
    "Pharsi couldn't read the selected file as a backup. Your current data was not changed.",
    'The restore file is not valid UTF-8 JSON.',
  ],
  [IncidentCode.RESTORE_UNSUPPORTED_VERSION]: [
    'This backup needs a newer version of Pharsi',
    'Update Pharsi, then try restoring the file again. Your current data was not changed.',
    'The backup format version is newer than this app supports.',
  ],
  [IncidentCode.RESTORE_VALIDATION_FAILED]: [
    "That file isn't a valid Pharsi backup",
    'The backup could not be used. Your current data was not changed.',
    'The selected file failed Pharsi backup validation.',
  ],
  [IncidentCode.RESTORE_STAGING_FAILED]: [
    "Couldn't prepare the backup for restore",
    "Your current data was not changed. Check your phone's storage and try again.",
    'Building the staging database for restore failed.',
  ],
  [IncidentCode.RESTORE_SWAP_FAILED]: [
    "Couldn't replace your data",
    'Pharsi put the previous data back. Your current data was not changed.',
    'Replacing the live database with the staged database failed.',
  ],
  [IncidentCode.RESTORE_VERIFY_FAILED]: [
    "Couldn't finish restoring the backup",
    'Pharsi tried to put the previous data back. If this appears on the recovery screen, restore a backup or export diagnostics.',
    'Reopening or verifying the restored database failed.',
  ],
  [IncidentCode.DIAGNOSTICS_EXPORT_FAILED]: [
    "Couldn't save diagnostics",
    "The file wasn't saved. Check your phone's storage and try again.",
    'Building or saving the diagnostics file failed.',
  ],
  [IncidentCode.LOG_WRITE_FAILED]: [
    "Pharsi couldn't write its diagnostic log",
    'Details from this session are being kept in memory. Export diagnostics before closing the app.',
    'Appending to or rotating the diagnostic log failed.',
  ],
  [IncidentCode.LOG_READ_FAILED]: [
    "Couldn't read part of the diagnostic log",
    'The report was created without some stored entries. Try exporting again.',
    'Reading one or more diagnostic log files failed.',
  ],
  [IncidentCode.REMINDER_STATE_CHECK_FAILED]: [
    "Couldn't check the daily check-in",
    "Pharsi couldn't read the reminder state. Try again from Settings.",
    'Reading notification permission or scheduled reminders failed.',
  ],
  [IncidentCode.REMINDER_PERMISSION_REQUEST_FAILED]: [
    "Couldn't ask for notification permission",
    'Try turning on Daily check-in again from Settings.',
    'Requesting notification permission failed technically.',
  ],
  [IncidentCode.REMINDER_SCHEDULE_FAILED]: [
    "Couldn't schedule the daily check-in",
    "The reminder wasn't scheduled. Try again from Settings.",
    'Creating the notification channel or scheduling the daily reminder failed.',
  ],
  [IncidentCode.REMINDER_CANCEL_FAILED]: [
    "Couldn't turn off the daily check-in",
    'The reminder may still be scheduled. Try again from Settings.',
    'Cancelling scheduled check-in notifications failed.',
  ],
  [IncidentCode.REMINDER_RESPONSE_HANDLING_FAILED]: [
    "Couldn't open today's check-in",
    "You can open Today and review today's records directly.",
    'Navigating from the notification response failed.',
  ],
  [IncidentCode.SYSTEM_SETTINGS_OPEN_FAILED]: [
    "Couldn't open Android settings",
    "Open your phone's Settings app and allow notifications for Pharsi manually.",
    'Opening Android app settings failed.',
  ],
  [IncidentCode.CAPTURE_STATUS_CHECK_FAILED]: [
    "Couldn't check message capture",
    "Pharsi couldn't read notification permission status. Try again from Message capture.",
    'Reading capture permission or native status failed.',
  ],
  [IncidentCode.CAPTURE_APPS_LIST_FAILED]: [
    "Couldn't list your apps",
    "Pharsi couldn't read the installed app list. Try again.",
    'Listing installed launchable apps from Android failed.',
  ],
  [IncidentCode.CAPTURE_SYNC_FAILED]: [
    'Capture settings saved, but not active yet',
    "Pharsi couldn't update the notification reader. Your settings are saved; try again from Message capture.",
    'Mirroring capture configuration to the native listener store failed.',
  ],
  [IncidentCode.CAPTURE_READ_FAILED]: [
    "Couldn't read that notification suggestion",
    "The suggestion couldn't be opened. Nothing was saved to your records.",
    'Reading or removing a pending capture from native storage failed.',
  ],
  [IncidentCode.CAPTURE_PERMISSION_REQUEST_FAILED]: [
    "Couldn't ask for notification permission",
    'Allow notifications for Pharsi from Android settings, then try again.',
    'Requesting notification permission from Message capture failed.',
  ],
  [IncidentCode.CAPTURE_SERVICE_FAILED]: [
    'Message capture had a problem',
    'Some payment notifications may not have been offered. Try again, and check Message capture settings if it keeps happening.',
    'The notification listener caught an error while handling one or more notifications.',
  ],
};

describe('incident presenter registry', () => {
  it('has exact title, body, and technical summary for all 38 codes', () => {
    expect(INCIDENT_CODES).toHaveLength(38);
    expect(Object.keys(INCIDENT_PRESENTERS)).toHaveLength(38);
    for (const code of INCIDENT_CODES) {
      const expected = EXPECTED[code];
      const presenter = INCIDENT_PRESENTERS[code];
      expect(presenter.known).toBe(true);
      expect(presenter.title).toBe(expected[0]);
      expect(presenter.title.length).toBeGreaterThan(0);
      expect(presenter.body).toBe(expected[1]);
      expect(presenter.body.length).toBeGreaterThan(0);
      expect(presenter.summary).toBe(expected[2]);
      expect(presenter.summary?.length).toBeGreaterThan(0);
      expect(getIncidentTechnicalSummary(code)).toBe(expected[2]);
      expect(getIncidentPresenter(code)).toBe(presenter);
      expect(isKnownIncidentCode(code)).toBe(true);
    }
  });

  it('uses the exact unknown-code fallback presenter', () => {
    expect(UNKNOWN_INCIDENT_PRESENTER).toEqual({
      title: 'Something went wrong',
      body: 'Pharsi recorded the problem in Diagnostics.',
      summary: null,
      known: false,
    });
    expect(getIncidentPresenter('FUTURE_CODE')).toBe(UNKNOWN_INCIDENT_PRESENTER);
    expect(getIncidentPresenter(undefined)).toBe(UNKNOWN_INCIDENT_PRESENTER);
    expect(getIncidentPresenter(null)).toBe(UNKNOWN_INCIDENT_PRESENTER);
    expect(isKnownIncidentCode('FUTURE_CODE')).toBe(false);
  });

  it('builds short refs, code lines, and safe notice views', () => {
    expect(shortIncidentRef('a1b2c3d4-5e6f-4a7b-8c9d-0e1f2a3b4c5d')).toBe('a1b2c3d4');
    expect(shortIncidentRef('short')).toBe('short');
    expect(incidentCodeLine('DB_WRITE_FAILED', 'a1b2c3d4-5e6f-4a7b-8c9d-0e1f2a3b4c5d')).toBe(
      'Code DB_WRITE_FAILED · Ref a1b2c3d4',
    );

    const known = buildIncidentNoticeView({
      code: 'DB_WRITE_FAILED',
      incidentId: 'a1b2c3d4-5e6f-4a7b-8c9d-0e1f2a3b4c5d',
      summary: 'ignored for known codes',
    });
    expect(known).toEqual({
      code: 'DB_WRITE_FAILED',
      incidentId: 'a1b2c3d4-5e6f-4a7b-8c9d-0e1f2a3b4c5d',
      shortRef: 'a1b2c3d4',
      title: "Couldn't save that change",
      body: "Nothing was changed. Check your phone's storage and try again.",
      codeLine: 'Code DB_WRITE_FAILED · Ref a1b2c3d4',
      technicalSummary: 'A database write or transaction failed.',
      known: true,
    });

    const unknownWithSummary = buildIncidentNoticeView({
      code: 'FUTURE_CODE',
      incidentId: 'bbbbbbbb-5e6f-4a7b-8c9d-0e1f2a3b4c5d',
      summary: 'A future failure summary.',
    });
    expect(unknownWithSummary.title).toBe('Something went wrong');
    expect(unknownWithSummary.body).toBe('Pharsi recorded the problem in Diagnostics.');
    expect(unknownWithSummary.technicalSummary).toBe('A future failure summary.');
    expect(unknownWithSummary.known).toBe(false);
    expect(unknownWithSummary.codeLine).toBe('Code FUTURE_CODE · Ref bbbbbbbb');

    const unknownWithoutSummary = buildIncidentNoticeView({
      code: 'FUTURE_CODE',
      incidentId: 'bbbbbbbb-5e6f-4a7b-8c9d-0e1f2a3b4c5d',
      summary: '',
    });
    expect(unknownWithoutSummary.technicalSummary).toBeNull();
    expect(
      buildIncidentNoticeView({
        code: 'FUTURE_CODE',
        incidentId: 'bbbbbbbb-5e6f-4a7b-8c9d-0e1f2a3b4c5d',
      }).technicalSummary,
    ).toBeNull();
  });
});
