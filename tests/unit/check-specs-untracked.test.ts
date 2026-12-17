import fs from 'node:fs';
import path from 'node:path';
import {
  commitAllInTestRepo,
  createTempDirectory,
  initTestGitRepository,
  removeTempDirectory,
  runGitOrThrow,
  runNodeScript,
  writeTextFile,
} from './script-helpers';

const VALID_GITIGNORE = '# Local planning and specifications\n/specs/\nnode_modules/\n';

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

function createGitDirectory(): string {
  const directory = makeTempDirectory('pharsi-guard-');
  initTestGitRepository(directory);
  return directory;
}

function runGuard(cwd: string) {
  return runNodeScript('scripts/check-specs-untracked.mjs', [], { cwd });
}

describe('spec guard (scripts/check-specs-untracked.mjs)', () => {
  it('fails with a clear message when the folder is not a Git repository', () => {
    const directory = makeTempDirectory('pharsi-guard-nongit-');
    writeTextFile(path.join(directory, '.gitignore'), VALID_GITIGNORE);

    const result = runGuard(directory);

    expect(result.status).toBe(1);
    expect(result.stderr).toContain('Not a Git repository');
    expect(result.stderr).toContain('git init');
  });

  it('fails when the root .gitignore is missing', () => {
    const directory = createGitDirectory();

    const result = runGuard(directory);

    expect(result.status).toBe(1);
    expect(result.stderr).toContain('.gitignore');
  });

  it('fails when .gitignore lacks /specs/ even if .git/info/exclude hides specs/', () => {
    const directory = createGitDirectory();
    writeTextFile(path.join(directory, '.gitignore'), 'node_modules/\n');
    fs.appendFileSync(path.join(directory, '.git/info/exclude'), '\n/specs/\n', 'utf8');
    writeTextFile(path.join(directory, 'specs', 'plan.md'), 'local only\n');

    const result = runGuard(directory);

    expect(result.status).toBe(1);
    expect(result.stderr).toContain('/specs/');
    expect(result.stderr).toContain('must contain');
    // Confirm Git itself would ignore specs/ only because of info/exclude, so
    // the .gitignore text check is what caught the missing rule.
    expect(runGitOrThrow(['check-ignore', 'specs/plan.md'], directory).stdout.trim()).toBe(
      'specs/plan.md',
    );
  });

  it.each([
    ['a comment only', '# /specs/\n'],
    ['a rule without the trailing slash', '/specs\n'],
    ['a different path', 'specs-archive/\n'],
  ])('fails when .gitignore has %s instead of a /specs/ rule', (_label, gitignoreContents) => {
    const directory = createGitDirectory();
    writeTextFile(path.join(directory, '.gitignore'), gitignoreContents);

    const result = runGuard(directory);

    expect(result.status).toBe(1);
    expect(result.stderr).toContain('must contain');
  });

  it('passes on an unborn branch with a CRLF .gitignore and untracked specs/', () => {
    const directory = createGitDirectory();
    writeTextFile(path.join(directory, '.gitignore'), '# comment\r\n/specs/\r\nnode_modules/\r\n');
    writeTextFile(path.join(directory, 'specs', 'plan.md'), 'local only\n');

    const result = runGuard(directory);

    expect(result.status).toBe(0);
    expect(result.stdout).toContain('Spec guard passed');
    expect(result.stdout).toContain('unborn branch');
    expect(runGitOrThrow(['check-ignore', 'specs/plan.md'], directory).stdout.trim()).toBe(
      'specs/plan.md',
    );
  });

  it('fails when a specs/ file is staged on an unborn branch', () => {
    const directory = createGitDirectory();
    writeTextFile(path.join(directory, '.gitignore'), VALID_GITIGNORE);
    writeTextFile(path.join(directory, 'specs', 'secret.md'), 'do not commit\n');
    runGitOrThrow(['add', '-f', 'specs/secret.md'], directory);

    const result = runGuard(directory);

    expect(result.status).toBe(1);
    expect(result.stderr).toContain('The Git index tracks paths under specs/');
    expect(result.stderr).toContain('The staged diff contains paths under specs/');
    expect(result.stderr).toContain('specs/secret.md');
  });

  it('fails when HEAD tree contains specs/ paths', () => {
    const directory = createGitDirectory();
    writeTextFile(path.join(directory, '.gitignore'), VALID_GITIGNORE);
    writeTextFile(path.join(directory, 'specs', 'secret.md'), 'do not commit\n');
    runGitOrThrow(['add', '-f', 'specs/secret.md'], directory);
    commitAllInTestRepo(directory, 'bad commit with specs');

    const result = runGuard(directory);

    expect(result.status).toBe(1);
    expect(result.stderr).toContain('The Git index tracks paths under specs/');
    expect(result.stderr).toContain('The HEAD tree contains paths under specs/');
    expect(result.stderr).toContain('specs/secret.md');
    expect(result.stderr).not.toContain('staged diff contains');
  });

  it('passes after a clean commit with specs/ present only as an ignored folder', () => {
    const directory = createGitDirectory();
    writeTextFile(path.join(directory, '.gitignore'), VALID_GITIGNORE);
    commitAllInTestRepo(directory, 'clean commit');
    writeTextFile(path.join(directory, 'specs', 'notes.md'), 'still local only\n');

    const result = runGuard(directory);

    expect(result.status).toBe(0);
    expect(result.stdout).toContain('HEAD tree contains no specs/ paths');
  });

  it('checks the repository root .gitignore when run from a subdirectory', () => {
    const directory = createGitDirectory();
    writeTextFile(path.join(directory, '.gitignore'), VALID_GITIGNORE);
    writeTextFile(path.join(directory, 'src', 'index.ts'), 'export {};\n');
    const subdirectory = path.join(directory, 'src');

    expect(runGuard(subdirectory).status).toBe(0);

    // A subdirectory .gitignore cannot substitute for the root rule.
    writeTextFile(path.join(directory, '.gitignore'), 'node_modules/\n');
    writeTextFile(path.join(directory, 'src', '.gitignore'), '/specs/\n');
    const failing = runGuard(subdirectory);
    expect(failing.status).toBe(1);
    expect(failing.stderr).toContain('must contain');
  });
});
