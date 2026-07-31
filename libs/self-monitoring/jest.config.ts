// Jest config for @landfall/self-monitoring — the pure security core of feature
// 040. Every test here signs a REAL message with a REAL throwaway RSA key and
// runs the REAL verifier: there is deliberately no `NODE_ENV === 'test'` bypass
// anywhere in the verification path (quickstart.md §3), so the rejection battery
// (SC-004) exercises exactly the code that runs in production.
import type { Config } from 'jest';

const config: Config = {
  displayName: 'self-monitoring',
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
