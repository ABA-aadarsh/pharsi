import { en, formatCopy } from '@/copy/en';

describe('English copy deck foundation', () => {
  it('keeps the Phase 0 onboarding and common strings exact', () => {
    expect(en.common.appName).toBe('Pharsi');
    expect(en.common.saving).toBe('Saving…');
    expect(en.common.currencyPrefix).toBe('Rs');
    expect(en.onboarding.title).toBe('Money, kept simple.');
    expect(en.onboarding.body).toBe(
      'Pharsi is a private money journal that lives on this phone. No account, no bank connection, and nothing leaves your phone unless you export it.',
    );
    expect(en.onboarding.reminder.title).toBe('Daily check-in');
    expect(en.onboarding.reminder.timeLabel).toBe('Remind me at');
    expect(en.onboarding.primary).toBe('Start using Pharsi');
    expect(en.onboarding.restore).toBe('Restore from backup');
    expect(en.today.empty.title).toBe('Nothing logged today');
  });

  it('keeps the history analytics copy keys exact', () => {
    expect(en.history.analytics).toEqual({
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
    });
  });

  it('keeps the message capture settings, apps, form, and native copy keys exact', () => {
    expect(en.settings.section.capture).toBe('Message capture');
    expect(en.settings.capture.subtitle).toBe('Turn payment app notifications into entries');
    expect(en.capture.title).toBe('Message capture');
    expect(en.capture.introTitle).toBe('Review payments from notifications');
    expect(en.capture.introBody).toBe(
      'Pharsi can suggest an entry when a payment app you choose shows a notification. Nothing is saved unless you review and save it.',
    );
    expect(en.capture.privacyLine).toBe(
      'Notifications are read only on this phone. Nothing is sent anywhere.',
    );
    expect(en.capture.setupLabel).toBe('Setup');
    expect(en.capture.notificationsTitle).toBe('Pharsi notifications');
    expect(en.capture.statusOn).toBe('On');
    expect(en.capture.statusOff).toBe('Off');
    expect(en.capture.notificationsHelper).toBe(
      'Capture prompts use Pharsi notifications. Allow them so you can review a detected payment.',
    );
    expect(en.capture.allowNotifications).toBe('Allow notifications');
    expect(en.capture.openNotificationsSettings).toBe('Open notification settings');
    expect(en.capture.accessTitle).toBe('Notification access');
    expect(en.capture.accessHelper).toBe(
      'Android calls this Notification access. Pharsi only reads notifications from the apps you choose below.',
    );
    expect(en.capture.openAccess).toBe('Open notification access');
    expect(en.capture.restrictedSettingsHelp).toBe(
      'If the switch is greyed out on Android 15 or later: open App info for Pharsi, tap the ⋮ menu, choose Allow restricted settings, then turn on Notification access.',
    );
    expect(en.capture.batteryNote).toBe(
      "Some phones pause background apps to save battery. If prompts stop arriving, allow Pharsi to run in the background in your phone's battery settings.",
    );
    expect(en.capture.appsLabel).toBe('Apps to watch');
    expect(en.capture.appsNone).toBe('No apps selected yet.');
    expect(en.capture.appsCountOne).toBe('1 app watched');
    expect(en.capture.appsCountMany).toBe('{count} apps watched');
    expect(en.capture.appsGuidance).toBe(
      "Keep notifications turned on for the apps you choose. If an app's notifications are off, Pharsi cannot see its payments.",
    );
    expect(en.capture.chooseApps).toBe('Choose apps');
    expect(en.capture.appNotificationSettings).toBe('Notification settings');
    expect(en.capture.notInstalled).toBe('Not installed on this phone');
    expect(en.capture.remove).toBe('Remove');
    expect(en.capture.appsSavedToast).toBe('Watched apps saved.');
    expect(en.capture.apps).toEqual({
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
    });
    expect(en.capture.reviewTitle).toBe('Review capture');
    expect(en.capture.sourceCaption).toBe('From {app} notification');
    expect(en.capture.missingTitle).toBe('This capture is no longer available');
    expect(en.capture.missingBody).toBe('It may have expired or already been dismissed.');
    expect(en.capture.missingButton).toBe('Go to Today');
    expect(en.capture.notifChannelName).toBe('Payment suggestions');
    expect(en.capture.notifChannelDescription).toBe(
      'Prompts to review payments detected in notifications from apps you chose.',
    );
    expect(en.capture.notifTitleExpense).toBe('Possible expense: {amount}');
    expect(en.capture.notifTitleIncome).toBe('Possible income: {amount}');
    expect(en.capture.notifBody).toBe('From {app} · Tap to review');
    expect(en.capture.notifFallbackApp).toBe('an app');
    expect(formatCopy(en.capture.appsCountMany, { count: '3' })).toBe('3 apps watched');
    expect(formatCopy(en.capture.apps.watchA11y, { app: 'Example Bank' })).toBe(
      'Watch notifications from Example Bank',
    );
    expect(formatCopy(en.capture.sourceCaption, { app: 'Example Bank' })).toBe(
      'From Example Bank notification',
    );
    expect(formatCopy(en.capture.notifTitleExpense, { amount: 'Rs\u00A0250' })).toBe(
      'Possible expense: Rs\u00A0250',
    );
    expect(formatCopy(en.capture.notifBody, { app: 'Example Bank' })).toBe(
      'From Example Bank · Tap to review',
    );
  });

  it('fills placeholders with typed values and leaves unknown placeholders untouched', () => {
    expect(formatCopy(en.common.version, { version: '1.0.121', build: '1' })).toBe(
      'Version 1.0.121 (1)',
    );
    expect(formatCopy('Hello {name}', {})).toBe('Hello {name}');
  });
});
