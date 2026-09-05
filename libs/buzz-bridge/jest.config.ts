// Jest config for @landfall/buzz-bridge — pure-TS Buzz/Nostr protocol specs.
// No containers and no network: every relay call goes through the RelayClient
// port, which tests replace with a fake.
import type { Config } from 'jest';

const config: Config = {
  displayName: 'buzz-bridge',
  rootDir: __dirname,
  testEnvironment: 'node',
  testMatch: ['<rootDir>/test/**/*.spec.ts'],
  transform: {
    '^.+\\.ts$': ['ts-jest', { tsconfig: '<rootDir>/tsconfig.spec.json' }],
  },
  // nostr-tools ships ESM + CJS; the CJS build is what ts-jest resolves. Nothing
  // else under node_modules needs transforming.
  testTimeout: 10_000,
  forceExit: true,
};

export default config;
