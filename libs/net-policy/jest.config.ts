// Jest config for @landfall/net-policy — the pure security core extracted from
// @landfall/tenant-idp (specs/106-url-ssrf-boundary, FR-007/SC-005). Everything
// here is I/O-free address/hostname classification plus safe-fetch's own specs,
// which stand up a LOCAL hostile server rather than reaching the network. The
// adversarial batteries must run offline, in milliseconds.
import type { Config } from 'jest';

const config: Config = {
  displayName: 'net-policy',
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
