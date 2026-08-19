// Jest config for sandbox-worker — hardening pass (issue #171). This app had
// no test infrastructure before this pass ("no tests yet" placeholder); this
// establishes the minimal, standard shape (mirroring core-api's own
// jest.config.ts) so the new helmet-headers test — and anything added after
// it — actually runs under `pnpm nx test sandbox-worker`.
import type { Config } from 'jest';

const config: Config = {
  displayName: 'sandbox-worker',
  rootDir: __dirname,
  testEnvironment: 'node',
  testMatch: ['<rootDir>/test/**/*.spec.ts'],
  transform: {
    '^.+\\.ts$': ['ts-jest', { tsconfig: '<rootDir>/tsconfig.spec.json' }],
  },
  testTimeout: 15_000,
  forceExit: true,
};

export default config;
