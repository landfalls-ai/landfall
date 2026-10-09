// Jest config for @landfall/org-ui — the same shape as libs/warroom-ui's, for
// the same reason its header gives: pages MOVE here from apps/web with their
// specs, and changing how they run at the same time as where they live would
// make a red test ambiguous between "the extraction broke it" and "the runner
// differs". Node environment, react-dom/server string renders (no jsdom in this
// repo), the same CSS/asset stubs, the same minimal window polyfill.
import type { Config } from 'jest';

const config: Config = {
  displayName: 'org-ui',
  rootDir: __dirname,
  testEnvironment: 'node',
  setupFiles: ['<rootDir>/jest.setup.ts'],
  testMatch: ['<rootDir>/src/**/*.test.ts', '<rootDir>/src/**/*.test.tsx'],
  moduleNameMapper: {
    '\\.css$': '<rootDir>/test/style-stub.js',
    '\\.(svg|gif|png|jpe?g|ico|otf)$': '<rootDir>/test/file-stub.js',
  },
  transform: {
    '^.+\\.tsx?$': ['ts-jest', { tsconfig: '<rootDir>/tsconfig.spec.json' }],
  },
  testTimeout: 10_000,
  forceExit: true,
};

export default config;
