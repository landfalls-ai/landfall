// Jest config for @landfall/product-analytics — pure functions over funnel
// counts (thresholds, windows, z-test, detection, fingerprinting, issue
// rendering, redaction). No containers, no network: the PostHog and GitHub
// adapters sit behind ports (ports.ts) with fixture-backed fakes in
// test/fixtures/, so the entire detection + filing path is unit-tested here
// with ZERO real HTTP calls — the same posture 018/028 take for their
// Slack/PagerDuty adapters.
import type { Config } from 'jest';

const config: Config = {
  displayName: 'product-analytics',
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
