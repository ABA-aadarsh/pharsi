import {
  backupAgeText,
  categoryShareText,
  editEntryA11yLabel,
  formatArchivedLabel,
  formatDayTotals,
  formatRecordCount,
  formatVersionLabel,
  historyChartSubtitle,
  noBudgetSpentText,
  overBudgetText,
  remainingText,
  reminderTimeText,
  settingsBackupSubtitle,
  spentOfBudgetText,
  spentOfText,
  weekRangeLabel,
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

  it('formats category spending shares with rounding and <1% boundary', () => {
    expect(categoryShareText(1, 300)).toBe('<1%');
    expect(categoryShareText(1, 200)).toBe('1%');
    expect(categoryShareText(2, 3)).toBe('67%');
    expect(categoryShareText(2500, 10000)).toBe('25%');
    expect(categoryShareText(0, 10000)).toBe('0%');
    expect(categoryShareText(10000, 0)).toBe('0%');
    expect(categoryShareText(0, 0)).toBe('0%');
    expect(categoryShareText(-5, 100)).toBe('0%');
    expect(categoryShareText(10, -100)).toBe('0%');
  });

  it('joins day totals with exact minus, plus, NBSP, and middle dot characters', () => {
    const expense = '\u2212\u00A0Rs\u00A0100';
    const income = '+\u00A0Rs\u00A01,000';
    expect(formatDayTotals(10000, 0)).toBe(expense);
    expect(formatDayTotals(0, 100000)).toBe(income);
    expect(formatDayTotals(10000, 100000)).toBe(`${expense} \u00B7 ${income}`);
    expect(formatDayTotals(0, 0)).toBe('');
    expect(formatDayTotals(12550, 0)).toBe('\u2212\u00A0Rs\u00A0125.50');
  });

  it('labels week ranges with en dash and single-day labels', () => {
    expect(weekRangeLabel(1, 7)).toBe('1\u20137');
    expect(weekRangeLabel(29, 31)).toBe('29\u201331');
    expect(weekRangeLabel(5, 5)).toBe('5');
  });

  it('builds chart subtitles with pluralized days and weeks', () => {
    expect(historyChartSubtitle('daily', 10000, 1, 5)).toBe(
      'Rs\u00A0100 spent \u00B7 1 day with spending',
    );
    expect(historyChartSubtitle('daily', 10000, 3, 5)).toBe(
      'Rs\u00A0100 spent \u00B7 3 days with spending',
    );
    expect(historyChartSubtitle('weekly', 15000, 3, 5)).toBe('Rs\u00A0150 spent across 5 weeks');
    expect(historyChartSubtitle('weekly', 15000, 1, 1)).toBe('Rs\u00A0150 spent across 1 week');
    expect(historyChartSubtitle('daily', 0, 0, 0)).toBe(
      'Rs\u00A00 spent \u00B7 0 days with spending',
    );
  });
});
