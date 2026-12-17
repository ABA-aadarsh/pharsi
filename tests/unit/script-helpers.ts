import { spawnSync, type SpawnSyncReturns } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const REPO_ROOT = path.resolve(__dirname, '..', '..');

export interface CommandResult {
  readonly status: number | null;
  readonly stdout: string;
  readonly stderr: string;
}

function buildEnv(overrides?: Record<string, string | undefined>): NodeJS.ProcessEnv {
  const entries = new Map<string, string>();
  for (const [key, value] of Object.entries(process.env)) {
    if (typeof value === 'string') {
      entries.set(key, value);
    }
  }
  if (overrides) {
    for (const [key, value] of Object.entries(overrides)) {
      if (typeof value === 'string') {
        entries.set(key, value);
      } else {
        entries.delete(key);
      }
    }
  }
  const result: NodeJS.ProcessEnv = { NODE_ENV: 'test' };
  for (const [key, value] of entries) {
    if (key !== 'NODE_ENV') {
      result[key] = value;
    }
  }
  return result;
}

function toResult(result: SpawnSyncReturns<string>): CommandResult {
  if (result.error) {
    throw result.error;
  }
  return {
    status: result.status,
    stdout: result.stdout,
    stderr: result.stderr,
  };
}

export function runNodeScript(
  scriptRelativePath: string,
  args: readonly string[],
  options: { cwd: string; env?: Record<string, string | undefined> },
): CommandResult {
  const scriptPath = path.join(REPO_ROOT, scriptRelativePath);
  const result = spawnSync(process.execPath, [scriptPath, ...args], {
    cwd: options.cwd,
    env: buildEnv(options.env),
    encoding: 'utf8',
  });
  return toResult(result);
}

export function runNodeEval(code: string, input: string, cwd: string): CommandResult {
  const result = spawnSync(process.execPath, ['-e', code], {
    cwd,
    env: buildEnv(),
    encoding: 'utf8',
    input,
  });
  return toResult(result);
}

export function runGit(args: readonly string[], cwd: string): CommandResult {
  const result = spawnSync('git', [...args], {
    cwd,
    env: buildEnv({ GIT_TERMINAL_PROMPT: '0' }),
    encoding: 'utf8',
  });
  return toResult(result);
}

export function runGitOrThrow(args: readonly string[], cwd: string): CommandResult {
  const result = runGit(args, cwd);
  if (result.status !== 0) {
    throw new Error(
      `git ${args.join(' ')} failed (${String(result.status)}): ${result.stderr.trim()}`,
    );
  }
  return result;
}

export function createTempDirectory(prefix: string): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

export function removeTempDirectory(directory: string): void {
  fs.rmSync(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
}

export function writeTextFile(filePath: string, contents: string): void {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, contents, 'utf8');
}

export function readTextFile(filePath: string): string {
  return fs.readFileSync(filePath, 'utf8');
}

export function writeJsonFile(filePath: string, value: unknown): void {
  writeTextFile(filePath, `${JSON.stringify(value, null, 2)}\n`);
}

export function parseJsonUnknown(text: string): unknown {
  return JSON.parse(text) as unknown;
}

export function readJsonUnknown(filePath: string): unknown {
  return parseJsonUnknown(readTextFile(filePath));
}

export function initTestGitRepository(directory: string): void {
  runGitOrThrow(['init', '-q', '-b', 'main'], directory);
  runGitOrThrow(['config', 'user.name', 'Pharsi Test'], directory);
  runGitOrThrow(['config', 'user.email', 'pharsi-test@example.com'], directory);
  runGitOrThrow(['config', 'commit.gpgsign', 'false'], directory);
  runGitOrThrow(['config', 'tag.gpgSign', 'false'], directory);
  runGitOrThrow(['config', 'core.autocrlf', 'false'], directory);
}

export function commitAllInTestRepo(directory: string, message: string): void {
  runGitOrThrow(['add', '-A'], directory);
  runGitOrThrow(['commit', '-q', '--allow-empty', '-m', message], directory);
}
