#!/usr/bin/env node
/**
 * Phase 12 performance sanity runner (implementation plan §14).
 *
 * Applies the exact committed migrations, seeds 20,000 entries plus budget
 * versions, and prints real query timings through the production SQLite
 * repositories/services. This is a reproducible local sanity check, not a CI
 * timing gate. It runs the helper through the existing data Jest project so it
 * needs no new dependencies.
 */
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import path from 'node:path';
import process from 'node:process';

const require = createRequire(import.meta.url);
const jestPackage = require.resolve('jest/package.json');
const jestBin = path.join(path.dirname(jestPackage), 'bin', 'jest.js');

const result = spawnSync(
  process.execPath,
  [
    jestBin,
    '--selectProjects',
    'data',
    '--testMatch',
    '**/scripts/perf-sanity.data.test.js',
    '--runInBand',
    '--silent=false',
  ],
  {
    cwd: process.cwd(),
    stdio: 'inherit',
  },
);
process.exitCode = result.status ?? 1;
