// Jest config for @landfall/mcp-gateway — pure-TS read-only tool catalog +
// tool→read-surface mapping + redaction specs. No containers: the catalog is a
// constant, and dispatch/redact are pure functions over an injected reader, so
// the whole safety core (read-only catalog, no-write-reachable, tenant-scope,
// redaction) is testable in-process.
import type { Config } from 'jest';

const config: Config = {
  displayName: 'mcp-gateway',
  rootDir: __dirname,
  testEnvironment: 'node',
  testMatch: ['<rootDir>/test/**/*.spec.ts'],
  transform: {
    '^.+\\.ts$': ['ts-jest', { tsconfig: '<rootDir>/tsconfig.spec.json' }],
  },
  testTimeout: 10_000,
  forceExit: true,
};

export default config;
