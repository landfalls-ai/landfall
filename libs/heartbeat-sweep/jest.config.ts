// Jest config for @landfall/heartbeat-sweep — specs/067-heartbeat-sweep (epic #199, story #226).
// Pure logic only (no I/O, no NestJS) — mirrors libs/self-monitoring's jest setup.
import type { Config } from 'jest';

const config: Config = {
  displayName: 'heartbeat-sweep',
  rootDir: __dirname,
  testEnvironment: 'node',
  testMatch: ['<rootDir>/test/**/*.spec.ts'],
  transform: {
    '^.+\\.ts$': ['ts-jest', { tsconfig: '<rootDir>/tsconfig.spec.json' }],
  },
  moduleNameMapper: {
    '^@landfall/heartbeat-sweep$': '<rootDir>/src/index.ts',
  },
  testTimeout: 10_000,
  forceExit: true,
};

export default config;
