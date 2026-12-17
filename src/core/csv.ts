/**
 * CSV encoder (backup spec §3). UTF-8 with BOM, CRLF, RFC 4180 quoting,
 * formula-injection guard for text fields, deterministic export ordering, and
 * integer-paisa amount formatting. Pure TypeScript.
 */
import { localFileTimestamp } from '@/core/filenames';

export const CSV_MIME_TYPE = 'text/csv';
export const CSV_HEADER = 'Date,Type,Category,Amount (Rs),Note';
const CSV_BOM = '\uFEFF';
const CRLF = '\r\n';

export interface CsvEntrySource {
  readonly id: string;
  readonly kind: 'expense' | 'income';
  readonly amountMinor: number;
  readonly categoryId: string;
  readonly note: string | null;
  readonly occurredOn: string;
  readonly createdAt: string;
}

export interface CsvCategorySource {
  readonly id: string;
  readonly name: string;
}

export interface CsvEncodeInput {
  readonly entries: readonly CsvEntrySource[];
  readonly categories: readonly CsvCategorySource[];
}

export interface CsvExportResult {
  readonly fileName: string;
  readonly mimeType: typeof CSV_MIME_TYPE;
  readonly content: string;
}

/** Local-time CSV file name: `pharsi-entries-YYYYMMDD-HHmmss.csv`. */
export function csvFileName(instant: Date, timeZone: string): string {
  return `pharsi-entries-${localFileTimestamp(instant, timeZone)}.csv`;
}

const FORMULA_TRIGGER_PATTERN = /^[^\S\t\r]*[=+\-@\t\r]/u;

/**
 * Formula-injection guard: if the first character after leading whitespace
 * (tab and CR count as triggers themselves) is = + - @ TAB or CR, prefix one
 * ASCII apostrophe.
 */
export function guardFormulaInjection(value: string): string {
  return FORMULA_TRIGGER_PATTERN.test(value) ? `'${value}` : value;
}

/** RFC 4180 field escaping: quote fields containing comma, quote, CR, or LF. */
export function escapeCsvField(value: string): string {
  if (/[",\r\n]/.test(value)) {
    return `"${value.replace(/"/g, '""')}"`;
  }
  return value;
}

function formatCsvField(value: string): string {
  return escapeCsvField(value);
}

function formatGuardedTextField(value: string): string {
  return escapeCsvField(guardFormulaInjection(value));
}

/** Positive decimal with exactly two paisa digits, no grouping or symbol. */
export function formatCsvAmountMinor(amountMinor: number): string {
  if (!Number.isSafeInteger(amountMinor) || amountMinor < 1) {
    throw new RangeError('CSV amountMinor must be a positive safe integer');
  }
  const rupees = Math.floor(amountMinor / 100);
  const paisa = amountMinor % 100;
  return `${String(rupees)}.${String(paisa).padStart(2, '0')}`;
}

function compareStrings(a: string, b: string): number {
  if (a < b) return -1;
  if (a > b) return 1;
  return 0;
}

/** Encode all records as CSV text with BOM, header, and CRLF line endings. */
export function encodeCsv(input: CsvEncodeInput): string {
  const categoryNames = new Map<string, string>();
  for (const category of input.categories) {
    categoryNames.set(category.id, category.name);
  }
  const ordered = [...input.entries].sort(
    (a, b) =>
      compareStrings(a.occurredOn, b.occurredOn) ||
      compareStrings(a.createdAt, b.createdAt) ||
      compareStrings(a.id, b.id),
  );
  const lines: string[] = [CSV_HEADER];
  for (const entry of ordered) {
    const categoryName = categoryNames.get(entry.categoryId);
    if (categoryName === undefined) {
      throw new RangeError('CSV export requires a category for every entry');
    }
    lines.push(
      [
        formatCsvField(entry.occurredOn),
        formatCsvField(entry.kind === 'expense' ? 'Expense' : 'Income'),
        formatGuardedTextField(categoryName),
        formatCsvField(formatCsvAmountMinor(entry.amountMinor)),
        formatGuardedTextField(entry.note ?? ''),
      ].join(','),
    );
  }
  return `${CSV_BOM}${lines.join(CRLF)}${CRLF}`;
}

/** Build the complete CSV export payload (file name, MIME, content). */
export function buildCsvExport(
  input: CsvEncodeInput,
  instant: Date,
  timeZone: string,
): CsvExportResult {
  return {
    fileName: csvFileName(instant, timeZone),
    mimeType: CSV_MIME_TYPE,
    content: encodeCsv(input),
  };
}
