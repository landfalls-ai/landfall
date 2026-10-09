// Jest config for @landfall/org-memory — pure-TS admission/relevance/downgrade/
// summary folds over already-classified claims and existing entries. No
// containers: everything here is a pure function over plain data, so the whole
// admission-gate/state-machine core is testable in-process (mirrors
// libs/mcp-gateway's jest.config.ts).
import type { Config } from 'jest';

const config: Config = {
  displayName: 'org-memory',
  rootDir: __dirname,
  testEnvironment: 'node',
  testMatch: ['<rootDir>/test/**/*.spec.ts'],
  transform: {
    '^.+\\.ts$': ['ts-jest', { tsconfig: '<rootDir>/tsconfig.spec.json' }],
  },
  // pluggable-core T070: the in-memory implementations import
  // `assertNotProduction` from @landfall/config; resolve it to source so
  // ts-jest compiles it inline (mirrors libs/kv/jest.config.ts).
  moduleNameMapper: {
    '^@landfall/config$': '<rootDir>/../config/src/index.ts',
  },
  testTimeout: 10_000,
  forceExit: true,
};

export default config;
