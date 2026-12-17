/**
 * Typed English copy deck (copy deck spec §1, §2, §3).
 *
 * Every user-facing string lives here; components must not hard-code prose.
 * Placeholders use `{name}` and are filled by typed helpers. More sections
 * are added by later phases exactly as listed in the copy deck.
 */
import type { IncidentCode } from '@/domain/errors';

export const en = {
  common: {
    appName: 'Pharsi',
    cancel: 'Cancel',
    close: 'Close',
    back: 'Go back',
    saving: 'Saving…',
    retry: 'Try again',
    expense: 'Expense',
    income: 'Income',
    ok: 'OK',
    details: 'Details',
    currencyPrefix: 'Rs',
    version: 'Version {version} ({build})',
  },
  onboarding: {
    title: 'Money, kept simple.',
    body: 'Pharsi is a private money journal that lives on this phone. No account, no bank connection, and nothing leaves your phone unless you export it.',
    reminder: {
      title: 'Daily check-in',
      body: 'Pharsi will ask once a day whether anything was missed. You can change the time or turn this off later in Settings.',
      timeLabel: 'Remind me at',
      permissionNote: 'Android will ask for notification permission when you start.',
    },
    primary: 'Start using Pharsi',
    starting: 'Starting…',
    restore: 'Restore from backup',
    restoring: 'Restoring…',
    reminderToggleA11y: 'Daily check-in',
  },
  today: {
    title: 'Today',
    empty: {
      title: 'Nothing logged today',
      body: 'Add anything you spent or received. It only takes a moment.',
      addExpense: 'Add expense',
      addIncome: 'Add income',
    },
  },
  incident: {
    unknownTitle: 'Something went wrong',
    unknownBody: 'Pharsi recorded the problem in Diagnostics.',
    codeLine: 'Code {code} · Ref {ref}',
    details: 'Details',
  },
  diagnostics: {
    logDegraded:
      'Some incidents from this session could not be saved to the log. They are included if you export diagnostics now.',
    logReadDegraded:
      'Part of the stored diagnostic log could not be read. The report includes what is available.',
  },
  notifications: {
    channelName: 'Daily check-in',
    channelDescription: "A daily reminder to review today's records.",
    title: "Pharsi's daily check-in",
    body: 'Anything to log from today? Take a moment to review.',
  },
} as const;

export type CopyDeck = typeof en;

export interface IncidentPresenterCopy {
  readonly title: string;
  readonly body: string;
  readonly summary: string;
}

/** Exact presenter copy for every incident code (diagnostics spec §6). */
export const incidentPresenters = {
  ASSET_LOAD_FAILED: {
    title: "Some visual assets didn't load",
    body: 'Text may look different, but Pharsi still works.',
    summary: 'A bundled font or visual asset could not be loaded.',
  },
  UNCAUGHT_EXCEPTION: {
    title: 'Something went wrong',
    body: 'Pharsi recorded the problem. You can export it from Settings, Diagnostics.',
    summary: 'An uncaught JavaScript exception reached the global handler.',
  },
  UNHANDLED_PROMISE_REJECTION: {
    title: 'Something went wrong',
    body: 'Pharsi recorded the problem. You can export it from Settings, Diagnostics.',
    summary: 'An unhandled promise rejection reached the global handler.',
  },
  REACT_RENDER_ERROR: {
    title: 'Pharsi hit a snag',
    body: 'Something unexpected went wrong. The details were saved in Diagnostics.',
    summary: 'A React component failed while rendering.',
  },
  UNEXPECTED_ERROR: {
    title: 'Something went wrong',
    body: 'The problem was recorded. Try again, or check Diagnostics if it keeps happening.',
    summary: 'An unexpected error occurred during an operation.',
  },
  DB_OPEN_FAILED: {
    title: "Pharsi couldn't open your data",
    body: 'Your data file was not deleted. Restore from a backup or export diagnostics.',
    summary: 'The SQLite database could not be opened or configured.',
  },
  DB_MIGRATION_FAILED: {
    title: "Pharsi couldn't update your data",
    body: 'Your data file was not deleted. Restore from a backup or export diagnostics.',
    summary: 'Applying database migrations failed.',
  },
  DB_SCHEMA_NEWER_THAN_APP: {
    title: 'This data needs a newer Pharsi',
    body: "This phone's data was saved by a newer version of Pharsi. Install that version and try again. No data was deleted.",
    summary: 'The database schema is newer than this app supports.',
  },
  DB_INTEGRITY_CHECK_FAILED: {
    title: "Pharsi couldn't verify your data",
    body: 'The data file did not pass its integrity check and was not changed. Restore a backup or export diagnostics.',
    summary: 'The database failed its integrity check or settings were invalid.',
  },
  DB_QUERY_FAILED: {
    title: "Couldn't load this screen",
    body: 'Something went wrong while reading your data. Try again, or check Diagnostics if it keeps happening.',
    summary: 'A database read failed.',
  },
  DB_WRITE_FAILED: {
    title: "Couldn't save that change",
    body: "Nothing was changed. Check your phone's storage and try again.",
    summary: 'A database write or transaction failed.',
  },
  BACKUP_SERIALIZE_FAILED: {
    title: "Couldn't prepare the backup",
    body: "The backup wasn't saved. Try again.",
    summary: 'Building the backup JSON failed.',
  },
  BACKUP_WRITE_FAILED: {
    title: "Couldn't save the backup",
    body: "The backup file wasn't saved. Check your phone's storage and try again.",
    summary: 'Writing or copying the backup file failed.',
  },
  BACKUP_TIMESTAMP_UPDATE_FAILED: {
    title: "Backup saved, but the reminder time wasn't updated",
    body: "Your backup file was saved. Pharsi couldn't record when it was made, so the backup reminder may be out of date.",
    summary: 'The backup was saved but updating the last-backup fields failed.',
  },
  CSV_EXPORT_FAILED: {
    title: "Couldn't export the CSV",
    body: "The file wasn't saved. Check your phone's storage and try again.",
    summary: 'Building or saving the CSV file failed.',
  },
  RESTORE_FILE_READ_FAILED: {
    title: "Couldn't open that file",
    body: "Pharsi couldn't read the selected file. Your current data was not changed.",
    summary: 'Copying or reading the selected restore file failed.',
  },
  RESTORE_FILE_TOO_LARGE: {
    title: 'That file is too large',
    body: "It can't be a Pharsi backup. Your current data was not changed.",
    summary: 'The selected restore file exceeds the size limit.',
  },
  RESTORE_PARSE_FAILED: {
    title: "That file isn't valid JSON",
    body: "Pharsi couldn't read the selected file as a backup. Your current data was not changed.",
    summary: 'The restore file is not valid UTF-8 JSON.',
  },
  RESTORE_UNSUPPORTED_VERSION: {
    title: 'This backup needs a newer version of Pharsi',
    body: 'Update Pharsi, then try restoring the file again. Your current data was not changed.',
    summary: 'The backup format version is newer than this app supports.',
  },
  RESTORE_VALIDATION_FAILED: {
    title: "That file isn't a valid Pharsi backup",
    body: 'The backup could not be used. Your current data was not changed.',
    summary: 'The selected file failed Pharsi backup validation.',
  },
  RESTORE_STAGING_FAILED: {
    title: "Couldn't prepare the backup for restore",
    body: "Your current data was not changed. Check your phone's storage and try again.",
    summary: 'Building the staging database for restore failed.',
  },
  RESTORE_SWAP_FAILED: {
    title: "Couldn't replace your data",
    body: 'Pharsi put the previous data back. Your current data was not changed.',
    summary: 'Replacing the live database with the staged database failed.',
  },
  RESTORE_VERIFY_FAILED: {
    title: "Couldn't finish restoring the backup",
    body: 'Pharsi tried to put the previous data back. If this appears on the recovery screen, restore a backup or export diagnostics.',
    summary: 'Reopening or verifying the restored database failed.',
  },
  DIAGNOSTICS_EXPORT_FAILED: {
    title: "Couldn't save diagnostics",
    body: "The file wasn't saved. Check your phone's storage and try again.",
    summary: 'Building or saving the diagnostics file failed.',
  },
  LOG_WRITE_FAILED: {
    title: "Pharsi couldn't write its diagnostic log",
    body: 'Details from this session are being kept in memory. Export diagnostics before closing the app.',
    summary: 'Appending to or rotating the diagnostic log failed.',
  },
  LOG_READ_FAILED: {
    title: "Couldn't read part of the diagnostic log",
    body: 'The report was created without some stored entries. Try exporting again.',
    summary: 'Reading one or more diagnostic log files failed.',
  },
  REMINDER_STATE_CHECK_FAILED: {
    title: "Couldn't check the daily check-in",
    body: "Pharsi couldn't read the reminder state. Try again from Settings.",
    summary: 'Reading notification permission or scheduled reminders failed.',
  },
  REMINDER_PERMISSION_REQUEST_FAILED: {
    title: "Couldn't ask for notification permission",
    body: 'Try turning on Daily check-in again from Settings.',
    summary: 'Requesting notification permission failed technically.',
  },
  REMINDER_SCHEDULE_FAILED: {
    title: "Couldn't schedule the daily check-in",
    body: "The reminder wasn't scheduled. Try again from Settings.",
    summary: 'Creating the notification channel or scheduling the daily reminder failed.',
  },
  REMINDER_CANCEL_FAILED: {
    title: "Couldn't turn off the daily check-in",
    body: 'The reminder may still be scheduled. Try again from Settings.',
    summary: 'Cancelling scheduled check-in notifications failed.',
  },
  REMINDER_RESPONSE_HANDLING_FAILED: {
    title: "Couldn't open today's check-in",
    body: "You can open Today and review today's records directly.",
    summary: 'Navigating from the notification response failed.',
  },
  SYSTEM_SETTINGS_OPEN_FAILED: {
    title: "Couldn't open Android settings",
    body: "Open your phone's Settings app and allow notifications for Pharsi manually.",
    summary: 'Opening Android app settings failed.',
  },
} as const satisfies Record<IncidentCode, IncidentPresenterCopy>;

/** Replace `{name}` placeholders in a copy template with typed values. */
export function formatCopy(template: string, values: Readonly<Record<string, string>>): string {
  return template.replace(/\{([a-zA-Z0-9_]+)\}/g, (match, name: string) => {
    const value = values[name];
    return value === undefined ? match : value;
  });
}
