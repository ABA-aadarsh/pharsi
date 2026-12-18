/**
 * Typed copy helpers shared by UI and features: plural selection, age copy,
 * amount placeholder filling, and accessible row labels (copy deck §1-§12).
 */
import { en, formatCopy } from '@/copy/en';
import type { CategoryKind, IconKey } from '@/domain/categories';
import { ageLabel, clockTimeLabel, isBackupStale } from '@/domain/dates';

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
