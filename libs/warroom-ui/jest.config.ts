// Jest config for @landfall/warroom-ui.
//
// A copy of `apps/web/jest.config.ts`'s shape, and deliberately so: these specs
// MOVED here with the components they cover, and changing how they run at the
// same time as where they live would make a red test ambiguous between "the
// extraction broke it" and "the runner config differs". Same node environment,
// same `react-dom/server` string-render approach (no jsdom is installed in this
// repo), same CSS/asset stubs, same minimal window polyfill.
import type { Config } from 'jest';

const config: Config = {
  displayName: 'warroom-ui',
  rootDir: __dirname,
  testEnvironment: 'node',
  setupFiles: ['<rootDir>/jest.setup.ts'],
  testMatch: ['<rootDir>/src/**/*.test.ts', '<rootDir>/src/**/*.test.tsx'],
  moduleNameMapper: {
    '\\.css$': '<rootDir>/test/style-stub.js',
    '\\.(svg|gif|png|jpe?g|ico)$': '<rootDir>/test/file-stub.js',
  },
  transform: {
    '^.+\\.tsx?$': ['ts-jest', { tsconfig: '<rootDir>/tsconfig.spec.json' }],
  },
  testTimeout: 10_000,
  forceExit: true,
};

export default config;
