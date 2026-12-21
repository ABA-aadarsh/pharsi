/**
 * Typed English copy deck (copy deck spec §1-§12).
 *
 * Every user-facing string lives here; components must not hard-code prose.
 * Placeholders use `{name}` and are filled by typed helpers in
 * `src/copy/format.ts` or `formatCopy`.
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
    summary: {
      spentToday: 'Spent today',
      receivedToday: 'Received today',
    },
    month: {
      title: 'This month',
      overallLabel: 'Overall budget',
      spentOfBudget: '{spent} of {budget} spent',
      remaining: '{amount} left',
      over: '{amount} over budget',
      noBudget: '{spent} spent',
      setBudget: 'Set a monthly budget',
    },
    entries: {
      title: "Today's records",
    },
    checkin: {
      title: "Let's close out today.",
      empty:
        'Nothing logged yet. Add anything you spent today, or finish if there is nothing to add.',
      some: '{count} logged today. Anything else?',
      addExpense: 'Add expense',
      addIncome: 'Add income',
      done: 'Done for today',
      doneToast: "Today's review is done.",
    },
    addRecordA11y: 'Add record',
  },
  add: {
    title: {
      newExpense: 'Add expense',
      newIncome: 'Add income',
      editExpense: 'Edit expense',
      editIncome: 'Edit income',
    },
    kindExpenseA11y: 'Expense kind',
    kindIncomeA11y: 'Income kind',
    amountA11y: 'Amount',
    closeA11y: 'Close',
    delete: 'Delete',
    chooseCategory: 'Choose a category.',
    notePlaceholder: 'Add a note (optional)',
    noteA11y: 'Note',
    dateLabel: 'Date',
    dateToday: 'Today',
    dateYesterday: 'Yesterday',
    datePick: 'Pick date',
    archivedTag: 'Archived',
    saveExpense: 'Save expense',
    saveIncome: 'Save income',
    saveChanges: 'Save changes',
    decimalA11y: 'Decimal point',
    backspaceA11y: 'Backspace',
  },
  edit: {
    notFound: 'This record no longer exists.',
  },
  entry: {
    delete: {
      title: 'Delete this record?',
      body: 'This cannot be undone.',
      confirm: 'Delete',
    },
    expenseSavedToast: 'Expense saved.',
    incomeSavedToast: 'Income saved.',
    changesSavedToast: 'Changes saved.',
    deletedToast: 'Record deleted.',
  },
  history: {
    title: 'History',
    prevMonthA11y: 'Previous month',
    nextMonthA11y: 'Next month',
    summary: {
      spent: 'Spent',
      received: 'Received',
    },
    filter: {
      allTypes: 'All types',
      expenses: 'Expenses',
      income: 'Income',
      allCategories: 'All categories',
    },
    empty: {
      title: 'No records this month',
      body: 'Records you add will appear here.',
    },
    filteredEmpty: 'Nothing matches these filters.',
    clearFilters: 'Clear filters',
    analytics: {
      breakdownTitle: 'Where your money went',
      breakdownSpent: '{amount} spent',
      breakdownHint: 'Tap a category to focus the charts and records.',
      rowA11y: '{category}, {amount}, {share} of spending',
      dailyTitle: 'Daily spending',
      weeklyTitle: 'Weekly spending',
      toggleDaily: 'Daily',
      toggleWeekly: 'Weekly',
      toggleDailyA11y: 'Show daily spending',
      toggleWeeklyA11y: 'Show weekly spending',
      dailySubtitle: '{total} spent \u00B7 {days} with spending',
      weeklySubtitle: '{total} spent across {weeks}',
      noSpending: 'No spending recorded this month.',
    },
  },
  budgets: {
    title: 'Budgets',
    segment: {
      thisMonth: 'This month',
      history: 'History',
    },
    warning: {
      categorySum:
        'Category budgets add up to {sum}, which is {over} more than your overall budget.',
    },
    overall: {
      label: 'Overall budget',
      none: 'No overall budget yet. Set one to see how the month is tracking.',
      set: 'Set overall budget',
      editA11y: 'Edit overall budget',
    },
    categories: {
      title: 'Category budgets',
    },
    category: {
      add: 'Add category budget',
      allSet: 'Every active expense category has a budget.',
    },
    empty: {
      title: 'No budgets yet',
      body: 'Set a monthly limit for the whole month or for a category. Pharsi will compare it with your history as it builds up.',
    },
    savedToast: 'Budget saved.',
    removedToast: 'Budget removed.',
    thisMonth: {
      remaining: '{amount} left',
      over: '{amount} over',
      spentOf: '{spent} of {budget}',
    },
    categoryPicker: {
      title: 'Choose a category',
    },
    history: {
      scopeOverall: 'Overall',
      empty: {
        title: 'No complete months yet',
        body: 'History appears after your first complete month with Pharsi.',
      },
      sixMonthNote: 'Showing the last six complete months.',
    },
  },
  budget: {
    overallTitle: 'Overall budget',
    categoryTitle: '{category} budget',
    amountA11y: 'Monthly budget amount',
    editor: {
      recurringNote:
        'This amount applies from this month onward. Past months keep their own history.',
      save: 'Save budget',
      remove: 'Remove budget',
      categorySumWarning:
        'Category budgets add up to {sum}, which is {over} more than this overall budget.',
    },
    remove: {
      title: 'Remove this budget?',
      body: 'It will stop applying from this month onward. Past months keep their history.',
      confirm: 'Remove',
    },
    eval: {
      insufficientTitle: 'Not enough history yet',
      insufficientBody:
        'Pharsi needs at least two complete months after setup before it can compare a budget with your spending. You can still set any amount.',
      earlyCaption: 'Early estimate based on 2 complete months.',
      fullCaption: 'Based on your last 3 complete months.',
      typical: 'Typical recorded spending: {median} a month.',
      useTypical: 'Use {amount}',
      enterAmount: 'Enter an amount to see how it compares.',
      noSpendingTitle: 'No recorded spending',
      noSpendingBody: 'No spending was recorded in the last {count} complete months.',
      noSpendingBodyOverall: 'No expenses were recorded in the last {count} complete months.',
      usualTitle: 'Usual for you',
      usualBody: 'Close to your typical recorded month of {median}.',
      tightTitle: 'Tight',
      tightBody:
        'About {percent}% below your typical recorded month of {median}. That is the cut from a typical month.',
      roomyTitle: 'Roomy',
      roomyBody: '{cushion} above your typical recorded month of {median}.',
      useTypicalA11y: 'Use typical amount {amount}',
    },
    month: {
      spent: 'Spent {amount}',
      budget: 'Budget {amount}',
      noBudget: 'No budget',
      overBy: 'Over by {amount}',
      underBy: '{amount} under',
      onBudget: 'On budget',
    },
  },
  settings: {
    title: 'Settings',
    section: {
      reminders: 'Reminders',
      appearance: 'Appearance',
      categories: 'Categories',
      capture: 'Message capture',
      data: 'Data',
      about: 'About',
    },
    reminder: {
      toggle: 'Daily check-in',
      off: 'Off.',
      on: 'Every day at {time}.',
      pausedPermission: 'Paused. Notifications are blocked in Android settings.',
      pausedSchedule: 'Paused. The reminder is not scheduled.',
      openSettings: 'Open Android settings',
      tryAgain: 'Try again',
      timeLabel: 'Reminder time',
      permissionWarning: 'Notifications are blocked, so the daily check-in cannot appear.',
      scheduleWarning: 'Pharsi could not confirm the reminder is scheduled.',
    },
    theme: {
      label: 'Theme',
      system: 'System',
      light: 'Light',
      dark: 'Dark',
    },
    categories: {
      subtitle: 'Manage expense and income categories.',
    },
    capture: {
      subtitle: 'Turn payment app notifications into entries',
    },
    backup: {
      rowTitle: 'Backup & restore',
      recent: 'Last backup: {age}.',
      never: 'Never backed up. Back up your data.',
      stale: 'Last backup: {age}. Back up your data.',
    },
    diagnostics: {
      rowTitle: 'Diagnostics',
      subtitle: 'Incident log and diagnostics export.',
    },
    about: {
      tagline: 'Private, offline money journal.',
    },
  },
  categories: {
    title: 'Categories',
    add: 'Add category',
    restore: 'Restore',
    iconLabels: {
      utensils: 'Food',
      'shopping-basket': 'Groceries',
      bus: 'Transport',
      house: 'Housing',
      'receipt-text': 'Bills',
      smartphone: 'Phone',
      'heart-pulse': 'Health',
      'graduation-cap': 'Education',
      'shopping-bag': 'Shopping',
      clapperboard: 'Entertainment',
      gift: 'Gift',
      plane: 'Travel',
      shirt: 'Clothing',
      coffee: 'Coffee',
      dumbbell: 'Fitness',
      'book-open': 'Books',
      car: 'Car',
      fuel: 'Fuel',
      'paw-print': 'Pets',
      baby: 'Family',
      wrench: 'Repairs',
      music: 'Music',
      briefcase: 'Work',
      store: 'Business',
      laptop: 'Freelance',
      'hand-coins': 'Allowance',
      'trending-up': 'Returns',
      wallet: 'Cash',
      'piggy-bank': 'Savings',
      ellipsis: 'Other',
    },
    archivedLabel: 'Archived ({count})',
    archivedNote: 'Archived categories stay on past records but cannot be chosen for new ones.',
    editor: {
      titleNew: 'New category',
      titleEdit: 'Edit category',
      nameLabel: 'Name',
      namePlaceholder: 'Category name',
      previewPlaceholder: 'Category name',
      iconLabel: 'Icon',
      colourLabel: 'Colour',
      save: 'Save category',
      archive: 'Archive category',
      restore: 'Restore category',
      delete: 'Delete permanently',
      lastActiveHelper: 'Keep at least one active {kind} category.',
      archivedNote:
        'Archived categories stay on past records. Restoring makes this category selectable again.',
      deleteNote: 'This category has never been used and can be deleted permanently.',
      restoreA11y: 'Restore {name}',
    },
    nameRequired: 'Enter a category name.',
    nameTooLong: 'Use 30 characters or fewer.',
    nameInUse: 'You already have an active category with this name.',
    archive: {
      title: 'Archive {name}?',
      body: 'Past records keep this category. New records cannot choose it, and any budget for it stops from this month onward.',
      confirm: 'Archive',
    },
    delete: {
      title: 'Delete {name} permanently?',
      body: 'This cannot be undone.',
      confirm: 'Delete',
    },
    savedNewToast: 'Category added.',
    savedEditToast: 'Category updated.',
    archivedToast: 'Category archived.',
    restoredToast: 'Category restored.',
    deletedToast: 'Category deleted.',
  },
  capture: {
    title: 'Message capture',
    introTitle: 'Review payments from notifications',
    introBody:
      'Pharsi can suggest an entry when a payment app you choose shows a notification. Nothing is saved unless you review and save it.',
    privacyLine: 'Notifications are read only on this phone. Nothing is sent anywhere.',
    setupLabel: 'Setup',
    notificationsTitle: 'Pharsi notifications',
    statusOn: 'On',
    statusOff: 'Off',
    notificationsHelper:
      'Capture prompts use Pharsi notifications. Allow them so you can review a detected payment.',
    allowNotifications: 'Allow notifications',
    openNotificationsSettings: 'Open notification settings',
    accessTitle: 'Notification access',
    accessHelper:
      'Android calls this Notification access. Pharsi only reads notifications from the apps you choose below.',
    openAccess: 'Open notification access',
    restrictedSettingsHelp:
      'If the switch is greyed out on Android 15 or later: open App info for Pharsi, tap the ⋮ menu, choose Allow restricted settings, then turn on Notification access.',
    batteryNote:
      "Some phones pause background apps to save battery. If prompts stop arriving, allow Pharsi to run in the background in your phone's battery settings.",
    appsLabel: 'Apps to watch',
    appsNone: 'No apps selected yet.',
    appsCountOne: '1 app watched',
    appsCountMany: '{count} apps watched',
    appsGuidance:
      "Keep notifications turned on for the apps you choose. If an app's notifications are off, Pharsi cannot see its payments.",
    chooseApps: 'Choose apps',
    appNotificationSettings: 'Notification settings',
    notInstalled: 'Not installed on this phone',
    remove: 'Remove',
    appsSavedToast: 'Watched apps saved.',
    apps: {
      title: 'Choose apps',
      guidance:
        "Only notifications from apps you turn on here are read. Keep notifications on for these apps — if an app's notifications are off, Pharsi cannot see its payments.",
      searchPlaceholder: 'Search apps',
      searchA11y: 'Search apps',
      watchA11y: 'Watch notifications from {app}',
      save: 'Save apps',
      emptyTitle: 'No apps found',
      emptyBody: 'No installed apps match your search.',
      loadingA11y: 'Loading installed apps',
    },
    reviewTitle: 'Review capture',
    sourceCaption: 'From {app} notification',
    missingTitle: 'This capture is no longer available',
    missingBody: 'It may have expired or already been dismissed.',
    missingButton: 'Go to Today',
    notifChannelName: 'Payment suggestions',
    notifChannelDescription:
      'Prompts to review payments detected in notifications from apps you chose.',
    notifTitleExpense: 'Possible expense: {amount}',
    notifTitleIncome: 'Possible income: {amount}',
    notifBody: 'From {app} · Tap to review',
    notifFallbackApp: 'an app',
  },
  backup: {
    title: 'Backup & restore',
    body: 'Create a readable JSON file with all your records, categories, budgets, and settings. Keep it somewhere safe.',
    last: {
      never: 'Never backed up.',
      recent: 'Last backup: {age}.',
      stale: 'Last backup: {age}.',
      fileName: 'File: {fileName}',
    },
    staleNotice: 'Back up your data to keep your history safe.',
    now: 'Back up now',
    saving: 'Saving backup…',
    savedToast: 'Backup saved.',
    readableWarning:
      'Backups are readable JSON without a password. Anyone who can open the file can read your finances.',
  },
  restore: {
    title: 'Restore',
    body: 'Replace everything on this phone with the contents of a Pharsi backup file.',
    chooseFile: 'Choose backup file',
    preview: {
      title: 'Restore this backup?',
      exported: 'Exported',
      appVersion: 'App version',
      records: 'Records',
      recordCount: '{count} record',
      recordsCount: '{count} records',
      dateRange: 'Date range',
      noRecords: 'No records',
      categories: 'Categories',
      trackingStarted: 'Tracking started',
      warning: 'This replaces all current data on this phone.',
      backupFirst: 'Back up current data first',
      confirm: 'Replace all data',
    },
    applying: 'Restoring your backup…',
    restoredToast: 'Backup restored.',
    closeA11y: 'Close restore preview',
  },
  csv: {
    title: 'Export for spreadsheets',
    body: 'Download a CSV of all expense and income records. CSV files are for spreadsheets and cannot be restored in Pharsi.',
    export: 'Export CSV',
    exporting: 'Exporting CSV…',
    exportedToast: 'CSV exported.',
  },
  diagnostics: {
    title: 'Diagnostics',
    intro:
      'Export a technical report to share with someone helping you fix a problem. It contains incident and operation logs, app and Android details, and no amounts, notes, categories, or records.',
    export: 'Export diagnostics',
    exporting: 'Saving diagnostics…',
    exportedToast: 'Diagnostics exported.',
    logDegraded:
      'Some incidents from this session could not be saved to the log. They are included if you export diagnostics now.',
    logReadDegraded:
      'Part of the stored diagnostic log could not be read. The report includes what is available.',
    incidents: {
      title: 'Incidents',
      empty: 'No incidents recorded.',
      latestOnly: 'Showing the latest 50 incidents. Export diagnostics for the full recent log.',
    },
  },
  incident: {
    title: 'Incident details',
    field: {
      id: 'Incident ID',
      operation: 'Operation',
      time: 'Time',
      summary: 'What happened',
    },
    stepsTitle: 'Steps',
    privacyNote: 'Diagnostic details never include amounts, notes, categories, or records.',
    openDiagnostics: 'Open Diagnostics',
    unavailable:
      'These details are no longer available. Stored incidents are listed in Diagnostics.',
    unknownTitle: 'Something went wrong',
    unknownBody: 'Pharsi recorded the problem in Diagnostics.',
    codeLine: 'Code {code} · Ref {ref}',
    trace: {
      empty: 'No step details were recorded.',
    },
    details: 'Details',
  },
  recovery: {
    title: "Pharsi couldn't open your data",
    body: 'Your data file was not deleted. Restore from a backup if you have one, or export diagnostics so someone can help.',
    restore: 'Restore from backup',
    exportDiagnostics: 'Export diagnostics',
    tryAgain: 'Try again',
  },
  errorFallback: {
    title: 'Pharsi hit a snag',
    body: 'Something unexpected went wrong. The details were saved in Diagnostics.',
    openDiagnostics: 'Open Diagnostics',
  },
  globalError: {
    title: 'Something went wrong',
    body: 'Pharsi recorded the problem. You can export it from Settings, Diagnostics.',
  },
  errorState: {
    title: "Couldn't load this screen",
    body: 'Something went wrong while reading your data. Try again, or check Diagnostics if it keeps happening.',
    detailsA11y: 'Details for {code}',
  },
  a11y: {
    tab: {
      today: 'Today tab',
      history: 'History tab',
      add: 'Add record',
      budgets: 'Budgets tab',
      settings: 'Settings tab',
    },
    close: 'Close',
    back: 'Go back',
    more: 'More options',
    editEntry: 'Edit {category}, {amount}{notePart}',
    entryNotePart: ', note: {note}',
    mascot: {
      wave: 'Pharsi the pumpkin waving hello',
      peek: 'Pharsi the pumpkin peeking over an edge',
      listen: 'Pharsi the pumpkin listening with a notebook',
      thinking: 'Pharsi the pumpkin thinking about a budget',
      backup: 'Pharsi the pumpkin hugging a backup folder',
      oops: 'Pharsi the pumpkin ready to help fix a problem',
      saved: 'Pharsi the pumpkin smiling',
    },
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
  CAPTURE_STATUS_CHECK_FAILED: {
    title: "Couldn't check message capture",
    body: "Pharsi couldn't read notification permission status. Try again from Message capture.",
    summary: 'Reading capture permission or native status failed.',
  },
  CAPTURE_APPS_LIST_FAILED: {
    title: "Couldn't list your apps",
    body: "Pharsi couldn't read the installed app list. Try again.",
    summary: 'Listing installed launchable apps from Android failed.',
  },
  CAPTURE_SYNC_FAILED: {
    title: 'Capture settings saved, but not active yet',
    body: "Pharsi couldn't update the notification reader. Your settings are saved; try again from Message capture.",
    summary: 'Mirroring capture configuration to the native listener store failed.',
  },
  CAPTURE_READ_FAILED: {
    title: "Couldn't read that notification suggestion",
    body: "The suggestion couldn't be opened. Nothing was saved to your records.",
    summary: 'Reading or removing a pending capture from native storage failed.',
  },
  CAPTURE_PERMISSION_REQUEST_FAILED: {
    title: "Couldn't ask for notification permission",
    body: 'Allow notifications for Pharsi from Android settings, then try again.',
    summary: 'Requesting notification permission from Message capture failed.',
  },
  CAPTURE_SERVICE_FAILED: {
    title: 'Message capture had a problem',
    body: 'Some payment notifications may not have been offered. Try again, and check Message capture settings if it keeps happening.',
    summary: 'The notification listener caught an error while handling one or more notifications.',
  },
} as const satisfies Record<IncidentCode, IncidentPresenterCopy>;

/** Replace `{name}` placeholders in a copy template with typed values. */
export function formatCopy(template: string, values: Readonly<Record<string, string>>): string {
  return template.replace(/\{([a-zA-Z0-9_]+)\}/g, (match, name: string) => {
    const value = values[name];
    return value === undefined ? match : value;
  });
}
