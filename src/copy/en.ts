/**
 * Typed English copy deck (copy deck spec §1, §2, §3).
 *
 * Every user-facing string lives here; components must not hard-code prose.
 * Placeholders use `{name}` and are filled by typed helpers. More sections
 * are added by later phases exactly as listed in the copy deck.
 */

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
} as const;

export type CopyDeck = typeof en;

/** Replace `{name}` placeholders in a copy template with typed values. */
export function formatCopy(template: string, values: Readonly<Record<string, string>>): string {
  return template.replace(/\{([a-zA-Z0-9_]+)\}/g, (match, name: string) => {
    const value = values[name];
    return value === undefined ? match : value;
  });
}
