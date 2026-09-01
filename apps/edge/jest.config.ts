// Jest config for apps/edge.
//
// `globalSetup` is where T008's submodule precondition is enforced: in a fresh
// worktree `git submodule status external/landfall-cli` shows a leading `-`,
// meaning the directory exists but is EMPTY. A coexistence test that walked an
// empty directory would pass vacuously, which is the exact failure T008 exists
// to prevent — so the check runs once, before any spec, and fails the run.
import type { Config } from 'jest';

const config: Config = {
  displayName: 'edge',
  rootDir: __dirname,
  testEnvironment: 'node',
  globalSetup: '<rootDir>/test/setup/global-setup.ts',
  testMatch: ['<rootDir>/test/**/*.spec.ts'],
  // Spikes are throwaway by contract (T004) — they are run by hand and are
  // deleted or promoted afterwards, never part of the suite.
  testPathIgnorePatterns: ['/node_modules/', '<rootDir>/test/spikes/'],
  transform: {
    '^.+\\.ts$': ['ts-jest', { tsconfig: '<rootDir>/tsconfig.spec.json' }],
    '^.+\\.js$': ['ts-jest', { tsconfig: { allowJs: true, module: 'commonjs', target: 'es2022', esModuleInterop: true } }],
  },
  transformIgnorePatterns: ['/node_modules/(?!(\\.pnpm/)?@agentclientprotocol)'],
  testTimeout: 20_000,
  forceExit: true,
};

export default config;
