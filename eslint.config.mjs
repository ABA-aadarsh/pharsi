// ESLint 9 flat config for Pharsi (architecture spec §2.3/§3/§8, testing spec §1.2).
// Expo's base config + type-aware typescript-eslint strict rules + zone rules
// + offline/privacy import bans + Prettier conflict removal.

import { defineConfig } from 'eslint/config';
import expoConfig from 'eslint-config-expo/flat.js';
import eslintConfigPrettier from 'eslint-config-prettier/flat';
import { configs as tseslintConfigs } from 'typescript-eslint';

const TS_FILES = ['**/*.ts', '**/*.tsx'];
const APP_AND_SRC_FILES = ['app/**/*.{ts,tsx}', 'src/**/*.{ts,tsx}'];

const NODE_GLOBALS = {
  Buffer: 'readonly',
  __dirname: 'readonly',
  __filename: 'readonly',
  clearImmediate: 'readonly',
  clearTimeout: 'readonly',
  console: 'readonly',
  exports: 'writable',
  global: 'readonly',
  module: 'readonly',
  process: 'readonly',
  require: 'readonly',
  setImmediate: 'readonly',
  setTimeout: 'readonly',
  URL: 'readonly',
  URLSearchParams: 'readonly',
};

// Packages that must never be imported anywhere in app code: over-the-air
// updates, HTTP clients, analytics, ads, crash reporters, and remote config.
const BANNED_IMPORT_PATHS = [
  {
    name: 'expo-updates',
    message: 'Pharsi forbids over-the-air updates; expo-updates is not installed.',
  },
  { name: 'axios', message: 'Pharsi is offline: HTTP clients are forbidden.' },
  { name: 'node-fetch', message: 'Pharsi is offline: HTTP clients are forbidden.' },
  { name: 'cross-fetch', message: 'Pharsi is offline: HTTP clients are forbidden.' },
  { name: 'got', message: 'Pharsi is offline: HTTP clients are forbidden.' },
  { name: 'ky', message: 'Pharsi is offline: HTTP clients are forbidden.' },
  { name: 'superagent', message: 'Pharsi is offline: HTTP clients are forbidden.' },
  { name: 'request', message: 'Pharsi is offline: HTTP clients are forbidden.' },
  { name: 'undici', message: 'Pharsi is offline: HTTP clients are forbidden.' },
  {
    name: 'sentry-expo',
    message: 'Pharsi is offline: crash reporting and telemetry are forbidden.',
  },
  {
    name: '@sentry/react-native',
    message: 'Pharsi is offline: crash reporting and telemetry are forbidden.',
  },
  {
    name: '@sentry/react',
    message: 'Pharsi is offline: crash reporting and telemetry are forbidden.',
  },
  {
    name: '@bugsnag/react-native',
    message: 'Pharsi is offline: crash reporting and telemetry are forbidden.',
  },
  { name: 'appcenter', message: 'Pharsi is offline: analytics and crash reporting are forbidden.' },
  { name: 'appcenter-analytics', message: 'Pharsi is offline: analytics are forbidden.' },
  { name: 'appcenter-crashes', message: 'Pharsi is offline: crash reporting is forbidden.' },
  { name: 'amplitude', message: 'Pharsi is offline: analytics are forbidden.' },
  { name: 'mixpanel-react-native', message: 'Pharsi is offline: analytics are forbidden.' },
  { name: 'react-native-mixpanel', message: 'Pharsi is offline: analytics are forbidden.' },
  {
    name: 'react-native-google-analytics-bridge',
    message: 'Pharsi is offline: analytics are forbidden.',
  },
  { name: 'react-native-code-push', message: 'Pharsi forbids over-the-air updates.' },
  { name: 'expo-firebase-analytics', message: 'Pharsi is offline: analytics are forbidden.' },
];

const BANNED_IMPORT_PATTERNS = [
  {
    group: ['expo-updates/*'],
    message: 'Pharsi forbids over-the-air updates; expo-updates is not installed.',
  },
  {
    group: ['@sentry/*', '@bugsnag/*', '@react-native-firebase/*', '@amplitude/*', '@segment/*'],
    message: 'Pharsi is offline: analytics, ads, and crash reporting packages are forbidden.',
  },
  {
    group: ['firebase', 'firebase/*', 'react-native-firebase', 'react-native-firebase/*'],
    message: 'Pharsi is offline: Firebase and analytics packages are forbidden.',
  },
];

function noRestrictedImports(extraPatterns = []) {
  return [
    'error',
    {
      paths: BANNED_IMPORT_PATHS,
      patterns: [...BANNED_IMPORT_PATTERNS, ...extraPatterns],
    },
  ];
}

const EXPO_AND_REACT_PACKAGES = {
  group: [
    'react',
    'react-native',
    'react-native-*',
    'react-native-*/**',
    'expo',
    'expo-*',
    'expo/*',
    'expo-*/**',
    '@expo/*',
    '@expo/**',
    '@react-native*',
    '@react-native-*',
    '@react-navigation/*',
  ],
  message: 'This layer must stay pure and must not import Expo or React Native modules.',
};

const EXPO_ONLY_PACKAGES = {
  group: ['expo', 'expo-*', 'expo/*', 'expo-*/**', '@expo/*', '@expo/**'],
  message:
    'src/ui may only use React Native primitives; Expo modules belong in platform or features.',
};

// Directory zones from architecture spec §3. Each zone restricts what files in
// `target` may import from `from`; `except` paths are relative to `from`.
const DEPENDENCY_ZONES = [
  {
    target: './src/domain',
    from: './src',
    except: ['./domain'],
    message: 'src/domain is pure TypeScript and may only import from src/domain.',
  },
  {
    target: './src/domain',
    from: './app',
    message: 'src/domain may only import from src/domain.',
  },
  {
    target: './src/domain',
    from: './tests',
    message: 'src/domain may only import from src/domain.',
  },
  {
    target: './src/copy',
    from: './src',
    except: ['./copy', './domain'],
    message: 'src/copy may only import from src/copy and src/domain.',
  },
  {
    target: './src/copy',
    from: './app',
    message: 'src/copy may only import from src/copy and src/domain.',
  },
  {
    target: './src/copy',
    from: './tests',
    message: 'src/copy may only import from src/copy and src/domain.',
  },
  {
    target: './src/core',
    from: './src',
    except: ['./core', './domain', './copy'],
    message: 'src/core may only import from src/core, src/domain, src/copy, and pure npm packages.',
  },
  {
    target: './src/core',
    from: './app',
    message: 'src/core may only import from src/core, src/domain, src/copy, and pure npm packages.',
  },
  {
    target: './src/core',
    from: './tests',
    message: 'src/core may only import from src/core, src/domain, src/copy, and pure npm packages.',
  },
  {
    target: './src/db',
    from: './src',
    except: ['./db', './domain', './core', './copy'],
    message: 'src/db may import only domain, core, copy, db, Drizzle, and pure database packages.',
  },
  {
    target: './src/db',
    from: './app',
    message: 'src/db may not import from app.',
  },
  {
    target: './src/db',
    from: './tests',
    message: 'src/db may not import from tests.',
  },
  {
    target: './src/platform',
    from: './src',
    except: ['./platform', './domain', './core', './copy'],
    message:
      'src/platform may import only platform, contracts, domain, core, copy, and Expo/React Native modules.',
  },
  {
    target: './src/platform',
    from: './app',
    message: 'src/platform may not import from app.',
  },
  {
    target: './src/platform',
    from: './tests',
    message: 'src/platform may not import from tests.',
  },
  {
    target: './src/services',
    from: './src',
    except: ['./services', './domain', './core', './copy', './db', './platform'],
    message: 'src/services may import only services, domain, core, copy, db, and platform.',
  },
  {
    target: './src/services',
    from: './app',
    message: 'src/services may not import from app.',
  },
  {
    target: './src/services',
    from: './tests',
    message: 'src/services may not import from tests.',
  },
  {
    target: './src/ui',
    from: './src',
    except: ['./ui', './design', './copy', './domain'],
    message: 'src/ui may import only ui, design, copy, domain types, and React Native.',
  },
  {
    target: './src/ui',
    from: './app',
    message: 'src/ui may not import from app.',
  },
  {
    target: './src/ui',
    from: './tests',
    message: 'src/ui may not import from tests.',
  },
  {
    target: './src/design',
    from: './src',
    except: ['./design', './copy', './domain'],
    message: 'src/design may import only design, copy, and domain types.',
  },
  {
    target: './src/design',
    from: './app',
    message: 'src/design may not import from app.',
  },
  {
    target: './src/design',
    from: './tests',
    message: 'src/design may not import from tests.',
  },
  {
    target: './src/features',
    from: './src',
    except: [
      './features',
      './services',
      './domain',
      './core',
      './ui',
      './design',
      './copy',
      './providers',
    ],
    message:
      'src/features may import only features, services, domain, core, ui, design, copy, and providers.',
  },
  {
    target: './src/features',
    from: './app',
    message: 'src/features may not import from app.',
  },
  {
    target: './src/features',
    from: './tests',
    message: 'src/features may not import from tests.',
  },
  {
    target: './src/providers',
    from: './src',
    except: ['./providers', './services', './domain', './core', './ui', './design', './copy'],
    message:
      'src/providers may import only providers, services, domain, core, ui, design, and copy.',
  },
  {
    target: './src/providers',
    from: './app',
    message: 'src/providers may not import from app.',
  },
  {
    target: './src/providers',
    from: './tests',
    message: 'src/providers may not import from tests.',
  },
];

// typescript-eslint's strictTypeChecked configs include type-aware rules
// without a `files` restriction. Scope them to TypeScript files so JS/MJS
// configs and scripts are never handed to type-aware rules.
const typedStrictConfigs = tseslintConfigs.strictTypeChecked.map((config) => ({
  ...config,
  files: config.files ?? TS_FILES,
}));

export default defineConfig([
  {
    ignores: [
      'node_modules/**',
      '.expo/**',
      'android/**',
      'ios/**',
      'coverage/**',
      'dist/**',
      'web-build/**',
      'drizzle/**',
      'specs/**',
      'assets/**',
    ],
  },
  expoConfig,
  ...typedStrictConfigs,
  {
    files: TS_FILES,
    languageOptions: {
      parserOptions: {
        projectService: true,
        tsconfigRootDir: import.meta.dirname,
      },
    },
  },
  {
    files: ['**/*.{js,mjs,cjs}'],
    languageOptions: {
      globals: NODE_GLOBALS,
    },
  },
  {
    files: TS_FILES,
    rules: {
      '@typescript-eslint/no-explicit-any': 'error',
      '@typescript-eslint/no-floating-promises': 'error',
      '@typescript-eslint/no-misused-promises': 'error',
      '@typescript-eslint/await-thenable': 'error',
      '@typescript-eslint/no-unnecessary-type-assertion': 'error',
      '@typescript-eslint/consistent-type-imports': 'error',
      '@typescript-eslint/switch-exhaustiveness-check': 'error',
      '@typescript-eslint/ban-ts-comment': 'error',
      '@typescript-eslint/no-unused-vars': [
        'error',
        {
          args: 'after-used',
          argsIgnorePattern: '^_',
          vars: 'all',
          caughtErrors: 'all',
          caughtErrorsIgnorePattern: '^_',
          ignoreRestSiblings: true,
        },
      ],
    },
  },
  {
    rules: {
      'no-void': 'error',
      'no-empty': ['error', { allowEmptyCatch: false }],
      'no-empty-function': 'error',
      eqeqeq: ['error', 'always'],
      'prefer-const': 'error',
      'no-var': 'error',
      'no-restricted-imports': noRestrictedImports(),
    },
  },
  eslintConfigPrettier,
  {
    files: APP_AND_SRC_FILES,
    rules: {
      'no-console': 'error',
      'no-restricted-globals': [
        'error',
        {
          name: 'fetch',
          message: 'Pharsi is offline: app code must not make network requests.',
        },
        {
          name: 'XMLHttpRequest',
          message: 'Pharsi is offline: app code must not make network requests.',
        },
        {
          name: 'WebSocket',
          message: 'Pharsi is offline: app code must not open network connections.',
        },
        {
          name: 'EventSource',
          message: 'Pharsi is offline: app code must not open network connections.',
        },
      ],
    },
  },
  // Zone rules only apply to TypeScript sources in app/ and src/.
  {
    files: ['app/**/*.{ts,tsx}', 'src/**/*.{ts,tsx}'],
    rules: {
      'import/no-restricted-paths': [
        'error',
        {
          basePath: import.meta.dirname,
          zones: DEPENDENCY_ZONES,
        },
      ],
    },
  },
  // Purity restrictions for domain, copy, and the pure platform contract.
  {
    files: ['src/domain/**/*.{ts,tsx}'],
    rules: {
      'no-restricted-imports': noRestrictedImports([
        {
          group: ['*', '*/**', '@*/**', '!@', '!@/domain', '!@/domain/**'],
          message:
            'src/domain may only import from src/domain; it must stay pure TypeScript without npm packages.',
        },
      ]),
    },
  },
  {
    files: ['src/copy/**/*.{ts,tsx}'],
    rules: {
      'no-restricted-imports': noRestrictedImports([
        {
          group: ['*', '*/**', '@*/**', '!@', '!@/domain', '!@/domain/**', '!@/copy', '!@/copy/**'],
          message:
            'src/copy may only import from src/domain and src/copy; it must not import npm packages.',
        },
      ]),
    },
  },
  {
    files: ['src/platform/contracts.ts'],
    rules: {
      'no-restricted-imports': noRestrictedImports([
        {
          group: [
            '@/platform/**',
            '@/services/**',
            '@/features/**',
            '@/ui/**',
            '@/providers/**',
            '@/db/**',
            '@/design/**',
          ],
          message: 'src/platform/contracts.ts must stay pure TypeScript with no app-layer imports.',
        },
        EXPO_AND_REACT_PACKAGES,
      ]),
    },
  },
  // Core, database, services, and pure contracts stay free of React Native /
  // Expo imports (Expo-backed platform adapters live in other platform files).
  {
    files: ['src/core/**/*.{ts,tsx}'],
    rules: {
      'no-restricted-imports': noRestrictedImports([EXPO_AND_REACT_PACKAGES]),
    },
  },
  {
    files: ['src/db/**/*.{ts,tsx}'],
    rules: {
      'no-restricted-imports': noRestrictedImports([EXPO_AND_REACT_PACKAGES]),
    },
  },
  {
    files: ['src/services/**/*.{ts,tsx}'],
    rules: {
      'no-restricted-imports': noRestrictedImports([EXPO_AND_REACT_PACKAGES]),
    },
  },
  {
    files: ['src/ui/**/*.{ts,tsx}'],
    rules: {
      'no-restricted-imports': noRestrictedImports([EXPO_ONLY_PACKAGES]),
    },
  },
  // Features may not reach into another feature's internals; shared logic is
  // exposed through a feature's index.ts or moved to src/ui / src/services.
  {
    files: ['src/features/**/*.{ts,tsx}'],
    rules: {
      'no-restricted-imports': noRestrictedImports([
        {
          group: ['@/features/*/**'],
          message:
            "Features must not import another feature's internals; use its index.ts or move shared code to src/ui or src/services.",
        },
      ]),
    },
  },
  // Tests, scripts, config files, and the local config plugin may use console
  // and Node globals freely.
  {
    files: [
      'tests/**/*.{ts,tsx}',
      'scripts/**/*.{js,mjs}',
      '*.{js,mjs,cjs}',
      'plugins/**/*.js',
      'jest.setup.ts',
      'jest.data.setup.ts',
    ],
    languageOptions: {
      globals: NODE_GLOBALS,
    },
    rules: {
      'no-console': 'off',
    },
  },
]);
