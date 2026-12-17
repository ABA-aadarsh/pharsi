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

  it('fills placeholders with typed values and leaves unknown placeholders untouched', () => {
    expect(formatCopy(en.common.version, { version: '1.0.121', build: '1' })).toBe(
      'Version 1.0.121 (1)',
    );
    expect(formatCopy('Hello {name}', {})).toBe('Hello {name}');
  });
});
