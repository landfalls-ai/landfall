// Jest config for @landfall/config — hardening pass (issue #166). Pure
// in-process specs: zod schema validation and the boot-time `validate()` free
// function have no runtime dependency to fake.
import type { Config } from 'jest';

const config: Config = {
  displayName: 'config',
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
