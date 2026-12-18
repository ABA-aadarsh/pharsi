import type { Category } from '@/domain/categories';
import type { Entry } from '@/domain/entries';
import { toLocalDate, type LocalDate } from '@/domain/dates';
import { toMinorUnits, type MinorUnits } from '@/domain/money';

function requireLocalDate(text: string): LocalDate {
  const value = toLocalDate(text);
  if (value === null) throw new Error(`invalid test date: ${text}`);
  return value;
}

function requireMinor(value: number): MinorUnits {
  const minor = toMinorUnits(value);
  if (minor === null) {
    if (value === 0) return 0 as MinorUnits;
    throw new Error(`invalid test amount: ${String(value)}`);
  }
  return minor;
}

export function makeCategory(overrides: Partial<Category> = {}): Category {
  return {
    id: 'preset_expense_food_drink',
    kind: 'expense',
    name: 'Food & Drink',
    nameKey: 'food & drink',
    iconKey: 'utensils',
    colorKey: 'orange',
    sortOrder: 0,
    isArchived: false,
    archivedAt: null,
    createdOn: requireLocalDate('2026-12-01'),
    createdAt: '2026-12-01T00:00:00.000Z',
    updatedAt: '2026-12-01T00:00:00.000Z',
    ...overrides,
  };
}

export function makeEntry(overrides: Partial<Entry> = {}): Entry {
  const rawAmount = overrides.amountMinor ?? 25_000;
  return {
    id: '11111111-1111-4111-8111-111111111111',
    kind: 'expense',
    amountMinor: requireMinor(rawAmount),
    categoryId: 'preset_expense_food_drink',
    note: null,
    occurredOn: requireLocalDate('2026-12-17'),
    createdAt: '2026-12-17T10:00:00.000Z',
    updatedAt: '2026-12-17T10:00:00.000Z',
    ...overrides,
  };
}

export function minor(value: number): MinorUnits {
  return requireMinor(value);
}

export function localDate(text: string): LocalDate {
  return requireLocalDate(text);
}
