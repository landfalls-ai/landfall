// Jest config for @landfall/comms — pure-TS projection specs.
// No containers: presence / activity-summary / member-trail are pure functions
// over a timeline event list, so the whole feature's core is testable in-process.
import type { Config } from 'jest';

const config: Config = {
  displayName: 'comms',
  rootDir: __dirname,
  testEnvironment: 'node',
  testMatch: ['<rootDir>/test/**/*.spec.ts'],
  transform: {
    '^.+\\.ts$': ['ts-jest', { tsconfig: '<rootDir>/tsconfig.spec.json' }],
    '^.+\\.js$': ['ts-jest', { tsconfig: { allowJs: true, module: 'commonjs', target: 'es2022', esModuleInterop: true } }],
  },
  // 20260905-104436-buzz-acp-integration: @landfall/buzz-bridge pulls in nostr-tools, whose
  // @noble/* and @scure/* dependencies are ESM-only; transform those (and only those).
  transformIgnorePatterns: ['/node_modules/(?!.*(?:@noble|@scure)[/+])'],
  testTimeout: 10_000,
  forceExit: true,
};

export default config;
