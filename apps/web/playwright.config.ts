// playwright.config.ts — the web app's headless-browser harness (NEXT-SPEC
// follow-up #4 / issue #121).
//
// Why this exists: the 019 dashboard and 020 voice UI were validated by
// TYPECHECK ONLY. Nothing asserted that any of it rendered. That also meant the
// autopilot could not verify its own UI work — every web change was
// unverifiable by the loop and had to be checked by a human.
//
// The config starts Vite itself via `webServer`, so `nx run web:test:e2e` is a
// single self-contained command with no manual setup — the same property that
// makes the Testcontainers integration suite runnable locally.
import { defineConfig, devices } from '@playwright/test';

const PORT = Number(process.env.E2E_PORT ?? 4173);
const BASE_URL = process.env.E2E_BASE_URL ?? `http://127.0.0.1:${PORT}`;

export default defineConfig({
  testDir: './test/e2e',
  // `.e2e.ts`, not Playwright's default `.spec.ts`: apps/web/jest.config.ts
  // matches `src/**/*.test.tsx`, and keeping a distinct suffix outside src/ means
  // the two runners can never claim each other's files.
  testMatch: '**/*.e2e.ts',
  // The app is a hookless route switch with no server dependency on first paint,
  // so these are fast. A generous per-test timeout still covers a cold Vite
  // transform on the first spec.
  timeout: 30_000,
  expect: { timeout: 5_000 },

  // Fail the run if a test was accidentally committed with .only — the same
  // guard CI needs and a local run should share.
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  workers: process.env.CI ? 1 : undefined,

  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : [['list']],

  use: {
    baseURL: BASE_URL,
    // Artifacts only on failure: a green run should leave nothing behind, and a
    // red one should explain itself without a re-run.
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    video: 'off',
  },

  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],

  // `vite preview` serves the production build, which is what we actually ship —
  // dev-server-only behaviour (HMR shims, unminified paths) would make the check
  // less faithful than it looks.
  webServer: {
    // `--host 127.0.0.1` is load-bearing, not cosmetic. Without it vite binds to
    // "localhost", which on the Linux CI runner resolves to ::1 (IPv6) only,
    // while Playwright polls the IPv4 `url` below — so the server came up fine
    // and the harness waited the full 120s for an address nothing was listening
    // on. macOS resolves both, which is exactly why this passed locally and
    // failed in CI.
    command: `pnpm exec vite preview --port ${PORT} --strictPort --host 127.0.0.1`,
    cwd: __dirname,
    url: BASE_URL,
    timeout: 120_000,
    reuseExistingServer: !process.env.CI,
  },
});
