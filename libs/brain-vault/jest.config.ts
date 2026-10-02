// Jest config for @landfall/brain-vault: a pure rendering of the second brain
// as an Obsidian-compatible vault (specs/20261002-second-brain-vault). No
// containers and no I/O: every spec renders plain data and reads the result.
import type { Config } from 'jest';

const config: Config = {
  displayName: 'brain-vault',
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
