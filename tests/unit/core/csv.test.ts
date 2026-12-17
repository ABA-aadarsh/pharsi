import {
  CSV_HEADER,
  CSV_MIME_TYPE,
  buildCsvExport,
  csvFileName,
  encodeCsv,
  escapeCsvField,
  formatCsvAmountMinor,
  guardFormulaInjection,
  type CsvEntrySource,
} from '@/core/csv';

const CATEGORIES = [
  { id: 'preset_expense_food_drink', name: 'Food & Drink' },
  { id: 'cat_old', name: 'Old Category' },
  { id: 'cat_quote', name: 'Cafe "Blue", Main' },
  { id: 'preset_income_salary', name: 'Salary' },
];

function entry(overrides: Partial<CsvEntrySource> & { readonly id: string }): CsvEntrySource {
  return {
    kind: 'expense',
    amountMinor: 25000,
    categoryId: 'preset_expense_food_drink',
    note: null,
    occurredOn: '2026-12-17',
    createdAt: '2026-12-17T10:00:00.000Z',
    ...overrides,
  };
}

describe('CSV encoder', () => {
  it('encodes header, BOM, CRLF, and zero entries', () => {
    const text = encodeCsv({ entries: [], categories: [] });
    expect(text).toBe(`\uFEFF${CSV_HEADER}\r\n`);
    expect(text.charCodeAt(0)).toBe(0xfeff);
    expect(text).toContain('\r\n');
    expect(text.replace(/\r\n/g, '')).not.toContain('\n'); // only CRLF
    expect(CSV_HEADER).toBe('Date,Type,Category,Amount (Rs),Note');
  });

  it('formats amounts with exactly two paisa digits using integer arithmetic', () => {
    expect(formatCsvAmountMinor(1)).toBe('0.01');
    expect(formatCsvAmountMinor(5)).toBe('0.05');
    expect(formatCsvAmountMinor(50)).toBe('0.50');
    expect(formatCsvAmountMinor(25000)).toBe('250.00');
    expect(formatCsvAmountMinor(125050)).toBe('1250.50');
    expect(formatCsvAmountMinor(999_999_999_999)).toBe('9999999999.99');
    expect(() => formatCsvAmountMinor(0)).toThrow(RangeError);
    expect(() => formatCsvAmountMinor(-1)).toThrow(RangeError);
    expect(() => formatCsvAmountMinor(1.5)).toThrow(RangeError);
  });

  it('escapes RFC 4180 fields with comma, quote, CR, and LF', () => {
    expect(escapeCsvField('plain')).toBe('plain');
    expect(escapeCsvField('a,b')).toBe('"a,b"');
    expect(escapeCsvField('a"b')).toBe('"a""b"');
    expect(escapeCsvField('a\rb')).toBe('"a\rb"');
    expect(escapeCsvField('a\nb')).toBe('"a\nb"');
    expect(escapeCsvField('"a,b"\nc')).toBe('"""a,b""\nc"');
  });

  it('guards every formula trigger character and leaves normal names unchanged', () => {
    expect(guardFormulaInjection('Food & Drink')).toBe('Food & Drink');
    expect(guardFormulaInjection('=SUM(A1:A2)')).toBe("'=SUM(A1:A2)");
    expect(guardFormulaInjection('+SUM(A1)')).toBe("'+SUM(A1)");
    expect(guardFormulaInjection('-1+1')).toBe("'-1+1");
    expect(guardFormulaInjection('@cmd')).toBe("'@cmd");
    expect(guardFormulaInjection('\tcmd')).toBe("'\tcmd");
    expect(guardFormulaInjection('\rcmd')).toBe("'\rcmd");
    expect(guardFormulaInjection('   =cmd')).toBe("'   =cmd");
    expect(guardFormulaInjection(' \t=cmd')).toBe("' \t=cmd");
    expect(guardFormulaInjection('normal  text')).toBe('normal  text');
    expect(guardFormulaInjection('')).toBe('');
  });

  it('encodes a deterministic golden CSV with ordering, escaping, archived names, and notes', () => {
    const text = encodeCsv({
      categories: CATEGORIES,
      entries: [
        entry({
          id: 'zzzz',
          kind: 'income',
          amountMinor: 125050,
          categoryId: 'preset_income_salary',
          note: ' =SUM(CANARY)',
          occurredOn: '2026-12-17',
          createdAt: '2026-12-17T12:00:00.000Z',
        }),
        entry({
          id: 'bbbb',
          amountMinor: 250,
          categoryId: 'cat_quote',
          note: 'lunch, "team"',
          occurredOn: '2026-12-16',
          createdAt: '2026-12-16T09:00:00.000Z',
        }),
        entry({
          id: 'aaaa',
          amountMinor: 5,
          categoryId: 'cat_old',
          note: null,
          occurredOn: '2026-12-16',
          createdAt: '2026-12-16T09:00:00.000Z',
        }),
        entry({
          id: 'cccc',
          amountMinor: 25000,
          categoryId: 'preset_expense_food_drink',
          note: '@mention',
          occurredOn: '2026-12-17',
          createdAt: '2026-12-17T10:00:00.000Z',
        }),
      ],
    });
    const expected = [
      '\uFEFFDate,Type,Category,Amount (Rs),Note\r\n',
      '2026-12-16,Expense,Old Category,0.05,\r\n',
      '2026-12-16,Expense,"Cafe ""Blue"", Main",2.50,"lunch, ""team"""\r\n',
      "2026-12-17,Expense,Food & Drink,250.00,'@mention\r\n",
      "2026-12-17,Income,Salary,1250.50,' =SUM(CANARY)\r\n",
    ].join('');
    expect(text).toBe(expected);
  });

  it('guards formula triggers in category names and quotes afterwards', () => {
    const text = encodeCsv({
      entries: [
        entry({ id: 'a', categoryId: 'c1', amountMinor: 100 }),
        entry({ id: 'b', categoryId: 'c2', amountMinor: 100 }),
        entry({ id: 'c', categoryId: 'c3', amountMinor: 100 }),
        entry({ id: 'd', categoryId: 'c4', amountMinor: 100 }),
        entry({ id: 'e', categoryId: 'c5', amountMinor: 100 }),
        entry({ id: 'f', categoryId: 'c6', amountMinor: 100 }),
      ],
      categories: [
        { id: 'c1', name: '=cmd' },
        { id: 'c2', name: '+cmd' },
        { id: 'c3', name: '-cmd' },
        { id: 'c4', name: '@cmd' },
        { id: 'c5', name: '\t=cmd' },
        { id: 'c6', name: '\r=cmd,quoted' },
      ],
    });
    expect(text).toContain("2026-12-17,Expense,'=cmd,1.00,\r\n");
    expect(text).toContain("2026-12-17,Expense,'+cmd,1.00,\r\n");
    expect(text).toContain("2026-12-17,Expense,'-cmd,1.00,\r\n");
    expect(text).toContain("2026-12-17,Expense,'@cmd,1.00,\r\n");
    expect(text).toContain("2026-12-17,Expense,'\t=cmd,1.00,\r\n");
    expect(text).toContain('2026-12-17,Expense,"\'\r=cmd,quoted",1.00,\r\n');
  });

  it('throws a safe error when an entry references a missing category', () => {
    expect(() =>
      encodeCsv({
        entries: [entry({ id: 'a', categoryId: 'missing' })],
        categories: [],
      }),
    ).toThrow('CSV export requires a category for every entry');
  });

  it('builds file names and payloads with local timestamp and MIME', () => {
    const instant = new Date('2026-12-17T15:30:05.000Z');
    expect(csvFileName(instant, 'UTC')).toBe('pharsi-entries-20261217-153005.csv');
    expect(csvFileName(instant, 'Asia/Kathmandu')).toBe('pharsi-entries-20261217-211505.csv');
    const payload = buildCsvExport(
      { entries: [entry({ id: 'a' })], categories: CATEGORIES },
      instant,
      'UTC',
    );
    expect(payload.fileName).toBe('pharsi-entries-20261217-153005.csv');
    expect(payload.mimeType).toBe(CSV_MIME_TYPE);
    expect(payload.mimeType).toBe('text/csv');
    expect(payload.content.startsWith('\uFEFF')).toBe(true);
    expect(() => csvFileName(new Date('invalid'), 'UTC')).toThrow(RangeError);
    expect(() => csvFileName('not a date' as unknown as Date, 'UTC')).toThrow(RangeError);
  });
});
