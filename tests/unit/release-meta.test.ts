import fs from 'node:fs';
import path from 'node:path';
import {
  commitAllInTestRepo,
  createTempDirectory,
  initTestGitRepository,
  readJsonUnknown,
  readTextFile,
  removeTempDirectory,
  runGitOrThrow,
  runNodeScript,
  writeJsonFile,
} from './script-helpers';

interface ReleaseFixtureOptions {
  version?: string;
  versionCode?: number;
  packageVersion?: string;
  lockVersion?: string;
  lockPackageVersion?: string;
  omitLockPackageEntry?: boolean;
}

interface AppJsonFile {
  expo: {
    name?: string;
    version: string;
    android: {
      package?: string;
      versionCode: number;
    };
  };
}

interface PackageJsonFile {
  name?: string;
  version: string;
  private?: boolean;
}

interface LockJsonFile {
  name?: string;
  version: string;
  lockfileVersion?: number;
  packages: Record<string, { name?: string; version?: string }>;
}

interface TagReleaseFixture {
  tag: string;
  version: string;
  versionCode: number;
}

const CLEAN_ENV: Record<string, string | undefined> = {
  GITHUB_REF_TYPE: undefined,
  GITHUB_REF_NAME: undefined,
};

const tempDirectories: string[] = [];

function makeTempDirectory(prefix: string): string {
  const directory = createTempDirectory(prefix);
  tempDirectories.push(directory);
  return directory;
}

afterEach(() => {
  for (const directory of tempDirectories.splice(0)) {
    removeTempDirectory(directory);
  }
});

function writeReleaseFixture(directory: string, options: ReleaseFixtureOptions = {}): void {
  const version = options.version ?? '1.0.0';
  const versionCode = options.versionCode ?? 1;
  writeJsonFile(path.join(directory, 'app.json'), {
    expo: {
      name: 'Pharsi',
      slug: 'pharsi',
      version,
      android: {
        package: 'com.pharsi.app',
        versionCode,
      },
    },
  });
  writeJsonFile(path.join(directory, 'package.json'), {
    name: 'pharsi',
    version: options.packageVersion ?? version,
    private: true,
  });
  const packages: Record<string, { name?: string; version?: string }> = options.omitLockPackageEntry
    ? {}
    : { '': { name: 'pharsi', version: options.lockPackageVersion ?? version } };
  writeJsonFile(path.join(directory, 'package-lock.json'), {
    name: 'pharsi',
    version: options.lockVersion ?? version,
    lockfileVersion: 3,
    packages,
  });
}

function runReleaseMeta(
  directory: string,
  args: readonly string[],
  env: Record<string, string | undefined> = {},
) {
  return runNodeScript('scripts/release-meta.mjs', args, {
    cwd: directory,
    env: { ...CLEAN_ENV, ...env },
  });
}

function readMetadata(directory: string): {
  app: AppJsonFile;
  pkg: PackageJsonFile;
  lock: LockJsonFile;
} {
  return {
    app: readJsonUnknown(path.join(directory, 'app.json')) as AppJsonFile,
    pkg: readJsonUnknown(path.join(directory, 'package.json')) as PackageJsonFile,
    lock: readJsonUnknown(path.join(directory, 'package-lock.json')) as LockJsonFile,
  };
}

function snapshotMetadataFiles(directory: string): Record<string, string> {
  return {
    app: readTextFile(path.join(directory, 'app.json')),
    pkg: readTextFile(path.join(directory, 'package.json')),
    lock: readTextFile(path.join(directory, 'package-lock.json')),
  };
}

function initRepositoryWithRelease(directory: string, message: string): void {
  initTestGitRepository(directory);
  commitAllInTestRepo(directory, message);
}

function createRepoWithPreviousReleases(
  previous: readonly TagReleaseFixture[],
  current: { version: string; versionCode: number },
): string {
  const directory = makeTempDirectory('pharsi-release-tag-');
  initTestGitRepository(directory);
  for (const release of previous) {
    writeReleaseFixture(directory, {
      version: release.version,
      versionCode: release.versionCode,
    });
    commitAllInTestRepo(directory, `release ${release.tag}`);
    runGitOrThrow(['tag', release.tag], directory);
  }
  writeReleaseFixture(directory, current);
  commitAllInTestRepo(directory, 'current release');
  return directory;
}

describe('release-meta prepare', () => {
  it('updates app.json, package.json, and package-lock.json atomically and prints old/new values', () => {
    const directory = makeTempDirectory('pharsi-release-prepare-');
    writeReleaseFixture(directory);

    const result = runReleaseMeta(directory, ['prepare', '1.2.0-beta.1', '7']);

    expect(result.status).toBe(0);
    expect(result.stdout).toContain('"1.0.0"');
    expect(result.stdout).toContain('1.2.0-beta.1');
    expect(result.stdout).toContain('versionCode 7');
    expect(result.stdout).toContain('Nothing was committed, tagged, or pushed.');

    const { app, pkg, lock } = readMetadata(directory);
    expect(app.expo.version).toBe('1.2.0-beta.1');
    expect(app.expo.android.versionCode).toBe(7);
    expect(app.expo.name).toBe('Pharsi');
    expect(pkg.version).toBe('1.2.0-beta.1');
    expect(pkg.private).toBe(true);
    expect(lock.version).toBe('1.2.0-beta.1');
    expect(lock.packages['']?.version).toBe('1.2.0-beta.1');
    expect(lock.lockfileVersion).toBe(3);

    const leftoverTemps = fs
      .readdirSync(directory)
      .filter((entry) => entry.includes('.release-meta-'));
    expect(leftoverTemps).toEqual([]);
  });

  it.each(['0.1.0', '1.0.0', '1.2.0-beta.1', '2.0.0-rc.2', '10.20.30-alpha.10'])(
    'accepts valid version %s',
    (version) => {
      const directory = makeTempDirectory('pharsi-release-prepare-valid-');
      writeReleaseFixture(directory);

      const result = runReleaseMeta(directory, ['prepare', version, '9']);

      expect(result.status).toBe(0);
      const { app, pkg, lock } = readMetadata(directory);
      expect(app.expo.version).toBe(version);
      expect(app.expo.android.versionCode).toBe(9);
      expect(pkg.version).toBe(version);
      expect(lock.version).toBe(version);
      expect(lock.packages['']?.version).toBe(version);
    },
  );

  it.each([
    '01.0.0',
    '1.02.0',
    '1.0.00',
    '1.0',
    '1.0.0.0',
    '1.0.0-alpha',
    '1.0.0-alpha.0',
    '1.0.0-alpha.01',
    '1.0.0-dev.1',
    '1.0.0+build',
    '1.0.0-RC.1',
    'v1.0.0',
    '',
    ' 1.0.0',
  ])('rejects invalid version %j without changing any file', (version) => {
    const directory = makeTempDirectory('pharsi-release-prepare-bad-version-');
    writeReleaseFixture(directory);
    const before = snapshotMetadataFiles(directory);

    const result = runReleaseMeta(directory, ['prepare', version, '2']);

    expect(result.status).toBe(1);
    expect(result.stderr).toContain('Invalid version');
    expect(snapshotMetadataFiles(directory)).toEqual(before);
  });

  it.each(['0', '-1', '1.5', 'abc', '01', '1e3', '', '999999999999999999999999'])(
    'rejects invalid versionCode %j without changing any file',
    (versionCode) => {
      const directory = makeTempDirectory('pharsi-release-prepare-bad-code-');
      writeReleaseFixture(directory);
      const before = snapshotMetadataFiles(directory);

      const result = runReleaseMeta(directory, ['prepare', '1.1.0', versionCode]);

      expect(result.status).toBe(1);
      expect(result.stderr).toContain('Invalid versionCode');
      expect(snapshotMetadataFiles(directory)).toEqual(before);
    },
  );

  it('rejects missing or extra arguments', () => {
    const directory = makeTempDirectory('pharsi-release-prepare-args-');
    writeReleaseFixture(directory);

    expect(runReleaseMeta(directory, ['prepare']).status).toBe(1);
    expect(runReleaseMeta(directory, ['prepare', '1.1.0']).status).toBe(1);
    expect(runReleaseMeta(directory, ['prepare', '1.1.0', '2', 'extra']).status).toBe(1);
  });

  it('rejects a malformed metadata file structure without writing changes', () => {
    const directory = makeTempDirectory('pharsi-release-prepare-structure-');
    writeReleaseFixture(directory, { omitLockPackageEntry: true });
    const before = snapshotMetadataFiles(directory);

    const result = runReleaseMeta(directory, ['prepare', '1.1.0', '2']);

    expect(result.status).toBe(1);
    expect(result.stderr).toContain('packages[""]');
    expect(snapshotMetadataFiles(directory)).toEqual(before);
  });
});

describe('release-meta check (local consistency)', () => {
  it('passes when all three files agree and does not require Git in local mode', () => {
    const directory = makeTempDirectory('pharsi-release-check-local-');
    writeReleaseFixture(directory);

    const result = runReleaseMeta(directory, ['check']);

    expect(result.status).toBe(0);
    expect(result.stdout).toContain('metadata OK');
    expect(result.stdout).toContain('1.0.0');
    expect(result.stdout).toContain('versionCode 1');
  });

  it.each([
    ['package version mismatch', { packageVersion: '1.0.1' }, 'package.json version'],
    ['lock root version mismatch', { lockVersion: '1.0.1' }, 'root version'],
    ['lock packages version mismatch', { lockPackageVersion: '1.0.1' }, 'packages[""].version'],
    ['missing lock packages entry', { omitLockPackageEntry: true }, 'packages[""].version'],
  ] as const)('fails on %s', (_label, options, expectedMessage) => {
    const directory = makeTempDirectory('pharsi-release-check-mismatch-');
    writeReleaseFixture(directory, options);

    const result = runReleaseMeta(directory, ['check']);

    expect(result.status).toBe(1);
    expect(result.stderr).toContain(expectedMessage);
  });

  it.each(['01.0.0', '1.0.0-dev.1', '1.0.0-alpha.0', '1.0', '1.0.0+build'])(
    'fails when the stored version %s is not allowed',
    (version) => {
      const directory = makeTempDirectory('pharsi-release-check-bad-version-');
      writeReleaseFixture(directory, { version });

      const result = runReleaseMeta(directory, ['check']);

      expect(result.status).toBe(1);
      expect(result.stderr).toContain('Invalid version');
    },
  );

  it.each([0, -1, 1.5, '1', null])('fails when android.versionCode is %j', (versionCode) => {
    const directory = makeTempDirectory('pharsi-release-check-bad-code-');
    writeReleaseFixture(directory);
    writeJsonFile(path.join(directory, 'app.json'), {
      expo: {
        name: 'Pharsi',
        slug: 'pharsi',
        version: '1.0.0',
        android: { package: 'com.pharsi.app', versionCode },
      },
    });

    const result = runReleaseMeta(directory, ['check']);

    expect(result.status).toBe(1);
    expect(result.stderr.toLowerCase()).toContain('versioncode');
  });

  it('fails when android.versionCode is missing', () => {
    const directory = makeTempDirectory('pharsi-release-check-missing-code-');
    writeReleaseFixture(directory);
    writeJsonFile(path.join(directory, 'app.json'), {
      expo: {
        name: 'Pharsi',
        slug: 'pharsi',
        version: '1.0.0',
        android: { package: 'com.pharsi.app' },
      },
    });

    const result = runReleaseMeta(directory, ['check']);

    expect(result.status).toBe(1);
    expect(result.stderr).toContain('versionCode is missing');
  });

  it('fails on malformed JSON', () => {
    const directory = makeTempDirectory('pharsi-release-check-json-');
    writeReleaseFixture(directory);
    fs.writeFileSync(path.join(directory, 'package.json'), '{not json', 'utf8');

    const result = runReleaseMeta(directory, ['check']);

    expect(result.status).toBe(1);
    expect(result.stderr).toContain('package.json is not valid JSON');
  });

  it('ignores tag validation when GITHUB_REF_TYPE is not tag', () => {
    const directory = makeTempDirectory('pharsi-release-check-branch-');
    writeReleaseFixture(directory);

    const result = runReleaseMeta(directory, ['check'], {
      GITHUB_REF_TYPE: 'branch',
      GITHUB_REF_NAME: 'v9.9.9',
    });

    expect(result.status).toBe(0);
    expect(result.stdout).not.toContain('tag OK');
  });

  it('fails when GITHUB_REF_TYPE=tag without GITHUB_REF_NAME', () => {
    const directory = makeTempDirectory('pharsi-release-check-env-tag-');
    writeReleaseFixture(directory);

    const result = runReleaseMeta(directory, ['check'], {
      GITHUB_REF_TYPE: 'tag',
      GITHUB_REF_NAME: '',
    });

    expect(result.status).toBe(1);
    expect(result.stderr).toContain('GITHUB_REF_NAME');
  });

  it('rejects unknown arguments and a missing --tag value', () => {
    const directory = makeTempDirectory('pharsi-release-check-args-');
    writeReleaseFixture(directory);

    expect(runReleaseMeta(directory, ['check', '--tag']).status).toBe(1);
    expect(runReleaseMeta(directory, ['check', '--bogus']).status).toBe(1);
    expect(runReleaseMeta(directory, ['unknown-command']).status).toBe(1);
  });
});

describe('release-meta check (tag validation)', () => {
  it('passes when the tag matches and no other v* tags exist', () => {
    const directory = makeTempDirectory('pharsi-release-tag-none-');
    writeReleaseFixture(directory);
    initRepositoryWithRelease(directory, 'initial release');

    const longForm = runReleaseMeta(directory, ['check', '--tag', 'v1.0.0']);
    expect(longForm.status).toBe(0);
    expect(longForm.stdout).toContain('tag OK');
    expect(longForm.stdout).toContain('no other v* tags exist');

    const equalsForm = runReleaseMeta(directory, ['check', '--tag=v1.0.0']);
    expect(equalsForm.status).toBe(0);
  });

  it('passes when the current versionCode is strictly greater than every other v* tag', () => {
    const directory = createRepoWithPreviousReleases(
      [
        { tag: 'v0.1.0', version: '0.1.0', versionCode: 1 },
        { tag: 'v1.0.0', version: '1.0.0', versionCode: 2 },
      ],
      { version: '1.1.0', versionCode: 3 },
    );

    const result = runReleaseMeta(directory, ['check', '--tag', 'v1.1.0']);

    expect(result.status).toBe(0);
    expect(result.stdout).toContain('tag OK');
    expect(result.stdout).toContain('2 checked');
  });

  it('fails when another v* tag has the same versionCode', () => {
    const directory = createRepoWithPreviousReleases(
      [{ tag: 'v1.0.0', version: '1.0.0', versionCode: 2 }],
      { version: '1.1.0', versionCode: 2 },
    );

    const result = runReleaseMeta(directory, ['check', '--tag', 'v1.1.0']);

    expect(result.status).toBe(1);
    expect(result.stderr).toContain('strictly greater');
    expect(result.stderr).toContain('v1.0.0');
    expect(result.stderr).toContain('versionCode 2');
  });

  it('fails when another v* tag has a higher versionCode even though SemVer is lower', () => {
    const directory = createRepoWithPreviousReleases(
      [{ tag: 'v1.0.0', version: '1.0.0', versionCode: 5 }],
      { version: '2.0.0', versionCode: 4 },
    );

    const result = runReleaseMeta(directory, ['check', '--tag', 'v2.0.0']);

    expect(result.status).toBe(1);
    expect(result.stderr).toContain('v1.0.0');
    expect(result.stderr).toContain('versionCode 4');
  });

  it('uses versionCode, not SemVer precedence, to order prereleases', () => {
    const lowerCodeAfterPrerelease = createRepoWithPreviousReleases(
      [{ tag: 'v1.0.0-rc.1', version: '1.0.0-rc.1', versionCode: 4 }],
      { version: '1.0.0', versionCode: 3 },
    );
    const stableWithLowerCode = runReleaseMeta(lowerCodeAfterPrerelease, [
      'check',
      '--tag',
      'v1.0.0',
    ]);
    expect(stableWithLowerCode.status).toBe(1);
    expect(stableWithLowerCode.stderr).toContain('v1.0.0-rc.1');

    const equalCodePrerelease = createRepoWithPreviousReleases(
      [
        { tag: 'v1.0.0-beta.2', version: '1.0.0-beta.2', versionCode: 3 },
        { tag: 'v1.0.0-rc.1', version: '1.0.0-rc.1', versionCode: 4 },
      ],
      { version: '1.0.0-rc.2', versionCode: 4 },
    );
    const rcResult = runReleaseMeta(equalCodePrerelease, ['check', '--tag', 'v1.0.0-rc.2']);
    expect(rcResult.status).toBe(1);
    expect(rcResult.stderr).toContain('v1.0.0-rc.1');

    const increasingPrerelease = createRepoWithPreviousReleases(
      [
        { tag: 'v1.0.0-beta.2', version: '1.0.0-beta.2', versionCode: 3 },
        { tag: 'v1.0.0-rc.1', version: '1.0.0-rc.1', versionCode: 4 },
      ],
      { version: '1.0.0-rc.2', versionCode: 5 },
    );
    expect(runReleaseMeta(increasingPrerelease, ['check', '--tag', 'v1.0.0-rc.2']).status).toBe(0);
  });

  it('fails when the tag version does not equal the metadata version', () => {
    const directory = makeTempDirectory('pharsi-release-tag-mismatch-');
    writeReleaseFixture(directory);
    initRepositoryWithRelease(directory, 'initial release');

    const result = runReleaseMeta(directory, ['check', '--tag', 'v1.0.1']);

    expect(result.status).toBe(1);
    expect(result.stderr).toContain('does not match');
  });

  it.each([
    '1.0.0',
    'v01.0.0',
    'v1.0.0-rc',
    'v1.0.0-rc.0',
    'v1.0.0-rc.01',
    'v1.0.0-dev.1',
    'v1.0.0+build',
    'v1.0.0-',
    'v',
  ])('rejects invalid current tag %j', (tag) => {
    const directory = makeTempDirectory('pharsi-release-tag-invalid-');
    writeReleaseFixture(directory);

    const result = runReleaseMeta(directory, ['check', '--tag', tag]);

    expect(result.status).toBe(1);
    expect(result.stderr).toContain('Invalid release tag');
  });

  it('rejects an empty tag argument', () => {
    const directory = makeTempDirectory('pharsi-release-tag-empty-');
    writeReleaseFixture(directory);

    const result = runReleaseMeta(directory, ['check', '--tag', '']);

    expect(result.status).toBe(1);
    expect(result.stderr).toContain('--tag requires');
  });

  it.each([
    'vnext',
    'v1',
    'v1.0',
    'v01.0.0',
    'v1.0.0-rc',
    'v1.0.0-rc.0',
    'v1.0.0-alpha.01',
    'v1.0.0-dev.1',
    'v1.0.0+build',
    'v1.0.0-',
  ])('fails when another v* tag %j is malformed', (malformedTag) => {
    const directory = createRepoWithPreviousReleases(
      [{ tag: 'v1.0.0', version: '1.0.0', versionCode: 1 }],
      { version: '1.1.0', versionCode: 2 },
    );
    runGitOrThrow(['tag', malformedTag], directory);

    const result = runReleaseMeta(directory, ['check', '--tag', 'v1.1.0']);

    expect(result.status).toBe(1);
    expect(result.stderr).toContain('Malformed existing release tag');
    expect(result.stderr).toContain(malformedTag);
  });

  it('ignores non-v tags', () => {
    const directory = createRepoWithPreviousReleases(
      [{ tag: 'v1.0.0', version: '1.0.0', versionCode: 1 }],
      { version: '1.1.0', versionCode: 2 },
    );
    runGitOrThrow(['tag', 'release-1'], directory);
    runGitOrThrow(['tag', 'nightly'], directory);

    const result = runReleaseMeta(directory, ['check', '--tag', 'v1.1.0']);

    expect(result.status).toBe(0);
  });

  it('fails when another v* tag has no readable app.json', () => {
    const directory = makeTempDirectory('pharsi-release-tag-no-app-json-');
    initTestGitRepository(directory);
    fs.writeFileSync(path.join(directory, 'README.md'), 'no app.json here\n', 'utf8');
    commitAllInTestRepo(directory, 'tagged commit without app.json');
    runGitOrThrow(['tag', 'v0.9.0'], directory);
    writeReleaseFixture(directory, { version: '1.0.0', versionCode: 1 });
    commitAllInTestRepo(directory, 'current release');

    const result = runReleaseMeta(directory, ['check', '--tag', 'v1.0.0']);

    expect(result.status).toBe(1);
    expect(result.stderr).toContain('Could not read app.json');
    expect(result.stderr).toContain('v0.9.0');
  });

  it('fails when another v* tag has malformed app.json', () => {
    const directory = makeTempDirectory('pharsi-release-tag-bad-app-json-');
    initTestGitRepository(directory);
    fs.writeFileSync(path.join(directory, 'app.json'), '{definitely not json', 'utf8');
    commitAllInTestRepo(directory, 'tagged commit with malformed app.json');
    runGitOrThrow(['tag', 'v0.9.0'], directory);
    writeReleaseFixture(directory, { version: '1.0.0', versionCode: 1 });
    commitAllInTestRepo(directory, 'current release');

    const result = runReleaseMeta(directory, ['check', '--tag', 'v1.0.0']);

    expect(result.status).toBe(1);
    expect(result.stderr).toContain('not valid JSON');
    expect(result.stderr).toContain('v0.9.0');
  });

  it('fails when another v* tag has an invalid versionCode', () => {
    const directory = makeTempDirectory('pharsi-release-tag-bad-code-');
    initTestGitRepository(directory);
    writeJsonFile(path.join(directory, 'app.json'), {
      expo: { name: 'Pharsi', version: '0.9.0', android: { versionCode: 0 } },
    });
    commitAllInTestRepo(directory, 'tagged commit with invalid versionCode');
    runGitOrThrow(['tag', 'v0.9.0'], directory);
    writeReleaseFixture(directory, { version: '1.0.0', versionCode: 1 });
    commitAllInTestRepo(directory, 'current release');

    const result = runReleaseMeta(directory, ['check', '--tag', 'v1.0.0']);

    expect(result.status).toBe(1);
    expect(result.stderr).toContain('invalid or missing expo.android.versionCode');
    expect(result.stderr).toContain('v0.9.0');
  });

  it('uses GITHUB_REF_TYPE=tag and GITHUB_REF_NAME as the tag to check', () => {
    const directory = createRepoWithPreviousReleases(
      [{ tag: 'v1.0.0', version: '1.0.0', versionCode: 1 }],
      { version: '1.1.0', versionCode: 2 },
    );

    const passing = runReleaseMeta(directory, ['check'], {
      GITHUB_REF_TYPE: 'tag',
      GITHUB_REF_NAME: 'v1.1.0',
    });
    expect(passing.status).toBe(0);
    expect(passing.stdout).toContain('tag OK');

    const failing = runReleaseMeta(directory, ['check'], {
      GITHUB_REF_TYPE: 'tag',
      GITHUB_REF_NAME: 'v1.2.0',
    });
    expect(failing.status).toBe(1);
    expect(failing.stderr).toContain('does not match');
  });

  it('supports the prepare, commit, tag workflow', () => {
    const directory = createRepoWithPreviousReleases(
      [{ tag: 'v1.0.0', version: '1.0.0', versionCode: 1 }],
      { version: '1.0.0', versionCode: 1 },
    );

    const prepared = runReleaseMeta(directory, ['prepare', '1.1.0', '2']);
    expect(prepared.status).toBe(0);
    commitAllInTestRepo(directory, 'chore(release): v1.1.0');
    runGitOrThrow(['tag', 'v1.1.0'], directory);

    const checked = runReleaseMeta(directory, ['check', '--tag', 'v1.1.0']);
    expect(checked.status).toBe(0);
    expect(checked.stdout).toContain('1 checked');
  });
});
