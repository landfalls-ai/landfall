// Jest config for web UNIT specs (feature 031). No jsdom/testing-library is
// installed in this environment, so component-shape assertions use
// react-dom/server's renderToStaticMarkup (a pure string render, node env). A
// minimal window/localStorage is polyfilled in jest.setup.ts for the layout
// modules. CSS imports are stubbed. Tests deliberately avoid importing the API
// client (it uses import.meta) — the guarantees under test live in pure modules
// and presentational components.
import type { Config } from 'jest';

const config: Config = {
  displayName: 'web',
  rootDir: __dirname,
  testEnvironment: 'node',
  setupFiles: ['<rootDir>/jest.setup.ts'],
  testMatch: ['<rootDir>/src/**/*.test.ts', '<rootDir>/src/**/*.test.tsx'],
  moduleNameMapper: {
    '\\.css$': '<rootDir>/test/style-stub.js',
    // `.ico` is here because Microsoft publishes the Teams product mark ONLY
    // as an .ico (see assets/brands/README.md) and it is vendored as published.
    '\\.(svg|gif|png|jpe?g|ico)$': '<rootDir>/test/file-stub.js',
  },
  transform: {
    '^.+\\.tsx?$': ['ts-jest', { tsconfig: '<rootDir>/tsconfig.spec.json' }],
  },
  testTimeout: 10_000,
  forceExit: true,
};

export default config;
