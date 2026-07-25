// Jest config for @landfall/auth — the unified token verifier spec (feature 024).
// Pure crypto over jose (HS256 + a locally-generated RS256 key), no containers.
import type { Config } from 'jest';

const config: Config = {
  displayName: 'auth',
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
