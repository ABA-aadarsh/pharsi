import {
  mapBudgetVersionRow,
  mapCategoryRow,
  mapEntryRow,
  requireMinorUnits,
  requireMonthKey,
  requireTotalMinorUnits,
} from '@/db/repositories/mappers';
import { FIXED_NOW } from './helpers/fixtures';

describe('database row mappers', () => {
  it('maps valid rows and preserves nullable fields', () => {
    expect(
      mapCategoryRow({
        id: 'cat',
        kind: 'expense',
        name: 'Cafe',
        nameKey: 'cafe',
        iconKey: 'coffee',
        colorKey: 'brown',
        sortOrder: 1,
        isArchived: false,
        archivedAt: null,
        createdOn: '2030-01-01',
        createdAt: FIXED_NOW,
        updatedAt: FIXED_NOW,
      }),
    ).toMatchObject({ id: 'cat', archivedAt: null, createdOn: '2030-01-01' });

    expect(
      mapEntryRow({
        id: 'entry',
        kind: 'income',
        amountMinor: 100,
        categoryId: 'cat',
        note: null,
        occurredOn: '2030-01-01',
        createdAt: FIXED_NOW,
        updatedAt: FIXED_NOW,
      }),
    ).toMatchObject({ id: 'entry', note: null, amountMinor: 100 });

    expect(
      mapBudgetVersionRow({
        id: 'budget',
        targetKey: 'overall',
        scope: 'overall',
        categoryId: null,
        effectiveFromMonth: 203001,
        amountMinor: null,
        createdAt: FIXED_NOW,
        updatedAt: FIXED_NOW,
      }),
    ).toMatchObject({ id: 'budget', amountMinor: null, effectiveFromMonth: 203001 });
  });

  it('rejects malformed rows and brands valid values', () => {
    expect(() =>
      mapCategoryRow({
        id: 'cat',
        kind: 'expense',
        name: 'Cafe',
        nameKey: 'cafe',
        iconKey: 'coffee',
        colorKey: 'brown',
        sortOrder: 1,
        isArchived: false,
        archivedAt: null,
        createdOn: 'bad',
        createdAt: FIXED_NOW,
        updatedAt: FIXED_NOW,
      }),
    ).toThrow(/created_on/);
    expect(() =>
      mapEntryRow({
        id: 'entry',
        kind: 'expense',
        amountMinor: 0,
        categoryId: 'cat',
        note: null,
        occurredOn: '2030-01-01',
        createdAt: FIXED_NOW,
        updatedAt: FIXED_NOW,
      }),
    ).toThrow(/amount_minor/);
    expect(() =>
      mapEntryRow({
        id: 'entry',
        kind: 'expense',
        amountMinor: 100,
        categoryId: 'cat',
        note: null,
        occurredOn: 'bad',
        createdAt: FIXED_NOW,
        updatedAt: FIXED_NOW,
      }),
    ).toThrow(/occurred_on/);
    expect(() =>
      mapBudgetVersionRow({
        id: 'budget',
        targetKey: 'overall',
        scope: 'overall',
        categoryId: null,
        effectiveFromMonth: 202613,
        amountMinor: 100,
        createdAt: FIXED_NOW,
        updatedAt: FIXED_NOW,
      }),
    ).toThrow(/effective_from_month/);
    expect(() =>
      mapBudgetVersionRow({
        id: 'budget',
        targetKey: 'overall',
        scope: 'overall',
        categoryId: null,
        effectiveFromMonth: 203001,
        amountMinor: 0,
        createdAt: FIXED_NOW,
        updatedAt: FIXED_NOW,
      }),
    ).toThrow(/amount_minor/);

    expect(requireMinorUnits(1)).toBe(1);
    expect(requireMinorUnits(9_999_999_999)).toBe(9_999_999_999);
    for (const bad of [0, -1, 9_999_999_999 + 1, 1.5]) {
      expect(() => requireMinorUnits(bad)).toThrow(/amount_minor/);
    }
    expect(requireTotalMinorUnits(0)).toBe(0);
    expect(requireTotalMinorUnits(123)).toBe(123);
    for (const bad of [-1, 1.5]) {
      expect(() => requireTotalMinorUnits(bad)).toThrow(/total/);
    }
    expect(requireMonthKey(200001)).toBe(200001);
    expect(requireMonthKey(999912)).toBe(999912);
    for (const bad of [0, 199912, 202613, 1.5]) {
      expect(() => requireMonthKey(bad)).toThrow(/effective_from_month/);
    }
  });
});
