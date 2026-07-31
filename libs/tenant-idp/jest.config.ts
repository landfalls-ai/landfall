// Jest config for @landfall/tenant-idp — the pure security core of feature 043.
// Everything here is I/O-free policy (address classification, key-set rules,
// discovery parsing, domain normalisation) plus safe-fetch's own specs, which
// stand up a LOCAL hostile server rather than reaching the network. The
// adversarial batteries must run offline, in milliseconds.
import type { Config } from 'jest';

const config: Config = {
  displayName: 'tenant-idp',
  rootDir: __dirname,
  testEnvironment: 'node',
  testMatch: ['<rootDir>/test/**/*.spec.ts'],
  transform: {
    '^.+\\.ts$': ['ts-jest', { tsconfig: '<rootDir>/tsconfig.spec.json' }],
  },
  testTimeout: 20_000,
  forceExit: true,
};

export default config;
