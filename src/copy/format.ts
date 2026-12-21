/**
 * Typed copy helpers shared by UI and features: plural selection, age copy,
 * amount placeholder filling, and accessible row labels (copy deck §1-§12).
 */
import { en, formatCopy } from '@/copy/en';
import type { CategoryKind, IconKey } from '@/domain/categories';
import type { SpendChartMode } from '@/domain/history-analytics';
import {
  ageLabel,
  clockTimeLabel,
  formatLocalDateLabel,
  isBackupStale,
  type LocalDate,
} from '@/domain/dates';
import {
  formatMoney,
  formatSignedExpense,
  formatSignedIncome,
  toTotalMinorUnits,
  ZERO_MINOR,
  type MinorUnits,
} from '@/domain/money';

/** `1 record` / `{count} records`. */
export function formatRecordCount(count: number): string {
  const template = count === 1 ? en.restore.preview.recordCount : en.restore.preview.recordsCount;
  return formatCopy(template, { count: String(count) });
}

/** `Archived ({count})`. */
export function formatArchivedLabel(count: number): string {
  return formatCopy(en.categories.archivedLabel, { count: String(count) });
}

/** `Archive {name}?` confirmation title. */
export function categoryArchiveTitle(name: string): string {
  return formatCopy(en.categories.archive.title, { name });
}

/** `Delete {name} permanently?` confirmation title. */
export function categoryDeleteTitle(name: string): string {
  return formatCopy(en.categories.delete.title, { name });
}

/** `Keep at least one active {kind} category.` */
export function categoryLastActiveHelper(kind: CategoryKind): string {
  return formatCopy(en.categories.editor.lastActiveHelper, { kind });
}

/** `Restore {name}` accessible label for archived rows. */
export function categoryRestoreA11yLabel(name: string): string {
  return formatCopy(en.categories.editor.restoreA11y, { name });
}

/** Human-readable accessibility label for a category icon key. */
export function categoryIconLabel(iconKey: IconKey): string {
  return en.categories.iconLabels[iconKey];
}

/** Backup age phrase: `today`, `yesterday`, or `{n} days ago`. */
export function backupAgeText(days: number): string {
  return ageLabel(days);
}

/** Settings Data row backup subtitle with stale variant (copy deck §7). */
export function settingsBackupSubtitle(ageDays: number | null): string {
  if (ageDays === null) return en.settings.backup.never;
  const age = backupAgeText(ageDays);
  if (isBackupStale(ageDays)) return formatCopy(en.settings.backup.stale, { age });
  return formatCopy(en.settings.backup.recent, { age });
}

/** Backup screen last-backup line: never/recent/stale (copy deck §9). */
export function backupLastLineText(ageDays: number | null): string {
  if (ageDays === null) return en.backup.last.never;
  const age = backupAgeText(ageDays);
  const template = isBackupStale(ageDays) ? en.backup.last.stale : en.backup.last.recent;
  return formatCopy(template, { age });
}

/** `File: {fileName}` caption under the last-backup line. */
export function backupFileNameCaption(fileName: string): string {
  return formatCopy(en.backup.last.fileName, { fileName });
}

/** Restore preview date range: `d MMM yyyy – d MMM yyyy` or `No records`. */
export function restoreDateRangeText(
  range: { readonly min: LocalDate; readonly max: LocalDate } | null,
): string {
  if (range === null) return en.restore.preview.noRecords;
  return `${formatLocalDateLabel(range.min)} – ${formatLocalDateLabel(range.max)}`;
}

/** `{count} logged today. Anything else?` (Today check-in mode). */
export function checkinRecordedText(count: number): string {
  return formatCopy(en.today.checkin.some, { count: String(count) });
}

/** `Every day at {time}.` reminder status line (Settings). */
export function reminderScheduledStatusText(hour: number, minute: number): string {
  return formatCopy(en.settings.reminder.on, { time: reminderTimeText(hour, minute) });
}

/** `Version {version} ({build})`. */
export function formatVersionLabel(version: string, buildNumber: number): string {
  return formatCopy(en.common.version, {
    version,
    build: String(buildNumber),
  });
}

/** 12-hour reminder time, e.g. `9:00 PM`. */
export function reminderTimeText(hour: number, minute: number): string {
  return clockTimeLabel(hour, minute);
}

/** `{spent} of {budget} spent` with formatted amount strings. */
export function spentOfBudgetText(spent: string, budget: string): string {
  return formatCopy(en.today.month.spentOfBudget, { spent, budget });
}

/** `{spent} of {budget}` used by budget progress accessibility values. */
export function spentOfText(spent: string, budget: string): string {
  return formatCopy(en.budgets.thisMonth.spentOf, { spent, budget });
}

/** `{amount} left` (Today month card). */
export function remainingText(amount: string): string {
  return formatCopy(en.today.month.remaining, { amount });
}

/** `{amount} over budget` (Today month card). */
export function overBudgetText(amount: string): string {
  return formatCopy(en.today.month.over, { amount });
}

/** `{spent} spent` (Today month card without an overall budget). */
export function noBudgetSpentText(spent: string): string {
  return formatCopy(en.today.month.noBudget, { spent });
}

/** `{spent} of {budget}` split into prefix, spent, and suffix (budget cards). */
export function spentOfParts(
  spent: string,
  budget: string,
): { readonly prefix: string; readonly spent: string; readonly suffix: string } {
  const template = en.budgets.thisMonth.spentOf;
  const rendered = formatCopy(template, { spent, budget });
  const spentIndex = rendered.indexOf(spent);
  if (spentIndex < 0) return { prefix: '', spent: rendered, suffix: '' };
  return {
    prefix: rendered.slice(0, spentIndex),
    spent,
    suffix: rendered.slice(spentIndex + spent.length),
  };
}

/** `{amount} left` on a budget card. */
export function budgetRemainingText(amount: string): string {
  return formatCopy(en.budgets.thisMonth.remaining, { amount });
}

/** `{amount} over` on a budget card. */
export function budgetOverText(amount: string): string {
  return formatCopy(en.budgets.thisMonth.over, { amount });
}

/** This-month category sum warning with formatted amounts. */
export function budgetCategorySumWarningText(sum: string, over: string): string {
  return formatCopy(en.budgets.warning.categorySum, { sum, over });
}

/** Editor category sum warning with formatted amounts. */
export function budgetEditorCategorySumWarningText(sum: string, over: string): string {
  return formatCopy(en.budget.editor.categorySumWarning, { sum, over });
}

/** `{Category} budget` editor title. */
export function budgetCategoryTitle(category: string): string {
  return formatCopy(en.budget.categoryTitle, { category });
}

/** `Typical recorded spending: {median} a month.` */
export function budgetTypicalText(median: string): string {
  return formatCopy(en.budget.eval.typical, { median });
}

/** `Use {amount}` suggestion button label. */
export function budgetUseTypicalText(amount: string): string {
  return formatCopy(en.budget.eval.useTypical, { amount });
}

/** `Use typical amount {amount}` suggestion accessibility label. */
export function budgetUseTypicalA11yLabel(amount: string): string {
  return formatCopy(en.budget.eval.useTypicalA11y, { amount });
}

/** No-spending advice body with Overall or category variant. */
export function budgetNoSpendingBody(overall: boolean, count: number): string {
  const template = overall ? en.budget.eval.noSpendingBodyOverall : en.budget.eval.noSpendingBody;
  return formatCopy(template, { count: String(count) });
}

/** Usual advice body with formatted median. */
export function budgetUsualBody(median: string): string {
  return formatCopy(en.budget.eval.usualBody, { median });
}

/** Tight advice body with positive whole percent and formatted median. */
export function budgetTightBody(percent: number, median: string): string {
  return formatCopy(en.budget.eval.tightBody, { percent: String(percent), median });
}

/** Roomy advice body with formatted cushion and formatted median. */
export function budgetRoomyBody(cushion: string, median: string): string {
  return formatCopy(en.budget.eval.roomyBody, { cushion, median });
}

/** `Spent {amount}` on a past month budget row. */
export function budgetMonthSpentText(amount: string): string {
  return formatCopy(en.budget.month.spent, { amount });
}

/** `Budget {amount}` on a past month budget row. */
export function budgetMonthBudgetText(amount: string): string {
  return formatCopy(en.budget.month.budget, { amount });
}

/** `Over by {amount}` on a past month budget row. */
export function budgetMonthOverByText(amount: string): string {
  return formatCopy(en.budget.month.overBy, { amount });
}

/** `{amount} under` on a past month budget row. */
export function budgetMonthUnderByText(amount: string): string {
  return formatCopy(en.budget.month.underBy, { amount });
}

/** Convert a non-negative total number to MinorUnits, falling back to zero. */
function totalMinorOrZero(minor: number): MinorUnits {
  return toTotalMinorUnits(minor) ?? ZERO_MINOR;
}

/** Share of month spending for a category: `N%`, `<1%` when positive but rounds to 0. */
export function categoryShareText(spentMinor: number, totalMinor: number): string {
  if (totalMinor <= 0 || spentMinor <= 0) return '0%';
  const pct = Math.round((spentMinor * 100) / totalMinor);
  if (spentMinor > 0 && pct === 0) return '<1%';
  return `${String(pct)}%`;
}

/** Day totals: `− Rs X` (expense), `+ Rs Y` (income), `− Rs X · + Rs Y` (both), or ''. */
export function formatDayTotals(spentMinor: number, receivedMinor: number): string {
  const parts: string[] = [];
  if (spentMinor > 0) parts.push(formatSignedExpense(totalMinorOrZero(spentMinor)));
  if (receivedMinor > 0) parts.push(formatSignedIncome(totalMinorOrZero(receivedMinor)));
  return parts.join(' \u00B7 ');
}

/** Weekly bucket label: `start–end` (en dash) when multiple days, else `start`. */
export function weekRangeLabel(startDay: number, endDay: number): string {
  return startDay < endDay ? `${String(startDay)}\u2013${String(endDay)}` : String(startDay);
}

/** Chart card subtitle for Daily or Weekly mode with pluralized day/week counts. */
export function historyChartSubtitle(
  mode: SpendChartMode,
  totalMinor: number,
  activeDays: number,
  bucketCount: number,
): string {
  const total = formatMoney(totalMinorOrZero(totalMinor));
  if (mode === 'daily') {
    const days = activeDays === 1 ? '1 day' : `${String(activeDays)} days`;
    return formatCopy(en.history.analytics.dailySubtitle, { total, days });
  }
  const weeks = bucketCount === 1 ? '1 week' : `${String(bucketCount)} weeks`;
  return formatCopy(en.history.analytics.weeklySubtitle, { total, weeks });
}

/** Accessible label for an entry row: category, signed amount, optional note. */
export function editEntryA11yLabel(
  categoryName: string,
  signedAmount: string,
  note: string | null,
): string {
  const notePart =
    note === null || note.length === 0 ? '' : formatCopy(en.a11y.entryNotePart, { note });
  return formatCopy(en.a11y.editEntry, {
    category: categoryName,
    amount: signedAmount,
    notePart,
  });
}
