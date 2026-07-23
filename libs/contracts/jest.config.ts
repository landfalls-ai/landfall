// Jest config for @landfall/contracts — pure Zod schema validation specs.
import type { Config } from 'jest';
const config: Config = {
  displayName: 'contracts',
  rootDir: __dirname,
  testEnvironment: 'node',
  testMatch: ['<rootDir>/test/**/*.spec.ts'],
  transform: { '^.+\\.ts$': ['ts-jest', { tsconfig: '<rootDir>/tsconfig.spec.json' }] },
  testTimeout: 10_000,
  forceExit: true,
};
export default config;
