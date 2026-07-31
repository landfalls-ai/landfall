// Jest config for marketing UNIT specs (feature 038). No jsdom/testing-library
// installed in this environment (mirrors apps/web/jest.config.ts) — the
// analytics module is pure/self-contained enough to test without a DOM
// (`crypto`/`URL`/`URLSearchParams` are all Node globals). CSS imports are
// stubbed the same way apps/web does. Playwright e2e specs (test/e2e/*) run
// under the separate `test:e2e` target, not here.
import type { Config } from 'jest';

const config: Config = {
  displayName: 'marketing',
  rootDir: __dirname,
  testEnvironment: 'node',
  testMatch: ['<rootDir>/src/**/*.test.ts', '<rootDir>/src/**/*.test.tsx'],
  moduleNameMapper: {
    '\\.css$': '<rootDir>/test/style-stub.js',
  },
  transform: {
    '^.+\\.tsx?$': ['ts-jest', { tsconfig: '<rootDir>/tsconfig.spec.json' }],
  },
  testTimeout: 10_000,
  forceExit: true,
};

export default config;
