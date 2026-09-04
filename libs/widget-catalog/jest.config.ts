// Jest config for @landfall/widget-catalog — pure-TS: validators, window parsing,
// gazetteer lookups, palette validation and the cross-surface drift test.
import type { Config } from 'jest';

const config: Config = {
  displayName: 'widget-catalog',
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
