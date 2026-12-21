import { getCaptureConfig, replaceCaptureSources } from '@/db/repositories/capture-repo';
import { IncidentCode, isValidationError } from '@/domain/errors';
import { isDbFailure, type DbFailure } from '@/db/errors';
import {
  createTestDatabase,
  expectErr,
  expectOk,
  queryValues,
  type TestSqlJsDatabase,
} from './helpers/sqljs-harness';
import { FIXED_NOW, LATER_NOW } from './helpers/fixtures';

let testDb: TestSqlJsDatabase;

beforeEach(async () => {
  testDb = await createTestDatabase();
});

afterEach(() => {
  testDb.close();
});

function requireDbFailure(error: unknown): DbFailure {
  if (!isDbFailure(error)) {
    throw new Error(`Expected DbFailure, got ${JSON.stringify(error)}`);
  }
  return error;
}

async function rawInsert(packageName: string, addedAt: string = FIXED_NOW): Promise<void> {
  await testDb.connection.run(
    `INSERT INTO capture_sources (package_name, added_at) VALUES (?, ?)`,
    [packageName, addedAt],
  );
}

describe('capture-repo', () => {
  it('starts empty, writes sources with added_at, and reads sorted ascending', async () => {
    expect(await expectOk(getCaptureConfig(testDb.db))).toEqual({ sourcePackages: [] });

    await expectOk(
      replaceCaptureSources(testDb.db, {
        packages: ['com.zeta.bank', 'com.alpha.bank', 'com.beta.bank'],
        nowUtc: FIXED_NOW,
      }),
    );

    expect(await expectOk(getCaptureConfig(testDb.db))).toEqual({
      sourcePackages: ['com.alpha.bank', 'com.beta.bank', 'com.zeta.bank'],
    });
    const rows = await testDb.connection.query(
      'SELECT package_name, added_at FROM capture_sources ORDER BY package_name',
    );
    expect(rows).toEqual([
      { package_name: 'com.alpha.bank', added_at: FIXED_NOW },
      { package_name: 'com.beta.bank', added_at: FIXED_NOW },
      { package_name: 'com.zeta.bank', added_at: FIXED_NOW },
    ]);
  });

  it('replaces previous rows atomically and clears when the list is empty', async () => {
    await expectOk(
      replaceCaptureSources(testDb.db, {
        packages: ['com.one.bank', 'com.two.bank'],
        nowUtc: FIXED_NOW,
      }),
    );
    await expectOk(
      replaceCaptureSources(testDb.db, {
        packages: ['com.three.bank'],
        nowUtc: LATER_NOW,
      }),
    );
    expect(await expectOk(getCaptureConfig(testDb.db))).toEqual({
      sourcePackages: ['com.three.bank'],
    });
    expect(
      await testDb.connection.query('SELECT package_name, added_at FROM capture_sources'),
    ).toEqual([{ package_name: 'com.three.bank', added_at: LATER_NOW }]);

    await expectOk(replaceCaptureSources(testDb.db, { packages: [], nowUtc: FIXED_NOW }));
    expect(await expectOk(getCaptureConfig(testDb.db))).toEqual({ sourcePackages: [] });
    expect(
      (await testDb.connection.query('SELECT COUNT(*) AS count FROM capture_sources'))[0]?.count,
    ).toBe(0);
  });

  it('rolls back the delete and inserts when a package fails database checks', async () => {
    await expectOk(
      replaceCaptureSources(testDb.db, {
        packages: ['com.keep.bank', 'com.also.keep'],
        nowUtc: FIXED_NOW,
      }),
    );
    const before = await testDb.connection.query(
      'SELECT package_name, added_at FROM capture_sources ORDER BY package_name',
    );

    const error = await expectErr(
      replaceCaptureSources(testDb.db, {
        packages: ['com.new.valid', 'com.example-bad', 'com.after.invalid'],
        nowUtc: LATER_NOW,
      }),
    );
    const failure = requireDbFailure(error);
    expect(failure.code).toBe(IncidentCode.DB_WRITE_FAILED);
    expect(failure.operation).toBe('capture.replaceSources');
    expect(failure.context).toMatchObject({ phase: 'write', reason: 'constraint' });

    const after = await testDb.connection.query(
      'SELECT package_name, added_at FROM capture_sources ORDER BY package_name',
    );
    expect(after).toEqual(before);
    expect(after).toEqual([
      { package_name: 'com.also.keep', added_at: FIXED_NOW },
      { package_name: 'com.keep.bank', added_at: FIXED_NOW },
    ]);
    expect(await expectOk(getCaptureConfig(testDb.db))).toEqual({
      sourcePackages: ['com.also.keep', 'com.keep.bank'],
    });
  });

  it('rejects an invalid nowUtc before opening a transaction', async () => {
    const error = await expectErr(
      replaceCaptureSources(testDb.db, {
        packages: ['com.example.bank'],
        nowUtc: 'not-a-timestamp',
      }),
    );
    expect(isValidationError(error)).toBe(true);
    if (isValidationError(error)) {
      expect(error).toMatchObject({ code: 'input_invalid', field: 'nowUtc' });
    }
    expect(queryValues(testDb.raw, 'SELECT COUNT(*) FROM capture_sources')[0]?.[0]).toBe(0);
  });

  it('enforces package_name checks on raw inserts and accepts valid names', async () => {
    const invalidNames = [
      'com.example-bank',
      'com.exa mple.bank',
      'com.example/bank',
      'com.pharsi.app',
      'comexamplebank',
      'ab',
      `${'a'.repeat(254)}.b`,
    ];
    for (const packageName of invalidNames) {
      await expect(rawInsert(packageName)).rejects.toThrow(/CHECK constraint failed/);
    }
    await expect(
      testDb.connection.run(
        `INSERT INTO capture_sources (package_name, added_at) VALUES (?, NULL)`,
        ['com.example.bank'],
      ),
    ).rejects.toThrow(/NOT NULL constraint failed/);

    await rawInsert('com.example.bank', FIXED_NOW);
    await rawInsert('a.b', LATER_NOW);
    await rawInsert(`${'a'.repeat(253)}.b`, FIXED_NOW);
    const rows = await testDb.connection.query(
      'SELECT package_name, added_at FROM capture_sources ORDER BY package_name',
    );
    expect(rows).toEqual([
      { package_name: 'a.b', added_at: LATER_NOW },
      { package_name: `${'a'.repeat(253)}.b`, added_at: FIXED_NOW },
      { package_name: 'com.example.bank', added_at: FIXED_NOW },
    ]);
  });
});
