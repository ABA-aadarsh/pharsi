import { parseMonthKey, toLocalDate, type LocalDate, type MonthKey } from '@/domain/dates';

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

export function uuid(n: number): string {
  const hex = n.toString(16).padStart(8, '0');
  return `${hex}-0000-4000-8000-000000000000`;
}

// Fixed timestamps are deliberately after the real clock range in which the
// migration seed runs, so repository writes with injected clocks always satisfy
// updated_at >= created_at while remaining deterministic.
export const FIXED_NOW = '2030-01-01T10:00:00.000Z';
export const LATER_NOW = '2030-01-01T11:00:00.000Z';
export const TODAY = ld('2030-01-01');
export const YESTERDAY = ld('2029-12-31');
export const CURRENT_MONTH = mk(203001);

export const ENTRY_CLOCK = '2030-01-01T09:28:10.123Z';
export const ENTRY_CLOCK_2 = '2030-01-01T09:29:10.123Z';
export const ENTRY_CLOCK_3 = '2030-01-01T09:29:11.456Z';
export const ENTRY_CLOCK_LATER = '2030-01-01T11:30:10.123Z';

export const CATEGORY_CREATED_UUID = uuid(1);
export const CATEGORY_UUID_2 = uuid(2);
export const CATEGORY_UUID_3 = uuid(3);
export const ENTRY_UUID_1 = uuid(10);
export const ENTRY_UUID_2 = uuid(11);
export const ENTRY_UUID_3 = uuid(12);
export const ENTRY_UUID_4 = uuid(13);
export const BUDGET_UUID_1 = uuid(20);
export const BUDGET_UUID_2 = uuid(21);
export const BUDGET_UUID_3 = uuid(22);
export const BUDGET_UUID_4 = uuid(23);
export const BUDGET_UUID_5 = uuid(24);

export const PRESET_FOOD = 'preset_expense_food_drink';
export const PRESET_TRANSPORT = 'preset_expense_transport';
export const PRESET_HEALTH = 'preset_expense_health';
export const PRESET_SHOPPING = 'preset_expense_shopping';
export const PRESET_SALARY = 'preset_income_salary';
export const PRESET_INCOME_OTHER = 'preset_income_other';
