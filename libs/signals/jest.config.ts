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
  testMatch: ['<rootDir>/test/**/*.spec.ts'],
  transform: {
    '^.+\\.ts$': ['ts-jest', { tsconfig: '<rootDir>/tsconfig.spec.json' }],
  },
  testTimeout: 10_000,
  forceExit: true,
};

export default config;
