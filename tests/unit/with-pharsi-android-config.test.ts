import path from 'node:path';
import { REPO_ROOT, runNodeEval } from './script-helpers';

const PLUGIN_PATH = path.join(REPO_ROOT, 'plugins', 'withPharsiAndroidConfig.js');

interface PluginManifestActivity {
  $?: Record<string, string>;
  'intent-filter'?: {
    action?: { $?: Record<string, string> }[];
    category?: { $?: Record<string, string> }[];
  }[];
}

interface PluginManifestDocument {
  manifest: {
    $?: Record<string, string>;
    'uses-permission'?: { $?: Record<string, string> }[];
    application?: {
      $?: Record<string, string>;
      activity?: PluginManifestActivity[];
    }[];
  };
}

interface PluginConstants {
  rules: string;
  overlay: string;
  domains: string[];
}

const APPLY_MANIFEST = '(input, plugin) => plugin.applyAndroidManifest(input)';
const APPLY_GRADLE = '(input, plugin) => plugin.applyAppBuildGradle(input)';

function callPluginRaw(expression: string, input: unknown) {
  const code = [
    "const fs = require('node:fs');",
    `const plugin = require(${JSON.stringify(PLUGIN_PATH)});`,
    "const raw = fs.readFileSync(0, 'utf8');",
    'const input = raw.length > 0 ? JSON.parse(raw) : undefined;',
    `const handler = (${expression});`,
    'const output = handler(input, plugin);',
    'process.stdout.write(JSON.stringify(output === undefined ? null : output));',
  ].join('\n');
  return runNodeEval(code, JSON.stringify(input), REPO_ROOT);
}

function runPluginHandler(expression: string, input: unknown): unknown {
  const result = callPluginRaw(expression, input);
  if (result.status !== 0) {
    throw new Error(`Plugin helper failed: ${result.stderr}`);
  }
  const parsed: unknown = JSON.parse(result.stdout);
  return parsed;
}

function callManifest(expression: string, input: unknown): PluginManifestDocument {
  return runPluginHandler(expression, input) as PluginManifestDocument;
}

function callGradle(expression: string, input: unknown): string {
  const output = runPluginHandler(expression, input);
  if (typeof output !== 'string') {
    throw new Error(`Expected a Gradle string from plugin, received ${typeof output}.`);
  }
  return output;
}

function callPluginConstants(): PluginConstants {
  return runPluginHandler(
    '(input, plugin) => ({ rules: plugin.DATA_EXTRACTION_RULES_XML, overlay: plugin.RELEASE_OVERLAY_MANIFEST_XML, domains: plugin.BACKUP_EXCLUDED_DOMAINS })',
    null,
  ) as PluginConstants;
}

function createManifestFixture(): PluginManifestDocument {
  return {
    manifest: {
      $: { 'xmlns:android': 'http://schemas.android.com/apk/res/android' },
      'uses-permission': [
        { $: { 'android:name': 'android.permission.SCHEDULE_EXACT_ALARM' } },
        { $: { 'android:name': 'android.permission.USE_EXACT_ALARM' } },
        { $: { 'android:name': 'android.permission.CAMERA' } },
      ],
      application: [
        {
          $: { 'android:name': '.MainApplication', 'android:allowBackup': 'true' },
          activity: [
            {
              $: {
                'android:name': '.MainActivity',
                'android:screenOrientation': 'landscape',
              },
              'intent-filter': [
                {
                  action: [{ $: { 'android:name': 'android.intent.action.MAIN' } }],
                  category: [{ $: { 'android:name': 'android.intent.category.LAUNCHER' } }],
                },
              ],
            },
          ],
        },
      ],
    },
  };
}

function permissionNames(manifest: PluginManifestDocument): string[] {
  return (manifest.manifest['uses-permission'] ?? []).flatMap((entry) => {
    const name = entry.$?.['android:name'];
    return name === undefined ? [] : [name];
  });
}

function countOccurrences(haystack: string, needle: string): number {
  return haystack.split(needle).length - 1;
}

function sliceBetween(text: string, startMarker: string, endMarker: string): string {
  const start = text.indexOf(startMarker);
  const end = text.indexOf(endMarker, start + startMarker.length);
  if (start === -1 || end === -1) {
    throw new Error(`Markers ${startMarker} / ${endMarker} not found`);
  }
  return text.slice(start, end + endMarker.length);
}

const GRADLE_FIXTURE = `apply plugin: "com.android.application"
apply plugin: "org.jetbrains.kotlin.android"
apply plugin: "com.facebook.react"

android {
    namespace 'com.pharsi.app'
    defaultConfig {
        applicationId 'com.pharsi.app'
        versionCode 1
        versionName "1.0.0"
    }
    signingConfigs {
        debug {
            storeFile file('debug.keystore')
            storePassword 'android'
            keyAlias 'androiddebugkey'
            keyPassword 'android'
        }
    }
    buildTypes {
        debug {
            signingConfig signingConfigs.debug
        }
        release {
            // Caution! In production, you need to generate your own keystore file.
            signingConfig signingConfigs.debug
            minifyEnabled false
            proguardFiles getDefaultProguardFile("proguard-android-optimize.txt"), "proguard-rules.pro"
        }
    }
}

dependencies {
    implementation("com.facebook.react:react-android")
}
`;

describe('withPharsiAndroidConfig manifest transformation', () => {
  it('disables backup, removes exact alarms, adds notification permissions once, and locks portrait', () => {
    const output = callManifest(APPLY_MANIFEST, createManifestFixture());
    const application = output.manifest.application?.[0];
    expect(application?.$?.['android:allowBackup']).toBe('false');
    expect(application?.$?.['android:fullBackupContent']).toBe('false');
    expect(application?.$?.['android:dataExtractionRules']).toBe(
      '@xml/pharsi_data_extraction_rules',
    );

    const names = permissionNames(output);
    expect(names).not.toContain('android.permission.SCHEDULE_EXACT_ALARM');
    expect(names).not.toContain('android.permission.USE_EXACT_ALARM');
    expect(names).toContain('android.permission.POST_NOTIFICATIONS');
    expect(names).toContain('android.permission.RECEIVE_BOOT_COMPLETED');
    expect(names.filter((name) => name === 'android.permission.POST_NOTIFICATIONS')).toHaveLength(
      1,
    );
    expect(
      names.filter((name) => name === 'android.permission.RECEIVE_BOOT_COMPLETED'),
    ).toHaveLength(1);
    // The plugin does not own the general blocked list; app.json does.
    expect(names).toContain('android.permission.CAMERA');

    const activity = application?.activity?.[0];
    expect(activity?.$?.['android:screenOrientation']).toBe('portrait');
  });

  it('is idempotent', () => {
    const first = callManifest(APPLY_MANIFEST, createManifestFixture());
    const second = callManifest(APPLY_MANIFEST, first);
    expect(second).toEqual(first);
  });

  it('does not duplicate notification and boot permissions that already exist', () => {
    const fixture = createManifestFixture();
    const existing = fixture.manifest['uses-permission'] ?? [];
    existing.push(
      { $: { 'android:name': 'android.permission.POST_NOTIFICATIONS' } },
      { $: { 'android:name': 'android.permission.RECEIVE_BOOT_COMPLETED' } },
    );
    fixture.manifest['uses-permission'] = existing;

    const output = callManifest(APPLY_MANIFEST, fixture);
    const names = permissionNames(output);
    expect(names.filter((name) => name === 'android.permission.POST_NOTIFICATIONS')).toHaveLength(
      1,
    );
    expect(
      names.filter((name) => name === 'android.permission.RECEIVE_BOOT_COMPLETED'),
    ).toHaveLength(1);
  });

  it('falls back to .MainActivity when no intent-filter is present', () => {
    const fixture = createManifestFixture();
    const application = fixture.manifest.application?.[0];
    if (application?.activity?.[0]) {
      delete application.activity[0]['intent-filter'];
    }

    const output = callManifest(APPLY_MANIFEST, fixture);
    expect(output.manifest.application?.[0]?.activity?.[0]?.$?.['android:screenOrientation']).toBe(
      'portrait',
    );
  });

  it('fails loudly when the manifest shape is unusable', () => {
    const missingApplication = callPluginRaw(APPLY_MANIFEST, { manifest: {} });
    expect(missingApplication.status).not.toBe(0);
    expect(missingApplication.stderr).toContain('missing <application>');

    const missingRoot = callPluginRaw(APPLY_MANIFEST, {});
    expect(missingRoot.status).not.toBe(0);
    expect(missingRoot.stderr).toContain('missing the <manifest> root');

    const noActivity = createManifestFixture();
    const application = noActivity.manifest.application?.[0];
    if (application) {
      delete application.activity;
    }
    const missingActivity = callPluginRaw(APPLY_MANIFEST, noActivity);
    expect(missingActivity.status).not.toBe(0);
    expect(missingActivity.stderr).toContain('missing the main launcher activity');
  });
});

describe('withPharsiAndroidConfig resources and constants', () => {
  const constants = callPluginConstants();

  it('excludes every supported domain for cloud backup and device transfer', () => {
    expect(constants.domains).toEqual([
      'root',
      'file',
      'database',
      'sharedpref',
      'external',
      'device_root',
      'device_file',
      'device_database',
      'device_sharedpref',
    ]);
    expect(constants.rules).toContain('<cloud-backup>');
    expect(constants.rules).toContain('<device-transfer>');
    const cloud = sliceBetween(constants.rules, '<cloud-backup>', '</cloud-backup>');
    const transfer = sliceBetween(constants.rules, '<device-transfer>', '</device-transfer>');
    for (const domain of constants.domains) {
      const excludeTag = `<exclude domain="${domain}" path="." />`;
      expect(cloud).toContain(excludeTag);
      expect(transfer).toContain(excludeTag);
    }
    expect(constants.rules).toContain('<?xml version="1.0" encoding="utf-8"?>');
  });

  it('removes INTERNET and SYSTEM_ALERT_WINDOW from release builds only via an overlay', () => {
    expect(constants.overlay).toContain('xmlns:tools="http://schemas.android.com/tools"');
    expect(constants.overlay).toContain(
      '<uses-permission android:name="android.permission.INTERNET" tools:node="remove" />',
    );
    expect(constants.overlay).toContain(
      '<uses-permission android:name="android.permission.SYSTEM_ALERT_WINDOW" tools:node="remove" />',
    );
  });
});

describe('withPharsiAndroidConfig release signing Gradle transformation', () => {
  it('injects an env-driven release signing config and switches the release build type to it', () => {
    const output = callGradle(APPLY_GRADLE, GRADLE_FIXTURE);

    expect(output).toContain("System.getenv('PHARSI_KEYSTORE_PATH')");
    expect(output).toContain("System.getenv('PHARSI_KEYSTORE_PASSWORD')");
    expect(output).toContain("System.getenv('PHARSI_KEY_ALIAS')");
    expect(output).toContain("System.getenv('PHARSI_KEY_PASSWORD')");
    expect(output).toContain("keyAlias pharsiKeyAlias ?: 'pharsi'");
    expect(output).toContain('signingConfigs.release');
    expect(output).toContain('signingConfig signingConfigs.release');
    expect(countOccurrences(output, 'signingConfig signingConfigs.release')).toBe(1);
    expect(countOccurrences(output, 'signingConfig signingConfigs.debug')).toBe(1);
    expect(output).toContain('minifyEnabled false');
    expect(output).toContain('implementation("com.facebook.react:react-android")');

    const signingBlock = sliceBetween(
      output,
      '// PHARSI_RELEASE_SIGNING_BEGIN',
      '// PHARSI_RELEASE_SIGNING_END',
    );
    expect(signingBlock).toContain('release {');
    expect(signingBlock).not.toMatch(/storePassword\s+'/);
    expect(signingBlock).not.toMatch(/keyPassword\s+'/);

    const signingSection = sliceBetween(output, 'signingConfigs {', 'buildTypes {');
    expect(signingSection).toContain('debug {');
    expect(signingSection).toContain('storeFile file(pharsiKeystorePath)');
    expect(signingSection).toContain('if (pharsiKeystorePassword) {');
  });

  it('adds a fail-fast release check that names only missing variable names and never logs values', () => {
    const output = callGradle(APPLY_GRADLE, GRADLE_FIXTURE);
    const checkBlock = sliceBetween(
      output,
      '// PHARSI_RELEASE_SIGNING_CHECK_BEGIN',
      '// PHARSI_RELEASE_SIGNING_CHECK_END',
    );

    expect(checkBlock).toContain('PHARSI_KEYSTORE_PATH');
    expect(checkBlock).toContain('PHARSI_KEYSTORE_PASSWORD');
    expect(checkBlock).toContain('PHARSI_KEY_PASSWORD');
    expect(checkBlock).not.toContain('PHARSI_KEY_ALIAS');
    expect(checkBlock).toContain('Missing release signing environment variable(s):');
    expect(checkBlock).toContain('throw new GradleException');
    expect(checkBlock).toContain("lowerName.contains('release')");
    expect(checkBlock).toContain("lowerName == 'assemble'");
    expect(checkBlock).not.toContain('println');
  });

  it('is idempotent', () => {
    const first = callGradle(APPLY_GRADLE, GRADLE_FIXTURE);
    const second = callGradle(APPLY_GRADLE, first);

    expect(second).toBe(first);
    expect(countOccurrences(second, '// PHARSI_RELEASE_SIGNING_BEGIN')).toBe(1);
    expect(countOccurrences(second, '// PHARSI_RELEASE_SIGNING_END')).toBe(1);
    expect(countOccurrences(second, '// PHARSI_RELEASE_SIGNING_CHECK_BEGIN')).toBe(1);
    expect(countOccurrences(second, '// PHARSI_RELEASE_SIGNING_CHECK_END')).toBe(1);
    expect(countOccurrences(second, 'signingConfig signingConfigs.release')).toBe(1);
  });

  it('fails loudly on unsupported or corrupted Gradle input', () => {
    const missingSigningConfigs = callPluginRaw(APPLY_GRADLE, 'android {\n}\n');
    expect(missingSigningConfigs.status).not.toBe(0);
    expect(missingSigningConfigs.stderr).toContain('Could not find signingConfigs block');

    const noBuildTypes = callPluginRaw(
      APPLY_GRADLE,
      'android {\n    signingConfigs {\n        debug {\n        }\n    }\n}\n',
    );
    expect(noBuildTypes.status).not.toBe(0);
    expect(noBuildTypes.stderr).toContain('Could not find buildTypes block');

    const noReleaseBuildType = callPluginRaw(
      APPLY_GRADLE,
      [
        'android {',
        '    signingConfigs {',
        '        debug {',
        '        }',
        '    }',
        '    buildTypes {',
        '        debug {',
        '            signingConfig signingConfigs.debug',
        '        }',
        '    }',
        '}',
        '',
      ].join('\n'),
    );
    expect(noReleaseBuildType.status).not.toBe(0);
    expect(noReleaseBuildType.stderr).toContain('Could not find release build type');

    const releaseWithoutSigningLine = callPluginRaw(
      APPLY_GRADLE,
      [
        'android {',
        '    signingConfigs {',
        '        debug {',
        '        }',
        '    }',
        '    buildTypes {',
        '        release {',
        '            minifyEnabled false',
        '        }',
        '    }',
        '}',
        '',
      ].join('\n'),
    );
    expect(releaseWithoutSigningLine.status).not.toBe(0);
    expect(releaseWithoutSigningLine.stderr).toContain('no signingConfig line');

    const first = callGradle(APPLY_GRADLE, GRADLE_FIXTURE);
    const corrupted = first.replace('// PHARSI_RELEASE_SIGNING_END\n', '');
    const unterminated = callPluginRaw(APPLY_GRADLE, corrupted);
    expect(unterminated.status).not.toBe(0);
    expect(unterminated.stderr).toContain('unterminated marker block');
  });
});
