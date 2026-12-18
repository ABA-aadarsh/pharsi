import {
  backupAgeText,
  editEntryA11yLabel,
  formatArchivedLabel,
  formatRecordCount,
  formatVersionLabel,
  noBudgetSpentText,
  overBudgetText,
  remainingText,
  reminderTimeText,
  settingsBackupSubtitle,
  spentOfBudgetText,
  spentOfText,
} from '@/copy/format';

describe('copy format helpers', () => {
  it('selects singular and plural record counts', () => {
    expect(formatRecordCount(1)).toBe('1 record');
    expect(formatRecordCount(0)).toBe('0 records');
    expect(formatRecordCount(12)).toBe('12 records');
  });

  it('formats archived labels and backup age subtitles', () => {
    expect(formatArchivedLabel(3)).toBe('Archived (3)');
    expect(backupAgeText(0)).toBe('today');
    expect(backupAgeText(1)).toBe('yesterday');
    expect(backupAgeText(4)).toBe('4 days ago');
    expect(settingsBackupSubtitle(null)).toBe('Never backed up. Back up your data.');
    expect(settingsBackupSubtitle(0)).toBe('Last backup: today.');
    expect(settingsBackupSubtitle(1)).toBe('Last backup: yesterday.');
    expect(settingsBackupSubtitle(7)).toBe('Last backup: 7 days ago. Back up your data.');
  });

  it('fills version, time, and amount placeholders', () => {
    expect(formatVersionLabel('1.0.0', 1)).toBe('Version 1.0.0 (1)');
    expect(reminderTimeText(21, 0)).toBe('9:00 PM');
    expect(spentOfBudgetText('Rs 250', 'Rs 1,000')).toBe('Rs 250 of Rs 1,000 spent');
    expect(spentOfText('Rs 250', 'Rs 1,000')).toBe('Rs 250 of Rs 1,000');
    expect(remainingText('Rs 750')).toBe('Rs 750 left');
    expect(overBudgetText('Rs 50')).toBe('Rs 50 over budget');
    expect(noBudgetSpentText('Rs 400')).toBe('Rs 400 spent');
  });

  it('builds accessible entry labels with optional notes', () => {
    expect(editEntryA11yLabel('Food & Drink', '− Rs 250', 'Lunch')).toBe(
      'Edit Food & Drink, − Rs 250, note: Lunch',
    );
    expect(editEntryA11yLabel('Salary', '+ Rs 1,000', null)).toBe('Edit Salary, + Rs 1,000');
  });
});
