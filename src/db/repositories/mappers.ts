/**
 * Row mappers from Drizzle SQLite rows to domain shapes and branded values.
 * Constraints guarantee valid stored values; mappings still reject malformed
 * rows explicitly so a corrupt database becomes a typed query failure instead
 * of silently leaking an invalid branded value.
 */
import { isValidAmountMinor, toTotalMinorUnits, type MinorUnits } from '@/domain/money';
import { parseMonthKey, toLocalDate, type MonthKey } from '@/domain/dates';
import type { Category } from '@/domain/categories';
import type { Entry } from '@/domain/entries';
import type { BudgetVersion } from '@/domain/budgets';
import type { BudgetVersionRow, CategoryRow, EntryRow } from '@/db/schema';

export function requireMinorUnits(value: number): MinorUnits {
  if (!isValidAmountMinor(value)) {
    throw new RangeError('Invalid amount_minor value in database row');
  }
  return value;
}

export function requireTotalMinorUnits(value: number): MinorUnits {
  const total = toTotalMinorUnits(value);
  if (total === null) {
    throw new RangeError('Invalid total amount value in database query');
  }
  return total;
}

export function requireMonthKey(value: number): MonthKey {
  const monthKey = parseMonthKey(value);
  if (monthKey === null) {
    throw new RangeError('Invalid effective_from_month value in database row');
  }
  return monthKey;
}

export function mapCategoryRow(row: CategoryRow): Category {
  const createdOn = toLocalDate(row.createdOn);
  if (createdOn === null) {
    throw new RangeError('Invalid created_on value in categories row');
  }
  return {
    id: row.id,
    kind: row.kind,
    name: row.name,
    nameKey: row.nameKey,
    iconKey: row.iconKey,
    colorKey: row.colorKey,
    sortOrder: row.sortOrder,
    isArchived: row.isArchived,
    archivedAt: row.archivedAt ?? null,
    createdOn,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

export function mapEntryRow(row: EntryRow): Entry {
  const occurredOn = toLocalDate(row.occurredOn);
  if (occurredOn === null) {
    throw new RangeError('Invalid occurred_on value in entries row');
  }
  return {
    id: row.id,
    kind: row.kind,
    amountMinor: requireMinorUnits(row.amountMinor),
    categoryId: row.categoryId,
    note: row.note ?? null,
    occurredOn,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

export function mapBudgetVersionRow(row: BudgetVersionRow): BudgetVersion {
  return {
    id: row.id,
    targetKey: row.targetKey,
    scope: row.scope,
    categoryId: row.categoryId ?? null,
    effectiveFromMonth: requireMonthKey(row.effectiveFromMonth),
    amountMinor: row.amountMinor === null ? null : requireMinorUnits(row.amountMinor),
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}
