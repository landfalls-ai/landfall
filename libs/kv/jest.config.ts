// Jest config for @landfall/kv — the KeyValueStore / DistributedLock / PubSub
// ports (pluggable-core Phase 1, research.md R9), their in-memory
// implementations, and the port-agnostic conformance suite. No containers
// here: the in-memory implementations are pure in-process state (mirrors
// @landfall/cxi). The Redis implementations' OWN conformance run lives in
// apps/core-api's Testcontainers suite, reusing runKvConformance().
import type { Config } from 'jest';

const config: Config = {
  displayName: 'kv',
  rootDir: __dirname,
  testEnvironment: 'node',
  testMatch: ['<rootDir>/test/**/*.spec.ts'],
  transform: {
    '^.+\\.ts$': ['ts-jest', { tsconfig: '<rootDir>/tsconfig.spec.json' }],
  },
  // The in-memory implementations import `assertNotProduction` from
  // @landfall/config; resolve it to source so ts-jest compiles it inline.
  moduleNameMapper: {
    '^@landfall/config$': '<rootDir>/../config/src/index.ts',
  },
  testTimeout: 15_000,
  forceExit: true,
};

export default config;
