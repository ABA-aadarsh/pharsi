#!/usr/bin/env node
/**
 * Release manifest verification (architecture spec §2.2, testing spec §1.5).
 *
 * Inspects the merged Android manifest and the data-extraction-rules resource
 * and fails when any privacy or notification guardrail regresses:
 * - application allowBackup="false", fullBackupContent="false", and
 *   dataExtractionRules="@xml/pharsi_data_extraction_rules";
 * - the capture NotificationListenerService is present exactly once with the
 *   listener permission, not exported, and the required service action;
 * - the CaptureDeleteReceiver is present and not exported;
 * - <queries> contains the MAIN/LAUNCHER intent for installed-app listing;
 * - the rules XML excludes every supported backup domain for both
 *   <cloud-backup> and <device-transfer>;
 * - no exact-alarm permission, no ads permission, none of the blocked
 *   dangerous permissions (including SMS and package-query permissions), and
 *   no release-unnecessary permissions (INTERNET, SYSTEM_ALERT_WINDOW);
 * - POST_NOTIFICATIONS and RECEIVE_BOOT_COMPLETED are present;
 * - the main launcher activity is locked to portrait orientation.
 *
 * Usage:
 *   node scripts/verify-android-manifest.mjs [--manifest <path>] [--rules <path>] [--android-root <dir>]
 *
 * Without --manifest the script searches android/app/build/intermediates for
 * the newest merged release AndroidManifest.xml, which exists after a Gradle
 * release build.
 */

import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';

const DATA_EXTRACTION_RULES_RESOURCE = 'pharsi_data_extraction_rules';
const DATA_EXTRACTION_RULES_REFERENCE = `@xml/${DATA_EXTRACTION_RULES_RESOURCE}`;
const DATA_EXTRACTION_RULES_RELATIVE_PATH = `app/src/main/res/xml/${DATA_EXTRACTION_RULES_RESOURCE}.xml`;

const REQUIRED_EXCLUDED_DOMAINS = Object.freeze([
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

const REQUIRED_PERMISSIONS = Object.freeze([
  'android.permission.POST_NOTIFICATIONS',
  'android.permission.RECEIVE_BOOT_COMPLETED',
]);

const FORBIDDEN_EXACT_ALARM_PERMISSIONS = Object.freeze([
  'android.permission.SCHEDULE_EXACT_ALARM',
  'android.permission.USE_EXACT_ALARM',
]);

const FORBIDDEN_BLOCKED_PERMISSIONS = Object.freeze([
  'android.permission.CAMERA',
  'android.permission.RECORD_AUDIO',
  'android.permission.ACCESS_FINE_LOCATION',
  'android.permission.ACCESS_COARSE_LOCATION',
  'android.permission.READ_CONTACTS',
  'android.permission.WRITE_CONTACTS',
  'android.permission.READ_EXTERNAL_STORAGE',
  'android.permission.WRITE_EXTERNAL_STORAGE',
  'android.permission.RECEIVE_SMS',
  'android.permission.READ_SMS',
  'android.permission.SEND_SMS',
  'android.permission.RECEIVE_MMS',
  'android.permission.RECEIVE_WAP_PUSH',
  'android.permission.QUERY_ALL_PACKAGES',
  'android.permission.BIND_ACCESSIBILITY_SERVICE',
  'android.permission.BIND_NOTIFICATION_LISTENER_SERVICE',
]);

const CAPTURE_LISTENER_ACTION = 'android.service.notification.NotificationListenerService';
const CAPTURE_SERVICE_CLASS = 'expo.modules.messagecapture.NotificationCaptureService';
const CAPTURE_SERVICE_PERMISSION = 'android.permission.BIND_NOTIFICATION_LISTENER_SERVICE';
const CAPTURE_RECEIVER_CLASS = 'expo.modules.messagecapture.CaptureDeleteReceiver';

const FORBIDDEN_RELEASE_ONLY_PERMISSIONS = Object.freeze([
  'android.permission.INTERNET',
  'android.permission.SYSTEM_ALERT_WINDOW',
]);

function stripXmlComments(xml) {
  return xml.replace(/<!--[\s\S]*?-->/g, '');
}

function escapeRegExp(character) {
  return character.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function getAttribute(tag, attributeName) {
  const pattern = new RegExp(`(?:^|\\s)${escapeRegExp(attributeName)}\\s*=\\s*"([^"]*)"`);
  const match = pattern.exec(tag);
  return match ? match[1] : undefined;
}

function hasAttributeValue(tag, attributeName, expectedValue) {
  return getAttribute(tag, attributeName) === expectedValue;
}

function collectDeclaredPermissions(manifestXml) {
  const declared = new Set();
  const pattern = /<uses-permission(?:-sdk-\d+)?\b([^>]*?)\/?>/g;
  let match = pattern.exec(manifestXml);
  while (match !== null) {
    const attributes = match[1];
    const nodeMode = getAttribute(attributes, 'tools:node');
    if (nodeMode !== 'remove' && nodeMode !== 'removeAll') {
      const name = getAttribute(attributes, 'android:name');
      if (name) {
        declared.add(name);
      }
    }
    match = pattern.exec(manifestXml);
  }
  return declared;
}

function checkApplicationAttributes(manifestXml, problems) {
  const applicationMatch = /<application\b[^>]*>/.exec(manifestXml);
  if (!applicationMatch) {
    problems.push('Merged manifest has no <application> element.');
    return;
  }
  const applicationTag = applicationMatch[0];
  if (!hasAttributeValue(applicationTag, 'android:allowBackup', 'false')) {
    problems.push('application must set android:allowBackup="false".');
  }
  if (!hasAttributeValue(applicationTag, 'android:fullBackupContent', 'false')) {
    problems.push('application must set android:fullBackupContent="false".');
  }
  if (
    !hasAttributeValue(
      applicationTag,
      'android:dataExtractionRules',
      DATA_EXTRACTION_RULES_REFERENCE,
    )
  ) {
    problems.push(
      `application must set android:dataExtractionRules="${DATA_EXTRACTION_RULES_REFERENCE}".`,
    );
  }
}

function checkPermissions(manifestXml, problems) {
  const declared = collectDeclaredPermissions(manifestXml);
  for (const permission of FORBIDDEN_EXACT_ALARM_PERMISSIONS) {
    if (declared.has(permission)) {
      problems.push(`Forbidden exact-alarm permission is present: ${permission}`);
    }
  }
  for (const permission of FORBIDDEN_BLOCKED_PERMISSIONS) {
    if (declared.has(permission)) {
      problems.push(`Blocked permission is present: ${permission}`);
    }
  }
  for (const permission of FORBIDDEN_RELEASE_ONLY_PERMISSIONS) {
    if (declared.has(permission)) {
      problems.push(`Release manifest must not declare unnecessary permission: ${permission}`);
    }
  }
  for (const permission of declared) {
    if (permission.endsWith('.AD_ID') || permission === 'android.permission.AD_ID') {
      problems.push(`Forbidden ads permission is present: ${permission}`);
    }
  }
  for (const permission of REQUIRED_PERMISSIONS) {
    if (!declared.has(permission)) {
      problems.push(`Required permission is missing: ${permission}`);
    }
  }
}

function checkPortraitMainActivity(manifestXml, problems) {
  const activityPattern = /<activity\b[^>]*>[\s\S]*?<\/activity>/g;
  const launcherActivities = [];
  let match = activityPattern.exec(manifestXml);
  while (match !== null) {
    const body = match[0];
    const openingTagMatch = /^<activity\b[^>]*>/.exec(body);
    const openingTag = openingTagMatch ? openingTagMatch[0] : '';
    const isLauncher =
      body.includes('android.intent.action.MAIN') &&
      body.includes('android.intent.category.LAUNCHER');
    if (isLauncher) {
      launcherActivities.push({ openingTag, body });
    }
    match = activityPattern.exec(manifestXml);
  }

  if (launcherActivities.length === 0) {
    problems.push(
      'Merged manifest has no MAIN/LAUNCHER activity to check for portrait orientation.',
    );
    return;
  }
  for (const activity of launcherActivities) {
    const name = getAttribute(activity.openingTag, 'android:name') ?? 'unknown';
    if (!hasAttributeValue(activity.openingTag, 'android:screenOrientation', 'portrait')) {
      problems.push(
        `Main launcher activity ${name} must set android:screenOrientation="portrait".`,
      );
    }
  }
}

function collectComponents(manifestXml, tagName) {
  const pattern = new RegExp(`<${tagName}\\b([^>]*?)(?:\\/>|>([\\s\\S]*?)<\\/${tagName}>)`, 'g');
  const components = [];
  let match = pattern.exec(manifestXml);
  while (match !== null) {
    components.push({ attributes: match[1] ?? '', body: match[2] ?? '' });
    match = pattern.exec(manifestXml);
  }
  return components;
}

function collectNamedElements(body, tagName) {
  const names = [];
  const pattern = new RegExp(`<${tagName}\\b[^>]*>`, 'g');
  let match = pattern.exec(body);
  while (match !== null) {
    const name = getAttribute(match[0], 'android:name');
    if (name) {
      names.push(name);
    }
    match = pattern.exec(body);
  }
  return names;
}

function resolvesToComponentClass(rawName, fullClassName) {
  if (typeof rawName !== 'string' || rawName.length === 0) {
    return false;
  }
  if (rawName === fullClassName) {
    return true;
  }
  const simpleName = fullClassName.slice(fullClassName.lastIndexOf('.') + 1);
  return rawName === `.${simpleName}`;
}

function checkCaptureComponents(manifestXml, problems) {
  const services = collectComponents(manifestXml, 'service');
  const listenerServices = services.filter((service) =>
    collectNamedElements(service.body, 'action').includes(CAPTURE_LISTENER_ACTION),
  );
  if (listenerServices.length === 0) {
    problems.push(
      `Required NotificationListenerService is missing: expected one <service> with action ${CAPTURE_LISTENER_ACTION} resolving to ${CAPTURE_SERVICE_CLASS}.`,
    );
  } else if (listenerServices.length > 1) {
    problems.push(
      `Expected exactly one <service> with action ${CAPTURE_LISTENER_ACTION}; found ${listenerServices.length}.`,
    );
  }
  for (const service of listenerServices) {
    const name = getAttribute(service.attributes, 'android:name');
    if (!resolvesToComponentClass(name, CAPTURE_SERVICE_CLASS)) {
      problems.push(
        `Notification listener service android:name must resolve to ${CAPTURE_SERVICE_CLASS} (found ${name ?? 'missing'}).`,
      );
    }
    if (!hasAttributeValue(service.attributes, 'android:exported', 'false')) {
      problems.push('Notification listener service must set android:exported="false".');
    }
    if (!hasAttributeValue(service.attributes, 'android:permission', CAPTURE_SERVICE_PERMISSION)) {
      problems.push(
        `Notification listener service must set android:permission="${CAPTURE_SERVICE_PERMISSION}".`,
      );
    }
  }

  const receivers = collectComponents(manifestXml, 'receiver');
  const captureReceivers = receivers.filter((receiver) =>
    resolvesToComponentClass(
      getAttribute(receiver.attributes, 'android:name'),
      CAPTURE_RECEIVER_CLASS,
    ),
  );
  if (captureReceivers.length === 0) {
    problems.push(
      `Required capture delete receiver is missing: expected a <receiver> resolving to ${CAPTURE_RECEIVER_CLASS}.`,
    );
  } else if (captureReceivers.length > 1) {
    problems.push(
      `Expected exactly one capture delete receiver resolving to ${CAPTURE_RECEIVER_CLASS}; found ${captureReceivers.length}.`,
    );
  }
  for (const receiver of captureReceivers) {
    if (!hasAttributeValue(receiver.attributes, 'android:exported', 'false')) {
      problems.push('Capture delete receiver must set android:exported="false".');
    }
  }
}

function checkLauncherQueries(manifestXml, problems) {
  const queriesPattern = /<queries\b[^>]*>([\s\S]*?)<\/queries>/g;
  const queryBodies = [];
  let queriesMatch = queriesPattern.exec(manifestXml);
  while (queriesMatch !== null) {
    queryBodies.push(queriesMatch[1]);
    queriesMatch = queriesPattern.exec(manifestXml);
  }
  if (queryBodies.length === 0) {
    problems.push('Merged manifest is missing <queries> for the launcher intent (MAIN/LAUNCHER).');
    return;
  }
  const hasLauncherIntent = queryBodies.some((body) => {
    const intentPattern = /<intent\b[^>]*>([\s\S]*?)<\/intent>/g;
    let intentMatch = intentPattern.exec(body);
    while (intentMatch !== null) {
      const intentBody = intentMatch[1];
      const actions = collectNamedElements(intentBody, 'action');
      const categories = collectNamedElements(intentBody, 'category');
      if (
        actions.includes('android.intent.action.MAIN') &&
        categories.includes('android.intent.category.LAUNCHER')
      ) {
        return true;
      }
      intentMatch = intentPattern.exec(body);
    }
    return false;
  });
  if (!hasLauncherIntent) {
    problems.push(
      'Merged manifest <queries> must contain an <intent> with action android.intent.action.MAIN and category android.intent.category.LAUNCHER.',
    );
  }
}

function checkRulesSection(rulesXml, sectionName, problems) {
  const pattern = new RegExp(`<${sectionName}\\b[^>]*>([\\s\\S]*?)<\\/${sectionName}>`);
  const match = pattern.exec(rulesXml);
  if (!match) {
    problems.push(`Data extraction rules are missing the <${sectionName}> section.`);
    return;
  }
  const sectionBody = match[1];
  const excludedDomains = new Set();
  const excludePattern = /<exclude\b[^>]*?\/?>/g;
  let excludeMatch = excludePattern.exec(sectionBody);
  while (excludeMatch !== null) {
    const tag = excludeMatch[0];
    const domain = getAttribute(tag, 'domain');
    const excludedPath = getAttribute(tag, 'path');
    if (domain && excludedPath === '.') {
      excludedDomains.add(domain);
    }
    excludeMatch = excludePattern.exec(sectionBody);
  }
  for (const domain of REQUIRED_EXCLUDED_DOMAINS) {
    if (!excludedDomains.has(domain)) {
      problems.push(
        `Data extraction rules <${sectionName}> must exclude all of domain "${domain}" (missing <exclude domain="${domain}" path="." />).`,
      );
    }
  }
}

function checkDataExtractionRules(rulesXml, problems) {
  if (!/<data-extraction-rules\b/.test(rulesXml)) {
    problems.push('Data extraction rules XML must have a <data-extraction-rules> root element.');
    return;
  }
  checkRulesSection(rulesXml, 'cloud-backup', problems);
  checkRulesSection(rulesXml, 'device-transfer', problems);
}

export function verifyAndroidManifest(manifestXml, rulesXml) {
  const problems = [];
  const cleanManifest = stripXmlComments(manifestXml);
  const cleanRules = stripXmlComments(rulesXml);
  checkApplicationAttributes(cleanManifest, problems);
  checkPermissions(cleanManifest, problems);
  checkPortraitMainActivity(cleanManifest, problems);
  checkCaptureComponents(cleanManifest, problems);
  checkLauncherQueries(cleanManifest, problems);
  checkDataExtractionRules(cleanRules, problems);
  return problems;
}

function findMergedReleaseManifest(androidRoot) {
  const intermediates = path.join(androidRoot, 'app', 'build', 'intermediates');
  if (!fs.existsSync(intermediates)) {
    return null;
  }
  const candidates = [];
  const directories = [intermediates];
  while (directories.length > 0) {
    const current = directories.pop();
    let entries;
    try {
      entries = fs.readdirSync(current, { withFileTypes: true });
    } catch {
      entries = [];
    }
    for (const entry of entries) {
      const entryPath = path.join(current, entry.name);
      if (entry.isDirectory()) {
        directories.push(entryPath);
      } else if (entry.isFile() && entry.name === 'AndroidManifest.xml') {
        const relative = path.relative(intermediates, entryPath);
        const isMergedRelease =
          /merged_manifest/i.test(relative) && /(^|[\\/])release([\\/])/i.test(relative);
        if (isMergedRelease) {
          let modifiedAt = 0;
          try {
            modifiedAt = fs.statSync(entryPath).mtimeMs;
          } catch {
            modifiedAt = 0;
          }
          candidates.push({ filePath: entryPath, modifiedAt });
        }
      }
    }
  }
  if (candidates.length === 0) {
    return null;
  }
  candidates.sort((left, right) => right.modifiedAt - left.modifiedAt);
  return candidates[0].filePath;
}

function parseArguments(args) {
  const options = { manifest: null, rules: null, androidRoot: null };
  for (let index = 0; index < args.length; index += 1) {
    const argument = args[index];
    if (argument === '--manifest' || argument === '--rules' || argument === '--android-root') {
      const value = args[index + 1];
      if (typeof value !== 'string' || value.length === 0) {
        throw new Error(`${argument} requires a path value.`);
      }
      if (argument === '--manifest') {
        options.manifest = value;
      } else if (argument === '--rules') {
        options.rules = value;
      } else {
        options.androidRoot = value;
      }
      index += 1;
    } else {
      throw new Error(`Unknown argument: ${argument}`);
    }
  }
  return options;
}

function main() {
  let options;
  try {
    options = parseArguments(process.argv.slice(2));
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    console.error(`verify-android-manifest: ${reason}`);
    console.error(
      'Usage: node scripts/verify-android-manifest.mjs [--manifest <path>] [--rules <path>] [--android-root <dir>]',
    );
    return 1;
  }

  const androidRoot = options.androidRoot
    ? path.resolve(options.androidRoot)
    : path.join(process.cwd(), 'android');

  let manifestPath;
  if (options.manifest) {
    manifestPath = path.resolve(options.manifest);
  } else {
    manifestPath = findMergedReleaseManifest(androidRoot);
    if (!manifestPath) {
      console.error(
        `verify-android-manifest: could not find a merged release AndroidManifest.xml under ${path.join(androidRoot, 'app', 'build', 'intermediates')}. Run a release Gradle build first or pass --manifest <path>.`,
      );
      return 1;
    }
  }

  const rulesPath = options.rules
    ? path.resolve(options.rules)
    : path.join(androidRoot, DATA_EXTRACTION_RULES_RELATIVE_PATH);

  let manifestXml;
  let rulesXml;
  try {
    manifestXml = fs.readFileSync(manifestPath, 'utf8');
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    console.error(`verify-android-manifest: could not read manifest ${manifestPath}: ${reason}`);
    return 1;
  }
  try {
    rulesXml = fs.readFileSync(rulesPath, 'utf8');
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    console.error(
      `verify-android-manifest: could not read data extraction rules ${rulesPath}: ${reason}`,
    );
    return 1;
  }

  const problems = verifyAndroidManifest(manifestXml, rulesXml);
  if (problems.length > 0) {
    console.error(
      `verify-android-manifest: FAILED\n  manifest: ${manifestPath}\n  rules: ${rulesPath}`,
    );
    for (const problem of problems) {
      console.error(`  - ${problem}`);
    }
    return 1;
  }

  console.log(
    `verify-android-manifest: passed\n  manifest: ${manifestPath}\n  rules: ${rulesPath}\n  - allowBackup=false, fullBackupContent=false, dataExtractionRules=${DATA_EXTRACTION_RULES_REFERENCE}\n  - cloud-backup and device-transfer exclude every supported domain\n  - no exact-alarm, ads, blocked, or release-unnecessary permissions\n  - POST_NOTIFICATIONS and RECEIVE_BOOT_COMPLETED present\n  - capture NotificationListenerService and CaptureDeleteReceiver non-exported with listener permission\n  - queries contains MAIN/LAUNCHER intent\n  - main launcher activity is portrait`,
  );
  return 0;
}

process.exitCode = main();
