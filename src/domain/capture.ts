/**
 * Message capture domain shapes and package validation (domain spec §6.5,
 * capture spec §2).
 *
 * Pure TypeScript: no React Native, Expo, database, or logging imports.
 */
import type { LocalDate } from '@/domain/dates';
import { validationError, type ValidationError } from '@/domain/errors';
import type { EntryKind } from '@/domain/entries';
import { err, ok, type Result } from '@/domain/result';

export const MAX_CAPTURE_SOURCES = 100;

export const CAPTURE_PACKAGE_PATTERN = /^[A-Za-z][A-Za-z0-9_]*(\.[A-Za-z][A-Za-z0-9_]*)+$/;

export const OWN_PACKAGE_NAME = 'com.pharsi.app';

export interface CaptureConfig {
  readonly sourcePackages: readonly string[];
}

export interface CaptureCandidateView {
  readonly id: string;
  readonly sourcePackage: string;
  readonly sourceAppLabel: string;
  readonly kind: EntryKind;
  readonly amountMinor: number;
  readonly occurredOn: LocalDate;
  readonly capturedAt: number;
}

/** Android package name accepted for watched capture sources (exact, no trimming). */
export function isValidCapturePackageName(value: string): boolean {
  return value.length <= 255 && value !== OWN_PACKAGE_NAME && CAPTURE_PACKAGE_PATTERN.test(value);
}

/**
 * Validate watched source packages. Package names are kept exact (no
 * trimming), duplicates are rejected, at most 100 are allowed, and the
 * returned list is a new array sorted ascending by UTF-16 code unit.
 * Validation errors never include the rejected value.
 */
export function validateSourcePackages(
  raw: readonly string[],
): Result<readonly string[], ValidationError> {
  if (raw.length > MAX_CAPTURE_SOURCES) {
    return err(validationError('source_invalid', { field: 'sourcePackage' }));
  }
  const seen = new Set<string>();
  for (const packageName of raw) {
    if (!isValidCapturePackageName(packageName) || seen.has(packageName)) {
      return err(validationError('source_invalid', { field: 'sourcePackage' }));
    }
    seen.add(packageName);
  }
  const sorted = [...raw].sort();
  return ok(sorted);
}
