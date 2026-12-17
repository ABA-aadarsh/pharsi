#!/usr/bin/env node
/**
 * Spec guard (testing spec §1.4, README §8).
 *
 * Fails when:
 * - the working folder is not a Git repository;
 * - the root `.gitignore` lacks a `/specs/` rule that causes Git to ignore
 *   the specs directory;
 * - the index or a staged diff contains a path under `specs/`;
 * - the HEAD tree contains a path under `specs/` (an unborn branch with no
 *   commit yet is handled as "nothing committed so far").
 *
 * Works on Windows and Linux because it only calls `git` through
 * child_process with argument arrays and inspects the working directory's
 * repository.
 */

import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';

const SPECS_DIRECTORY_RULE = '/specs/';
const SPECS_PATHSPEC = 'specs';

function runGit(args, cwd) {
  const result = spawnSync('git', args, {
    cwd,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  if (result.error) {
    return {
      status: null,
      stdout: '',
      stderr: result.error.message,
      spawnFailed: true,
    };
  }
  return {
    status: result.status,
    stdout: result.stdout ?? '',
    stderr: result.stderr ?? '',
    spawnFailed: false,
  };
}

function splitLines(output) {
  return output
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
}

function gitFailure(result) {
  const detail = result.stderr.trim() || result.stdout.trim() || 'unknown Git error';
  return result.spawnFailed ? `Could not run git: ${detail}` : detail;
}

export function checkSpecsGuard(cwd = process.cwd()) {
  const inside = runGit(['rev-parse', '--is-inside-work-tree'], cwd);
  if (inside.spawnFailed || inside.status !== 0 || inside.stdout.trim() !== 'true') {
    return {
      ok: false,
      headChecked: false,
      problems: [
        'Not a Git repository. Initialize Git (git init) in the project folder before running guard:specs.',
      ],
    };
  }

  const topLevel = runGit(['rev-parse', '--show-toplevel'], cwd);
  if (topLevel.status !== 0) {
    return {
      ok: false,
      headChecked: false,
      problems: [`Could not locate the repository root: ${gitFailure(topLevel)}`],
    };
  }
  const repoRoot = path.resolve(topLevel.stdout.trim());
  const problems = [];

  // 1. The working tree's root .gitignore must contain the /specs/ rule, and
  //    Git must actually ignore the specs directory through the ignore rules.
  const gitignorePath = path.join(repoRoot, '.gitignore');
  let gitignoreContents = null;
  try {
    gitignoreContents = fs.readFileSync(gitignorePath, 'utf8');
  } catch {
    problems.push(
      '.gitignore is missing at the repository root; it must contain a "/specs/" rule.',
    );
  }
  if (gitignoreContents !== null) {
    const hasRule = gitignoreContents
      .split(/\r?\n/)
      .map((line) => line.trim())
      .includes(SPECS_DIRECTORY_RULE);
    if (!hasRule) {
      problems.push(
        `.gitignore at the repository root must contain a "${SPECS_DIRECTORY_RULE}" line so specs/ can never be tracked.`,
      );
    }
  }
  const checkIgnore = runGit(
    ['check-ignore', '--no-index', '-q', '--', `${SPECS_PATHSPEC}/`],
    repoRoot,
  );
  if (checkIgnore.status !== 0) {
    problems.push(
      `Git does not ignore "${SPECS_PATHSPEC}/" (git check-ignore --no-index failed: ${gitFailure(checkIgnore)}). Ensure .gitignore contains "${SPECS_DIRECTORY_RULE}".`,
    );
  }

  // 2. Nothing under specs/ may be in the index.
  const lsFiles = runGit(['ls-files', '--cached', '--', SPECS_PATHSPEC], repoRoot);
  if (lsFiles.status !== 0) {
    problems.push(`git ls-files failed: ${gitFailure(lsFiles)}`);
  } else {
    const indexed = splitLines(lsFiles.stdout);
    if (indexed.length > 0) {
      problems.push(`The Git index tracks paths under specs/: ${indexed.join(', ')}`);
    }
  }

  // Staged changes must not include anything under specs/ either. This works
  // on an unborn branch too (Git compares the index with the empty tree).
  const diffCached = runGit(['diff', '--cached', '--name-only', '--', SPECS_PATHSPEC], repoRoot);
  if (diffCached.status !== 0) {
    problems.push(`git diff --cached failed: ${gitFailure(diffCached)}`);
  } else {
    const staged = splitLines(diffCached.stdout);
    if (staged.length > 0) {
      problems.push(`The staged diff contains paths under specs/: ${staged.join(', ')}`);
    }
  }

  // 3. The HEAD tree must not contain anything under specs/. A repository
  //    with no commits yet has an unborn HEAD; there is no tree to contain
  //    specs and no error should be reported for that expected state.
  let headChecked = false;
  const headCommit = runGit(['rev-parse', '--verify', '--quiet', 'HEAD^{commit}'], repoRoot);
  if (headCommit.status === 0 && headCommit.stdout.trim().length > 0) {
    headChecked = true;
    const lsTree = runGit(['ls-tree', '-r', '--name-only', 'HEAD', '--', SPECS_PATHSPEC], repoRoot);
    if (lsTree.status !== 0) {
      problems.push(`git ls-tree HEAD failed: ${gitFailure(lsTree)}`);
    } else {
      const committed = splitLines(lsTree.stdout);
      if (committed.length > 0) {
        problems.push(`The HEAD tree contains paths under specs/: ${committed.join(', ')}`);
      }
    }
  }

  return { ok: problems.length === 0, headChecked, problems };
}

function main() {
  const result = checkSpecsGuard(process.cwd());
  if (!result.ok) {
    console.error('Spec guard failed:');
    for (const problem of result.problems) {
      console.error(`  - ${problem}`);
    }
    return 1;
  }
  const headNote = result.headChecked
    ? 'HEAD tree contains no specs/ paths'
    : 'HEAD has no commits yet (unborn branch), nothing committed';
  console.log(
    `Spec guard passed: .gitignore contains "${SPECS_DIRECTORY_RULE}", git ignores specs/, the index and staged diff are clean, and ${headNote}.`,
  );
  return 0;
}

process.exitCode = main();
