// Jest config for @landfall/artifacts — pure-TS policy/projection/addressing
// specs. No containers: the size/type policy, content addressing, the
// artifact.shared projection, and filename sanitization are all pure functions,
// so the whole feature's core is testable in-process.
import type { Config } from 'jest';

const config: Config = {
  displayName: 'artifacts',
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
