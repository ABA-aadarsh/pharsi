import {
  CAPTURE_PACKAGE_PATTERN,
  MAX_CAPTURE_SOURCES,
  OWN_PACKAGE_NAME,
  isValidCapturePackageName,
  validateSourcePackages,
} from '@/domain/capture';
import { isValidationError } from '@/domain/errors';

function longestName(length: number): string {
  return `${'a'.repeat(length - 2)}.b`;
}

describe('capture package names', () => {
  it('exposes the fixed limits and own package constant', () => {
    expect(MAX_CAPTURE_SOURCES).toBe(100);
    expect(OWN_PACKAGE_NAME).toBe('com.pharsi.app');
    expect(CAPTURE_PACKAGE_PATTERN.test('com.example.bank')).toBe(true);
    expect(CAPTURE_PACKAGE_PATTERN.test('com.example.bank!')).toBe(false);
  });

  it('accepts well-formed Android package names', () => {
    const valid = [
      'com.example.bank',
      'com.example_1.bank_2',
      'com.example.sub.bank',
      'a.b',
      'Com.Example.Bank',
      'a_1.b_2.c3',
      longestName(255),
    ];
    for (const value of valid) {
      expect(isValidCapturePackageName(value)).toBe(true);
    }
  });

  it('rejects malformed names, own package, and overlong values', () => {
    const invalid = [
      '',
      'bank',
      'comexamplebank',
      '.com.example',
      'com.example.',
      'com..example',
      'com.1example',
      '1com.example',
      'com._example.bank',
      'com.example-bank',
      'com.exa mple.bank',
      'com.exämple.bank',
      ' com.example.bank',
      'com.example.bank ',
      'com.pharsi.app',
      longestName(256),
    ];
    for (const value of invalid) {
      expect(isValidCapturePackageName(value)).toBe(false);
    }
  });
});

describe('validateSourcePackages', () => {
  it('returns a new array sorted by code unit without mutating the input', () => {
    const input = ['com.zeta.bank', 'com.alpha.bank', 'com.Alpha.bank', 'com.beta_2.bank'];
    const snapshot = [...input];
    const result = validateSourcePackages(input);
    expect(result).toEqual({
      ok: true,
      value: ['com.Alpha.bank', 'com.alpha.bank', 'com.beta_2.bank', 'com.zeta.bank'],
    });
    expect(result.ok && result.value).not.toBe(input);
    expect(input).toEqual(snapshot);

    const empty: string[] = [];
    expect(validateSourcePackages(empty)).toEqual({ ok: true, value: [] });
    expect(empty).toEqual([]);
  });

  it('accepts exactly 100 packages and rejects more than 100', () => {
    const exactly = Array.from(
      { length: MAX_CAPTURE_SOURCES },
      (_, index) => `com.example.app${String(index).padStart(3, '0')}`,
    );
    const accepted = validateSourcePackages(exactly);
    expect(accepted.ok).toBe(true);
    if (accepted.ok) expect(accepted.value).toHaveLength(MAX_CAPTURE_SOURCES);

    const tooMany = [...exactly, 'com.example.app100'];
    const rejected = validateSourcePackages(tooMany);
    expect(rejected.ok).toBe(false);
    if (!rejected.ok) {
      expect(rejected.error).toMatchObject({
        kind: 'validation',
        code: 'source_invalid',
        field: 'sourcePackage',
      });
    }
  });

  it('rejects duplicate package names with source_invalid', () => {
    const result = validateSourcePackages(['com.example.bank', 'com.example.bank']);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error).toEqual({
      kind: 'validation',
      code: 'source_invalid',
      field: 'sourcePackage',
    });
    expect(JSON.stringify(result.error)).not.toContain('com.example.bank');
  });

  it('rejects invalid entries without echoing the rejected value', () => {
    const invalidValues = [
      'not a package!CANARY_VALUE',
      'com.CANARY-ünïcode.bank',
      ' com.example.bank',
      'com.example.bank ',
      'com.pharsi.app',
      'com.CANARY.bank.',
      longestName(256),
    ];
    for (const badValue of invalidValues) {
      const result = validateSourcePackages(['com.example.valid', badValue]);
      expect(result.ok).toBe(false);
      if (result.ok) continue;
      expect(isValidationError(result.error)).toBe(true);
      expect(result.error).toEqual({
        kind: 'validation',
        code: 'source_invalid',
        field: 'sourcePackage',
      });
      expect(Object.keys(result.error).sort()).toEqual(['code', 'field', 'kind']);
      expect(JSON.stringify(result.error)).not.toContain(badValue);
      expect(`${result.error.kind} ${result.error.code} ${result.error.field ?? ''}`).not.toContain(
        badValue,
      );
    }
  });
});
