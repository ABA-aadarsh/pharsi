/**
 * Deterministic local-time export file names (backup spec §1.1, §3;
 * diagnostics spec §9). Pure TypeScript; no platform imports.
 */

function requireValidInstant(instant: Date): void {
  if (!(instant instanceof Date) || Number.isNaN(instant.getTime())) {
    throw new RangeError('A valid Date is required for an export file name');
  }
}

function partValue(parts: readonly Intl.DateTimeFormatPart[], type: string): string {
  return parts
    .filter((part) => part.type === type)
    .map((part) => part.value)
    .join('');
}

/** Local-time compact stamp `YYYYMMDD-HHmmss` for an instant and IANA zone. */
export function localFileTimestamp(instant: Date, timeZone: string): string {
  requireValidInstant(instant);
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(instant);
  const year = partValue(parts, 'year').padStart(4, '0');
  const month = partValue(parts, 'month').padStart(2, '0');
  const day = partValue(parts, 'day').padStart(2, '0');
  const hour = partValue(parts, 'hour').padStart(2, '0');
  const minute = partValue(parts, 'minute').padStart(2, '0');
  const second = partValue(parts, 'second').padStart(2, '0');
  return `${year}${month}${day}-${hour}${minute}${second}`;
}
