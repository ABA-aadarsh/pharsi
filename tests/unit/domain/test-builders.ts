import { parseMonthKey, toLocalDate, type LocalDate, type MonthKey } from '@/domain/dates';
import { toMinorUnits, toTotalMinorUnits, type MinorUnits } from '@/domain/money';
import type { Result } from '@/domain/result';
import type { BudgetVersion } from '@/domain/budgets';
import type { Category } from '@/domain/categories';
import type { Entry } from '@/domain/entries';

export const TS = '2026-12-17T10:00:00.000Z';

export function ld(text: string): LocalDate {
  const value = toLocalDate(text);
  if (value === null) throw new Error(`Invalid test date: ${text}`);
  return value;
}

export function mk(value: number): MonthKey {
  const key = parseMonthKey(value);
  if (key === null) throw new Error(`Invalid test month key: ${String(value)}`);
  return key;
}

export function minor(value: number): MinorUnits {
  const amount = toMinorUnits(value);
  if (amount === null) throw new Error(`Invalid test minor amount: ${String(value)}`);
  return amount;
}

export function total(value: number): MinorUnits {
  const amount = toTotalMinorUnits(value);
  if (amount === null) throw new Error(`Invalid test total: ${String(value)}`);
  return amount;
}

export function category(overrides: Partial<Category> & { readonly id: string }): Category {
  return {
    kind: 'expense',
    name: 'Food & Drink',
    nameKey: 'food & drink',
    iconKey: 'utensils',
    colorKey: 'orange',
    sortOrder: 0,
    isArchived: false,
    archivedAt: null,
    createdOn: ld('2026-01-01'),
    createdAt: TS,
    updatedAt: TS,
    ...overrides,
  };
}

export function overallVersion(
  id: string,
  month: number,
  amountMinor: number | null,
  overrides: Partial<BudgetVersion> = {},
): BudgetVersion {
  return {
    id,
    targetKey: 'overall',
    scope: 'overall',
    categoryId: null,
    effectiveFromMonth: mk(month),
    amountMinor: amountMinor === null ? null : minor(amountMinor),
    createdAt: TS,
    updatedAt: TS,
    ...overrides,
  };
}

export function categoryVersion(
  id: string,
  categoryId: string,
  month: number,
  amountMinor: number | null,
  overrides: Partial<BudgetVersion> = {},
): BudgetVersion {
  return {
    id,
    targetKey: categoryId,
    scope: 'category',
    categoryId,
    effectiveFromMonth: mk(month),
    amountMinor: amountMinor === null ? null : minor(amountMinor),
    createdAt: TS,
    updatedAt: TS,
    ...overrides,
  };
}

export function entry(overrides: Partial<Entry> & { readonly id: string }): Entry {
  return {
    kind: 'expense',
    amountMinor: minor(25000),
    categoryId: 'preset_expense_food_drink',
    note: null,
    occurredOn: ld('2026-12-17'),
    createdAt: TS,
    updatedAt: TS,
    ...overrides,
  };
}

export function expectOkValue<T, E>(result: Result<T, E>): T {
  if (!result.ok) throw new Error('Expected an ok result');
  return result.value;
}

export function expectErrValue<T, E>(result: Result<T, E>): E {
  if (result.ok) throw new Error('Expected an err result');
  return result.error;
}
