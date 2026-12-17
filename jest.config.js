// Jest configuration for Pharsi (testing spec §2, §2.1).
// Two projects:
// - unit: jest-expo preset, for domain/core/service/component tests (*.test.ts(x))
// - data: Node environment, for sql.js/filesystem data tests (*.data.test.ts)

const fs = require('node:fs');
const path = require('node:path');
const expoPreset = require('jest-expo/jest-preset');

// Per-area coverage floors from testing spec §2.1. Jest treats a threshold
// glob that matches no collected file as an error, so each area threshold is
// enabled as soon as its source directory exists. This keeps Phase 0 green
// before those layers exist while enforcing the full floors from the phase
// that introduces each directory onward.
const areaCoverageThresholds = [
  {
    directory: 'src/domain',
    glob: './src/domain/**',
    threshold: { statements: 95, lines: 95, functions: 95, branches: 90 },
  },
  {
    directory: 'src/core',
    glob: './src/core/**',
    threshold: { statements: 92, lines: 92, functions: 92, branches: 88 },
  },
  {
    directory: 'src/services',
    glob: './src/services/**',
    threshold: { statements: 90, lines: 90, functions: 90, branches: 85 },
  },
  {
    directory: 'src/db/repositories',
    glob: './src/db/repositories/**',
    threshold: { statements: 90, lines: 90, functions: 90, branches: 85 },
  },
];

const coverageThreshold = {
  global: {
    statements: 85,
    lines: 85,
    functions: 85,
    branches: 80,
  },
};

for (const area of areaCoverageThresholds) {
  if (fs.existsSync(path.join(__dirname, area.directory))) {
    coverageThreshold[area.glob] = area.threshold;
  }
}

/** @type {import('jest').Config} */
module.exports = {
  projects: [
    {
      displayName: 'unit',
      preset: 'jest-expo',
      testMatch: [
        '<rootDir>/src/**/*.test.ts',
        '<rootDir>/src/**/*.test.tsx',
        '<rootDir>/tests/**/*.test.ts',
        '<rootDir>/tests/**/*.test.tsx',
      ],
      testPathIgnorePatterns: ['/node_modules/', '\\.data\\.test\\.ts$', '/tests/data/'],
      moduleNameMapper: {
        '^@/(.*)$': '<rootDir>/src/$1',
        ...expoPreset.moduleNameMapper,
      },
      setupFilesAfterEnv: ['<rootDir>/jest.setup.ts'],
    },
    {
      displayName: 'data',
      testEnvironment: 'node',
      testMatch: ['<rootDir>/src/**/*.data.test.ts', '<rootDir>/tests/**/*.data.test.ts'],
      testPathIgnorePatterns: ['/node_modules/'],
      transform: expoPreset.transform,
      transformIgnorePatterns: expoPreset.transformIgnorePatterns,
      moduleNameMapper: {
        '^@/(.*)$': '<rootDir>/src/$1',
        ...expoPreset.moduleNameMapper,
      },
      setupFilesAfterEnv: ['<rootDir>/jest.data.setup.ts'],
    },
  ],
  collectCoverageFrom: [
    'src/**/*.{ts,tsx}',
    '!src/platform/**',
    '!src/design/**',
    '!src/copy/**',
    '!src/testing/**',
    '!src/**/__tests__/**',
    '!src/**/*.test.{ts,tsx}',
    '!src/**/*.d.ts',
    '!src/**/types.ts',
    '!src/**/*.types.ts',
  ],
  coverageDirectory: 'coverage',
  coverageReporters: ['text', 'lcov'],
  coverageThreshold,
};
