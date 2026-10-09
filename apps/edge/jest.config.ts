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
  // `.spec.tsx` too (specs/20260914-090029-edge-desktop-parity, T001): page
  // components are server-rendered with `react-dom/server` under the node
  // environment, the way `libs/warroom-ui`'s own specs already run — no jsdom
  // is installed in this repo. Before this, no test could render a panel React
  // component at all (the senior review's F11).
  testMatch: ['<rootDir>/test/**/*.spec.ts', '<rootDir>/test/**/*.spec.tsx'],
  // Spikes are throwaway by contract (T004) — they are run by hand and are
  // deleted or promoted afterwards, never part of the suite.
  testPathIgnorePatterns: ['/node_modules/', '<rootDir>/test/spikes/'],
  // The lib's components import `.css` and `.svg`; map them to the same stubs
  // `libs/warroom-ui/jest.config.ts` uses rather than a second copy.
  moduleNameMapper: {
    '\\.css$': '<rootDir>/../../libs/warroom-ui/test/style-stub.js',
    '\\.(svg|gif|png|jpe?g|ico|otf)$': '<rootDir>/../../libs/warroom-ui/test/file-stub.js',
  },
  transform: {
    '^.+\\.tsx?$': ['ts-jest', { tsconfig: '<rootDir>/tsconfig.spec.json' }],
    '^.+\\.js$': ['ts-jest', { tsconfig: { allowJs: true, module: 'commonjs', target: 'es2022', esModuleInterop: true } }],
  },
  transformIgnorePatterns: ['/node_modules/(?!(\\.pnpm/)?@agentclientprotocol)'],
  testTimeout: 20_000,
  forceExit: true,
};

export default config;
