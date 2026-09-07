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
  // Pluggable-core (T061): unit specs next to their source (`src/**/*.spec.ts`)
  // run here too, alongside the HTTP-level specs under `test/`.
  testMatch: ['<rootDir>/test/**/*.spec.ts', '<rootDir>/src/**/*.spec.ts'],
  moduleNameMapper: {
    // The engine's in-memory executor imports `@landfall/config`, which this app's
    // own node_modules links but the engine's does not; resolve it by path here
    // exactly as libs/dashboard-engine/jest.config.ts does.
    '^@landfall/config$': '<rootDir>/../../libs/config/src/index.ts',
  },
  transform: {
    '^.+\\.ts$': ['ts-jest', { tsconfig: '<rootDir>/tsconfig.spec.json' }],
    '^.+\\.js$': ['ts-jest', { tsconfig: { allowJs: true, module: 'commonjs', target: 'es2022', esModuleInterop: true } }],
  },
  // pluggable-core US4: @landfall/signals now reaches nostr-tools (ESM-only
  // @noble/@scure) through the buzz source factory; transform those two like
  // core-api's configs do.
  transformIgnorePatterns: ['/node_modules/(?!.*(?:@noble|@scure)[/+])'],
  testTimeout: 15_000,
  forceExit: true,
};

export default config;
