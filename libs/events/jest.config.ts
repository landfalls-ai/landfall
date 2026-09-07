// Jest config for @landfall/events — in-process specs over stubbed prisma/bus.
// The outbox relay's RLS discipline (#1303) is exactly the kind of contract a
// superuser-run integration environment cannot see, so it is pinned here.
import type { Config } from 'jest';

const config: Config = {
  displayName: 'events',
  rootDir: __dirname,
  testEnvironment: 'node',
  testMatch: ['<rootDir>/src/**/*.spec.ts', '<rootDir>/test/**/*.spec.ts'],
  transform: {
    '^.+\\.ts$': ['ts-jest', { tsconfig: '<rootDir>/tsconfig.spec.json' }],
  },
  moduleNameMapper: {
    '^@landfall/persistence$': '<rootDir>/../persistence/src/index.ts',
  },
  testTimeout: 10_000,
  forceExit: true,
};

export default config;
