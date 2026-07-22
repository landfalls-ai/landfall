// Jest config for @landfall/dashboard-engine unit + adversarial specs.
//
// These specs drive REAL agent-authored WebAssembly through the REAL build
// pipeline and runtime host (mirrors the reference engine's test/e2e.test.mjs):
// forbidden imports are rejected at build, tampered artifacts fail hash
// verification, forged/out-of-scope queries are denied at the credential wall,
// and resource limits are enforced. No containers required — the data proxy is
// faked; the WASM, signing, and sandbox execution are real.
import type { Config } from 'jest';

const config: Config = {
  displayName: 'dashboard-engine',
  rootDir: __dirname,
  testEnvironment: 'node',
  testMatch: ['<rootDir>/test/**/*.spec.ts'],
  transform: {
    '^.+\\.ts$': ['ts-jest', { tsconfig: '<rootDir>/tsconfig.spec.json' }],
  },
  moduleNameMapper: {
    '^@landfall/config$': '<rootDir>/../../libs/config/src/index.ts',
    '^@landfall/signals$': '<rootDir>/../../libs/signals/src/index.ts',
  },
  // WASM compilation (wabt) + per-execution worker spawns dominate; keep headroom.
  testTimeout: 30_000,
  forceExit: true,
};

export default config;
