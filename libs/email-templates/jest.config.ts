// Jest config for @landfall/email-templates — the templates are pure
// functions of their inputs, so the whole library is testable in-process with
// no SMTP server, no containers, and no network.
import type { Config } from 'jest';

const config: Config = {
  displayName: 'email-templates',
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
