#!/usr/bin/env node
/**
 * Release metadata script (release spec §1.1).
 *
 * Commands:
 *   node scripts/release-meta.mjs prepare <version> <versionCode>
 *   node scripts/release-meta.mjs check [--tag <tag>]
 *
 * `prepare` validates both arguments and atomically updates app.json,
 * package.json, and package-lock.json (root version and packages[""].version).
 * It never commits, tags, or pushes.
 *
 * `check` always validates that the three version values agree, the version
 * format is allowed, and android.versionCode is a positive integer. When
 * GITHUB_REF_TYPE=tag with GITHUB_REF_NAME set, or --tag <tag> is passed, it
 * also validates the tag format and equality with the version, then requires
 * the current versionCode to be strictly greater than every other v* tag's
 * versionCode (reading each other tag's app.json via git show).
 *
 * All file paths and Git commands are resolved against the current working
 * directory, which npm sets to the repository root when scripts run.
 */

import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';

const ALLOWED_VERSION_DESCRIPTION =
  'MAJOR.MINOR.PATCH with optional -(alpha|beta|rc).N, no leading zeros, for example 1.2.0 or 2.0.0-rc.2';
const VERSION_PATTERN =
  /^(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)(?:-(alpha|beta|rc)\.[1-9][0-9]*)?$/;
const TAG_PATTERN =
  /^v(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)(?:-(alpha|beta|rc)\.[1-9][0-9]*)?$/;
const VERSION_CODE_PATTERN = /^[1-9][0-9]*$/;

const APP_JSON = 'app.json';
const PACKAGE_JSON = 'package.json';
const PACKAGE_LOCK_JSON = 'package-lock.json';

class ReleaseMetaError extends Error {}

function fail(message) {
  throw new ReleaseMetaError(message);
}

function describeValue(value) {
  return value === undefined ? 'missing' : JSON.stringify(value);
}

function isPlainObject(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function readTextFile(cwd, relativePath) {
  const filePath = path.join(cwd, relativePath);
  try {
    return fs.readFileSync(filePath, 'utf8');
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    fail(`Could not read ${relativePath} in ${cwd}: ${reason}`);
  }
}

function parseJson(text, label) {
  try {
    return JSON.parse(text);
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    fail(`${label} is not valid JSON: ${reason}`);
  }
}

function parseVersionCodeArgument(rawValue) {
  if (typeof rawValue !== 'string' || !VERSION_CODE_PATTERN.test(rawValue)) {
    fail(
      `Invalid versionCode ${describeValue(rawValue)}: expected a positive integer without leading zeros, for example 2.`,
    );
  }
  const versionCode = Number(rawValue);
  if (!Number.isSafeInteger(versionCode) || versionCode < 1) {
    fail(`Invalid versionCode ${describeValue(rawValue)}: expected a positive safe integer.`);
  }
  return versionCode;
}

function assertValidVersion(version, label) {
  if (typeof version !== 'string' || !VERSION_PATTERN.test(version)) {
    fail(
      `Invalid version ${describeValue(version)} in ${label}: expected ${ALLOWED_VERSION_DESCRIPTION}.`,
    );
  }
}

function assertValidVersionCode(versionCode, label) {
  if (typeof versionCode !== 'number' || !Number.isInteger(versionCode) || versionCode < 1) {
    fail(
      `Invalid versionCode ${describeValue(versionCode)} in ${label}: expected a positive integer.`,
    );
  }
}

function runGit(args, cwd) {
  const result = spawnSync('git', args, {
    cwd,
    encoding: 'utf8',
    maxBuffer: 16 * 1024 * 1024,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  if (result.error) {
    return { ok: false, stdout: '', stderr: result.error.message };
  }
  return {
    ok: result.status === 0,
    stdout: result.stdout ?? '',
    stderr: result.stderr ?? '',
  };
}

function stringifyJson(value) {
  return `${JSON.stringify(value, null, 2)}\n`;
}

function removeFileQuietly(filePath, errors) {
  try {
    fs.rmSync(filePath, { force: true });
  } catch (error) {
    errors.push(error);
  }
}

/**
 * Writes all prepared file contents to temporary siblings first, then renames
 * them over the targets. If a rename fails, any already-replaced target is
 * restored from its previous contents and temporary files are removed.
 */
function writeFilesAtomically(updates) {
  const staged = [];
  const cleanupErrors = [];
  const suffix = `.release-meta-${process.pid}-${Date.now()}.tmp`;
  try {
    for (const update of updates) {
      const tempPath = path.join(
        path.dirname(update.target),
        `.${path.basename(update.target)}${suffix}`,
      );
      fs.writeFileSync(tempPath, update.nextContents, 'utf8');
      staged.push({ ...update, tempPath });
    }
  } catch (error) {
    for (const entry of staged) {
      removeFileQuietly(entry.tempPath, cleanupErrors);
    }
    const reason = error instanceof Error ? error.message : String(error);
    fail(`Could not stage release metadata files: ${reason}`);
  }

  const replaced = [];
  try {
    for (const entry of staged) {
      fs.renameSync(entry.tempPath, entry.target);
      replaced.push(entry);
    }
  } catch (error) {
    for (const entry of replaced) {
      try {
        fs.writeFileSync(entry.target, entry.previousContents, 'utf8');
      } catch (restoreError) {
        cleanupErrors.push(restoreError);
      }
    }
    for (const entry of staged) {
      removeFileQuietly(entry.tempPath, cleanupErrors);
    }
    const reason = error instanceof Error ? error.message : String(error);
    fail(`Could not replace release metadata files: ${reason}`);
  }
}

function prepareCommand(version, rawVersionCode, cwd) {
  assertValidVersion(version, 'prepare <version>');
  const versionCode = parseVersionCodeArgument(rawVersionCode);

  const appText = readTextFile(cwd, APP_JSON);
  const packageText = readTextFile(cwd, PACKAGE_JSON);
  const lockText = readTextFile(cwd, PACKAGE_LOCK_JSON);
  const appJson = parseJson(appText, APP_JSON);
  const packageJson = parseJson(packageText, PACKAGE_JSON);
  const lockJson = parseJson(lockText, PACKAGE_LOCK_JSON);

  if (!isPlainObject(appJson) || !isPlainObject(appJson.expo)) {
    fail(`${APP_JSON} must contain an "expo" object.`);
  }
  if (!isPlainObject(appJson.expo.android)) {
    fail(`${APP_JSON} must contain an "expo.android" object.`);
  }
  if (!isPlainObject(packageJson)) {
    fail(`${PACKAGE_JSON} must contain a JSON object.`);
  }
  if (!isPlainObject(lockJson)) {
    fail(`${PACKAGE_LOCK_JSON} must contain a JSON object.`);
  }
  if (!isPlainObject(lockJson.packages) || !isPlainObject(lockJson.packages[''])) {
    fail(
      `${PACKAGE_LOCK_JSON} must contain "packages" with a root "" entry (packages[""].version).`,
    );
  }

  const oldVersion = appJson.expo.version;
  const oldVersionCode = appJson.expo.android.versionCode;

  appJson.expo.version = version;
  appJson.expo.android.versionCode = versionCode;
  packageJson.version = version;
  lockJson.version = version;
  lockJson.packages[''].version = version;

  const updates = [
    {
      target: path.join(cwd, APP_JSON),
      previousContents: appText,
      nextContents: stringifyJson(appJson),
    },
    {
      target: path.join(cwd, PACKAGE_JSON),
      previousContents: packageText,
      nextContents: stringifyJson(packageJson),
    },
    {
      target: path.join(cwd, PACKAGE_LOCK_JSON),
      previousContents: lockText,
      nextContents: stringifyJson(lockJson),
    },
  ];
  writeFilesAtomically(updates);

  console.log(
    `app.json: version ${describeValue(oldVersion)} (versionCode ${describeValue(oldVersionCode)}) -> version ${describeValue(version)} (versionCode ${versionCode})`,
  );
  console.log(
    `package.json: version ${describeValue(oldVersion)} -> version ${describeValue(version)}`,
  );
  console.log(
    `package-lock.json: version ${describeValue(oldVersion)} (packages[""].version ${describeValue(oldVersion)}) -> version ${describeValue(version)}`,
  );
  console.log('Release metadata prepared. Nothing was committed, tagged, or pushed.');
}

function loadLocalMetadata(cwd) {
  const appText = readTextFile(cwd, APP_JSON);
  const packageText = readTextFile(cwd, PACKAGE_JSON);
  const lockText = readTextFile(cwd, PACKAGE_LOCK_JSON);
  const appJson = parseJson(appText, APP_JSON);
  const packageJson = parseJson(packageText, PACKAGE_JSON);
  const lockJson = parseJson(lockText, PACKAGE_LOCK_JSON);

  const problems = [];
  const appVersion =
    isPlainObject(appJson) && isPlainObject(appJson.expo) ? appJson.expo.version : undefined;
  const versionCode =
    isPlainObject(appJson) && isPlainObject(appJson.expo) && isPlainObject(appJson.expo.android)
      ? appJson.expo.android.versionCode
      : undefined;
  const packageVersion = isPlainObject(packageJson) ? packageJson.version : undefined;
  const lockRootVersion = isPlainObject(lockJson) ? lockJson.version : undefined;
  const lockPackageEntry =
    isPlainObject(lockJson) && isPlainObject(lockJson.packages) ? lockJson.packages[''] : undefined;
  const lockPackageVersion = isPlainObject(lockPackageEntry) ? lockPackageEntry.version : undefined;

  if (typeof appVersion !== 'string') {
    problems.push(
      `${APP_JSON}: expo.version must be a string (found ${describeValue(appVersion)}).`,
    );
  } else if (!VERSION_PATTERN.test(appVersion)) {
    problems.push(
      `Invalid version ${describeValue(appVersion)} in ${APP_JSON}: expected ${ALLOWED_VERSION_DESCRIPTION}.`,
    );
  }

  if (versionCode === undefined) {
    problems.push(`${APP_JSON}: expo.android.versionCode is missing.`);
  } else {
    try {
      assertValidVersionCode(versionCode, APP_JSON);
    } catch (error) {
      problems.push(error instanceof Error ? error.message : String(error));
    }
  }

  if (typeof packageVersion !== 'string') {
    problems.push(
      `${PACKAGE_JSON}: version must be a string (found ${describeValue(packageVersion)}).`,
    );
  } else if (typeof appVersion === 'string' && packageVersion !== appVersion) {
    problems.push(
      `${PACKAGE_JSON} version ${describeValue(packageVersion)} does not match ${APP_JSON} version ${describeValue(appVersion)}.`,
    );
  }

  if (typeof lockRootVersion !== 'string') {
    problems.push(
      `${PACKAGE_LOCK_JSON}: root version must be a string (found ${describeValue(lockRootVersion)}).`,
    );
  } else if (typeof appVersion === 'string' && lockRootVersion !== appVersion) {
    problems.push(
      `${PACKAGE_LOCK_JSON} root version ${describeValue(lockRootVersion)} does not match ${APP_JSON} version ${describeValue(appVersion)}.`,
    );
  }

  if (typeof lockPackageVersion !== 'string') {
    problems.push(
      `${PACKAGE_LOCK_JSON}: packages[""].version must be a string (found ${describeValue(lockPackageVersion)}).`,
    );
  } else if (typeof appVersion === 'string' && lockPackageVersion !== appVersion) {
    problems.push(
      `${PACKAGE_LOCK_JSON} packages[""].version ${describeValue(lockPackageVersion)} does not match ${APP_JSON} version ${describeValue(appVersion)}.`,
    );
  }

  if (problems.length > 0) {
    fail(problems.join('\n'));
  }

  return {
    version: appVersion,
    versionCode,
    packageVersion,
    lockRootVersion,
    lockPackageVersion,
  };
}

function checkTagMetadata(tag, version, versionCode, cwd) {
  if (!TAG_PATTERN.test(tag)) {
    fail(
      `Invalid release tag ${describeValue(tag)}: expected "v" followed by ${ALLOWED_VERSION_DESCRIPTION}.`,
    );
  }
  if (tag.slice(1) !== version) {
    fail(
      `Release tag ${describeValue(tag)} does not match the metadata version ${describeValue(version)}.`,
    );
  }

  const listed = runGit(['tag', '--list', 'v*'], cwd);
  if (!listed.ok) {
    const detail = listed.stderr.trim() || 'unknown Git error';
    fail(
      `Could not list Git tags with "git tag --list v*" in ${cwd}: ${detail}. Run from a Git repository with full tags (fetch-depth: 0 in Actions).`,
    );
  }

  const otherTags = listed.stdout
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0 && line !== tag)
    .sort();

  const problems = [];
  for (const otherTag of otherTags) {
    if (!TAG_PATTERN.test(otherTag)) {
      problems.push(
        `Malformed existing release tag ${describeValue(otherTag)}: expected "v" followed by ${ALLOWED_VERSION_DESCRIPTION}.`,
      );
      continue;
    }
    const shown = runGit(['show', `${otherTag}:${APP_JSON}`], cwd);
    if (!shown.ok) {
      const detail = shown.stderr.trim() || 'unknown Git error';
      problems.push(
        `Could not read ${APP_JSON} from existing tag ${describeValue(otherTag)}: ${detail}`,
      );
      continue;
    }
    let otherAppJson;
    try {
      otherAppJson = JSON.parse(shown.stdout);
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      problems.push(
        `${APP_JSON} in existing tag ${describeValue(otherTag)} is not valid JSON: ${reason}`,
      );
      continue;
    }
    const otherVersionCode =
      isPlainObject(otherAppJson) &&
      isPlainObject(otherAppJson.expo) &&
      isPlainObject(otherAppJson.expo.android)
        ? otherAppJson.expo.android.versionCode
        : undefined;
    if (
      typeof otherVersionCode !== 'number' ||
      !Number.isInteger(otherVersionCode) ||
      otherVersionCode < 1
    ) {
      problems.push(
        `Existing tag ${describeValue(otherTag)} has invalid or missing expo.android.versionCode in ${APP_JSON} (found ${describeValue(otherVersionCode)}).`,
      );
      continue;
    }
    if (versionCode <= otherVersionCode) {
      problems.push(
        `Current versionCode ${versionCode} must be strictly greater than versionCode ${otherVersionCode} of existing tag ${describeValue(otherTag)}.`,
      );
    }
  }

  if (problems.length > 0) {
    fail(problems.join('\n'));
  }

  return { otherTagCount: otherTags.length };
}

function resolveTag(tagOption, env) {
  if (tagOption !== null) {
    return tagOption;
  }
  if (env.GITHUB_REF_TYPE === 'tag') {
    const refName = env.GITHUB_REF_NAME;
    if (typeof refName !== 'string' || refName.length === 0) {
      fail(
        'GITHUB_REF_TYPE=tag is set but GITHUB_REF_NAME is empty; set GITHUB_REF_NAME or pass --tag <tag>.',
      );
    }
    return refName;
  }
  return null;
}

function parseCheckArguments(args) {
  let tagOption = null;
  for (let index = 0; index < args.length; index += 1) {
    const argument = args[index];
    if (argument === '--tag') {
      const value = args[index + 1];
      if (typeof value !== 'string' || value.length === 0 || value.startsWith('--')) {
        fail('--tag requires a tag value, for example --tag v1.0.0.');
      }
      tagOption = value;
      index += 1;
    } else if (argument.startsWith('--tag=')) {
      const value = argument.slice('--tag='.length);
      if (value.length === 0) {
        fail('--tag requires a non-empty tag value, for example --tag=v1.0.0.');
      }
      tagOption = value;
    } else {
      fail(`Unknown argument for check: ${describeValue(argument)}.`);
    }
  }
  return { tagOption };
}

function checkCommand(args, cwd, env) {
  const { tagOption } = parseCheckArguments(args);
  const metadata = loadLocalMetadata(cwd);
  console.log(
    `release-meta: metadata OK: version ${metadata.version} is consistent across ${APP_JSON}, ${PACKAGE_JSON}, and ${PACKAGE_LOCK_JSON}; versionCode ${metadata.versionCode} is a positive integer.`,
  );

  const tag = resolveTag(tagOption, env);
  if (tag === null) {
    return;
  }
  const tagResult = checkTagMetadata(tag, metadata.version, metadata.versionCode, cwd);
  const otherTagsSummary =
    tagResult.otherTagCount === 0
      ? 'no other v* tags exist'
      : `versionCode ${metadata.versionCode} is strictly greater than every other v* tag (${tagResult.otherTagCount} checked)`;
  console.log(
    `release-meta: tag OK: ${tag} matches version ${metadata.version}; ${otherTagsSummary}.`,
  );
}

function usage() {
  return [
    'Usage:',
    '  node scripts/release-meta.mjs prepare <version> <versionCode>',
    '  node scripts/release-meta.mjs check [--tag <tag>]',
  ].join('\n');
}

function main(argv) {
  const [command, ...rest] = argv;
  try {
    if (command === 'prepare') {
      if (rest.length !== 2) {
        fail(`prepare expects <version> <versionCode>.\n${usage()}`);
      }
      prepareCommand(rest[0], rest[1], process.cwd());
      return 0;
    }
    if (command === 'check') {
      checkCommand(rest, process.cwd(), process.env);
      return 0;
    }
    fail(usage());
  } catch (error) {
    if (error instanceof ReleaseMetaError) {
      console.error(`release-meta: ${error.message}`);
    } else {
      const reason = error instanceof Error ? error.message : String(error);
      console.error(`release-meta: unexpected error: ${reason}`);
    }
    return 1;
  }
  return 1;
}

process.exitCode = main(process.argv.slice(2));
