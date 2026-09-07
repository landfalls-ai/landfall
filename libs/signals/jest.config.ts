// Jest config for @landfall/signals — first-ever unit tests for this
// library, added by the GitHub source-control integration (feature
// 20260818). Existing plugins (cloudwatch/datadog/coralogix) were only ever
// exercised indirectly via apps/core-api; the `github` plugin gets direct,
// injected-fetch unit tests here, mirroring libs/integrations/jest.config.ts.
import type { Config } from 'jest';

const config: Config = {
  displayName: 'signals',
  rootDir: __dirname,
  testEnvironment: 'node',
  // 20260906-204144-data-source-sdk: per-plugin conformance specs live beside their plugin.
  testMatch: ['<rootDir>/test/**/*.spec.ts', '<rootDir>/src/**/*.spec.ts'],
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
