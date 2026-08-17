// Jest config for @landfall/cxi — the CXI-1 driver interface, its in-memory
// reference implementation, and the driver-agnostic conformance suite. No
// containers here: InMemoryContextDriver is pure in-process state, so the
// whole library is testable without infra (mirrors @landfall/context-frame).
// PostgresContextDriver's OWN conformance run lives in apps/core-api's
// Testcontainers suite, reusing this library's runContextDriverConformance().
import type { Config } from 'jest';

const config: Config = {
  displayName: 'cxi',
  rootDir: __dirname,
  testEnvironment: 'node',
  testMatch: ['<rootDir>/test/**/*.spec.ts'],
  transform: {
    '^.+\\.ts$': ['ts-jest', { tsconfig: '<rootDir>/tsconfig.spec.json' }],
  },
  testTimeout: 15_000,
  forceExit: true,
};

export default config;
