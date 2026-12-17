import fs from 'node:fs';
import path from 'node:path';
import {
  createTempDirectory,
  removeTempDirectory,
  runNodeScript,
  writeTextFile,
} from './script-helpers';

const REQUIRED_DOMAINS = [
  'root',
  'file',
  'database',
  'sharedpref',
  'external',
  'device_root',
  'device_file',
  'device_database',
  'device_sharedpref',
] as const;

function buildRulesSection(sectionName: string, domains: readonly string[]): string {
  const excludes = domains
    .map((domain) => `    <exclude domain="${domain}" path="." />`)
    .join('\n');
  return `  <${sectionName}>\n${excludes}\n  </${sectionName}>`;
}

function buildRules(
  overrides: { cloud?: readonly string[]; transfer?: readonly string[] } = {},
): string {
  const cloud = overrides.cloud ?? REQUIRED_DOMAINS;
  const transfer = overrides.transfer ?? REQUIRED_DOMAINS;
  return [
    '<?xml version="1.0" encoding="utf-8"?>',
    '<data-extraction-rules>',
    buildRulesSection('cloud-backup', cloud),
    buildRulesSection('device-transfer', transfer),
    '</data-extraction-rules>',
    '',
  ].join('\n');
}

const VALID_MANIFEST = `<?xml version="1.0" encoding="utf-8"?>
<manifest xmlns:android="http://schemas.android.com/apk/res/android"
    xmlns:tools="http://schemas.android.com/tools"
    package="com.pharsi.app">
  <uses-permission android:name="android.permission.POST_NOTIFICATIONS"/>
  <uses-permission android:name="android.permission.RECEIVE_BOOT_COMPLETED"/>
  <uses-permission android:name="android.permission.VIBRATE"/>
  <application
      android:name=".MainApplication"
      android:allowBackup="false"
      android:fullBackupContent="false"
      android:dataExtractionRules="@xml/pharsi_data_extraction_rules"
      android:label="@string/app_name">
    <activity
        android:name=".MainActivity"
        android:exported="true"
        android:screenOrientation="portrait">
      <intent-filter>
        <action android:name="android.intent.action.MAIN"/>
        <category android:name="android.intent.category.LAUNCHER"/>
      </intent-filter>
    </activity>
  </application>
</manifest>
`;

const VALID_RULES = buildRules();

const tempDirectories: string[] = [];
let fixtureCounter = 0;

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

function runVerifierOnContent(manifestXml: string, rulesXml: string) {
  fixtureCounter += 1;
  const directory = makeTempDirectory(`pharsi-manifest-${String(fixtureCounter)}-`);
  const manifestPath = path.join(directory, 'AndroidManifest.xml');
  const rulesPath = path.join(directory, 'pharsi_data_extraction_rules.xml');
  writeTextFile(manifestPath, manifestXml);
  writeTextFile(rulesPath, rulesXml);
  return runNodeScript(
    'scripts/verify-android-manifest.mjs',
    ['--manifest', manifestPath, '--rules', rulesPath],
    { cwd: directory },
  );
}

function injectPermission(permissionName: string): string {
  return VALID_MANIFEST.replace(
    '<application',
    `  <uses-permission android:name="${permissionName}"/>\n  <application`,
  );
}

describe('Android manifest verification (scripts/verify-android-manifest.mjs)', () => {
  it('passes for a merged manifest and rules resource that satisfy every requirement', () => {
    const result = runVerifierOnContent(VALID_MANIFEST, VALID_RULES);

    expect(result.status).toBe(0);
    expect(result.stdout).toContain('verify-android-manifest: passed');
    expect(result.stdout).toContain('allowBackup=false');
    expect(result.stdout).toContain('portrait');
  });

  it.each([
    [
      'allowBackup="true"',
      VALID_MANIFEST.replace('android:allowBackup="false"', 'android:allowBackup="true"'),
      'android:allowBackup="false"',
    ],
    [
      'fullBackupContent="true"',
      VALID_MANIFEST.replace(
        'android:fullBackupContent="false"',
        'android:fullBackupContent="true"',
      ),
      'android:fullBackupContent="false"',
    ],
    [
      'a missing fullBackupContent attribute',
      VALID_MANIFEST.replace('      android:fullBackupContent="false"\n', ''),
      'android:fullBackupContent="false"',
    ],
    [
      'a missing dataExtractionRules attribute',
      VALID_MANIFEST.replace(
        '      android:dataExtractionRules="@xml/pharsi_data_extraction_rules"\n',
        '',
      ),
      'android:dataExtractionRules',
    ],
    [
      'a wrong dataExtractionRules reference',
      VALID_MANIFEST.replace('@xml/pharsi_data_extraction_rules', '@xml/cloud_backup_rules'),
      'android:dataExtractionRules',
    ],
    [
      'landscape orientation on the main activity',
      VALID_MANIFEST.replace(
        'android:screenOrientation="portrait"',
        'android:screenOrientation="landscape"',
      ),
      'screenOrientation="portrait"',
    ],
    [
      'a missing screenOrientation attribute',
      VALID_MANIFEST.replace(
        '        android:screenOrientation="portrait">',
        '        android:exported="true">',
      ),
      'screenOrientation="portrait"',
    ],
    [
      'a missing application element',
      VALID_MANIFEST.replace('<application', '<app').replace('</application>', '</app>'),
      'no <application> element',
    ],
    [
      'a missing launcher activity',
      VALID_MANIFEST.replace('android.intent.action.MAIN', 'android.intent.action.VIEW'),
      'no MAIN/LAUNCHER activity',
    ],
  ] as const)('fails for %s', (_label, manifestXml, expectedMessage) => {
    const result = runVerifierOnContent(manifestXml, VALID_RULES);

    expect(result.status).toBe(1);
    expect(result.stderr).toContain(expectedMessage);
  });

  it.each([
    'android.permission.SCHEDULE_EXACT_ALARM',
    'android.permission.USE_EXACT_ALARM',
    'android.permission.AD_ID',
    'com.google.android.gms.permission.AD_ID',
    'android.permission.CAMERA',
    'android.permission.RECORD_AUDIO',
    'android.permission.ACCESS_FINE_LOCATION',
    'android.permission.ACCESS_COARSE_LOCATION',
    'android.permission.READ_CONTACTS',
    'android.permission.WRITE_CONTACTS',
    'android.permission.READ_EXTERNAL_STORAGE',
    'android.permission.WRITE_EXTERNAL_STORAGE',
    'android.permission.INTERNET',
    'android.permission.SYSTEM_ALERT_WINDOW',
  ])('fails when forbidden permission %s is declared', (permissionName) => {
    const result = runVerifierOnContent(injectPermission(permissionName), VALID_RULES);

    expect(result.status).toBe(1);
    expect(result.stderr).toContain(permissionName);
  });

  it.each(['android.permission.POST_NOTIFICATIONS', 'android.permission.RECEIVE_BOOT_COMPLETED'])(
    'fails when required permission %s is missing',
    (permissionName) => {
      const manifestWithoutPermission = VALID_MANIFEST.replace(
        `  <uses-permission android:name="${permissionName}"/>\n`,
        '',
      );

      const result = runVerifierOnContent(manifestWithoutPermission, VALID_RULES);

      expect(result.status).toBe(1);
      expect(result.stderr).toContain('Required permission is missing');
      expect(result.stderr).toContain(permissionName);
    },
  );

  it('ignores tools:node="remove" declarations when checking declared permissions', () => {
    const manifestWithRemovals = VALID_MANIFEST.replace(
      '<application',
      [
        '  <uses-permission android:name="android.permission.SCHEDULE_EXACT_ALARM" tools:node="remove"/>',
        '  <uses-permission android:name="android.permission.INTERNET" tools:node="remove"/>',
        '  <uses-permission android:name="android.permission.SYSTEM_ALERT_WINDOW" tools:node="removeAll"/>',
        '  <application',
      ].join('\n'),
    );

    const result = runVerifierOnContent(manifestWithRemovals, VALID_RULES);

    expect(result.status).toBe(0);
  });

  it('fails when the rules XML is missing the data-extraction-rules root', () => {
    const rules = VALID_RULES.replace('<data-extraction-rules>', '<rules>').replace(
      '</data-extraction-rules>',
      '</rules>',
    );

    const result = runVerifierOnContent(VALID_MANIFEST, rules);

    expect(result.status).toBe(1);
    expect(result.stderr).toContain('<data-extraction-rules>');
  });

  it('fails when the cloud-backup section is missing', () => {
    const rules = VALID_RULES.replace(buildRulesSection('cloud-backup', REQUIRED_DOMAINS), '');

    const result = runVerifierOnContent(VALID_MANIFEST, rules);

    expect(result.status).toBe(1);
    expect(result.stderr).toContain('missing the <cloud-backup> section');
  });

  it('fails when the device-transfer section is missing', () => {
    const rules = VALID_RULES.replace(buildRulesSection('device-transfer', REQUIRED_DOMAINS), '');

    const result = runVerifierOnContent(VALID_MANIFEST, rules);

    expect(result.status).toBe(1);
    expect(result.stderr).toContain('missing the <device-transfer> section');
  });

  it('fails when cloud-backup is missing any required excluded domain', () => {
    for (const missingDomain of REQUIRED_DOMAINS) {
      const rules = buildRules({
        cloud: REQUIRED_DOMAINS.filter((domain) => domain !== missingDomain),
      });
      const result = runVerifierOnContent(VALID_MANIFEST, rules);
      expect(result.status).toBe(1);
      expect(result.stderr).toContain(`domain "${missingDomain}"`);
      expect(result.stderr).toContain('<cloud-backup>');
    }
  });

  it('fails when device-transfer is missing any required excluded domain', () => {
    for (const missingDomain of REQUIRED_DOMAINS) {
      const rules = buildRules({
        transfer: REQUIRED_DOMAINS.filter((domain) => domain !== missingDomain),
      });
      const result = runVerifierOnContent(VALID_MANIFEST, rules);
      expect(result.status).toBe(1);
      expect(result.stderr).toContain(`domain "${missingDomain}"`);
      expect(result.stderr).toContain('<device-transfer>');
    }
  });

  it('fails when an exclude uses a path other than "." for a required domain', () => {
    const rules = VALID_RULES.replace(
      '<exclude domain="database" path="." />',
      '<exclude domain="database" path="databases" />',
    );

    const result = runVerifierOnContent(VALID_MANIFEST, rules);

    expect(result.status).toBe(1);
    expect(result.stderr).toContain('domain "database"');
  });

  it('fails with clear errors for missing files and bad CLI arguments', () => {
    const directory = makeTempDirectory('pharsi-manifest-cli-');
    const manifestPath = path.join(directory, 'AndroidManifest.xml');
    const rulesPath = path.join(directory, 'rules.xml');
    writeTextFile(manifestPath, VALID_MANIFEST);
    writeTextFile(rulesPath, VALID_RULES);

    const missingManifest = runNodeScript(
      'scripts/verify-android-manifest.mjs',
      ['--manifest', path.join(directory, 'missing.xml'), '--rules', rulesPath],
      { cwd: directory },
    );
    expect(missingManifest.status).toBe(1);
    expect(missingManifest.stderr).toContain('could not read manifest');

    const missingRules = runNodeScript(
      'scripts/verify-android-manifest.mjs',
      ['--manifest', manifestPath, '--rules', path.join(directory, 'missing-rules.xml')],
      { cwd: directory },
    );
    expect(missingRules.status).toBe(1);
    expect(missingRules.stderr).toContain('could not read data extraction rules');

    const unknownArgument = runNodeScript('scripts/verify-android-manifest.mjs', ['--bogus'], {
      cwd: directory,
    });
    expect(unknownArgument.status).toBe(1);
    expect(unknownArgument.stderr).toContain('Unknown argument');

    const missingValue = runNodeScript('scripts/verify-android-manifest.mjs', ['--manifest'], {
      cwd: directory,
    });
    expect(missingValue.status).toBe(1);
    expect(missingValue.stderr).toContain('requires a path value');
  });

  it('discovers the newest merged release manifest and default rules resource under android/', () => {
    const directory = makeTempDirectory('pharsi-manifest-discover-');
    const androidRoot = path.join(directory, 'android');
    const releaseManifestPath = path.join(
      androidRoot,
      'app',
      'build',
      'intermediates',
      'merged_manifests',
      'release',
      'processReleaseManifest',
      'AndroidManifest.xml',
    );
    const debugManifestPath = path.join(
      androidRoot,
      'app',
      'build',
      'intermediates',
      'merged_manifests',
      'debug',
      'processDebugManifest',
      'AndroidManifest.xml',
    );
    writeTextFile(releaseManifestPath, VALID_MANIFEST);
    writeTextFile(
      debugManifestPath,
      VALID_MANIFEST.replace(
        'android:screenOrientation="portrait"',
        'android:screenOrientation="landscape"',
      ),
    );
    writeTextFile(
      path.join(
        androidRoot,
        'app',
        'src',
        'main',
        'res',
        'xml',
        'pharsi_data_extraction_rules.xml',
      ),
      VALID_RULES,
    );

    const passing = runNodeScript(
      'scripts/verify-android-manifest.mjs',
      ['--android-root', androidRoot],
      { cwd: directory },
    );
    expect(passing.status).toBe(0);
    expect(passing.stdout).toContain(releaseManifestPath);

    fs.rmSync(path.dirname(releaseManifestPath), { recursive: true, force: true });
    const failing = runNodeScript(
      'scripts/verify-android-manifest.mjs',
      ['--android-root', androidRoot],
      { cwd: directory },
    );
    expect(failing.status).toBe(1);
    expect(failing.stderr).toContain('could not find a merged release AndroidManifest.xml');
  });
});
