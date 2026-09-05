// Jest config for @landfall/buzz-bridge — pure-TS Buzz/Nostr protocol specs.
// No containers and no network: every relay call goes through the RelayClient
// port, which tests replace with a fake.
//
// nostr-tools 2.x depends on @noble/curves 2.x, @noble/hashes 2.x, @noble/ciphers
// and @scure/* which are ESM-only; the CJS build of nostr-tools still `require`s
// them. Jest runs CommonJS, so those packages (and only those) are transformed
// with ts-jest's allowJs, the same recipe apps/edge uses for @agentclientprotocol.
import type { Config } from 'jest';

const config: Config = {
  displayName: 'buzz-bridge',
  rootDir: __dirname,
  testEnvironment: 'node',
  testMatch: ['<rootDir>/test/**/*.spec.ts'],
  transform: {
    '^.+\\.ts$': ['ts-jest', { tsconfig: '<rootDir>/tsconfig.spec.json' }],
    '^.+\\.js$': ['ts-jest', { tsconfig: { allowJs: true, module: 'commonjs', target: 'es2022', esModuleInterop: true } }],
  },
  transformIgnorePatterns: ['/node_modules/(?!.*(?:@noble|@scure)[/+])'],
  testTimeout: 10_000,
  forceExit: true,
};

export default config;
