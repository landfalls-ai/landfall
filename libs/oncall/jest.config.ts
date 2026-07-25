// Jest config for @landfall/oncall — pure-TS projection + builder specs.
// No containers, no network: roster / join-state / paging / channel-mirror are all
// pure functions over a timeline event list, so the whole feature core is testable
// in-process. NO real Slack/PagerDuty call is ever made here.
import type { Config } from 'jest';

const config: Config = {
  displayName: 'oncall',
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
