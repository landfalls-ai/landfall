// playwright.config.ts — mirrors apps/web/playwright.config.ts. `apps/marketing`
// has no e2e setup today; this exists for SC-006/FR-013's cookieless assertion
// (feature 038) — after a visit, devtools shows zero cookies and zero storage.
import { defineConfig, devices } from '@playwright/test';

const PORT = Number(process.env.E2E_PORT ?? 4174);
const BASE_URL = process.env.E2E_BASE_URL ?? `http://127.0.0.1:${PORT}`;

export default defineConfig({
  testDir: './test/e2e',
  // `.spec.ts`, not web's `.e2e.ts`: apps/marketing's Jest config matches only
  // `src/**/*.test.ts`, so there is no collision risk here either way — kept
  // as `.spec.ts` to match tasks.md's named file
  // (test/e2e/analytics-cookieless.spec.ts) exactly.
  testMatch: '**/*.spec.ts',
  timeout: 30_000,
  expect: { timeout: 5_000 },

  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  workers: process.env.CI ? 1 : undefined,

  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : [['list']],

  use: {
    baseURL: BASE_URL,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    video: 'off',
  },

  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],

  // `vite preview` serves the production build — the same "no VITE_POSTHOG_KEY
  // configured" default posture as any build that forgot to set it, which is
  // exactly what this suite needs to be true regardless (analytics off or on,
  // NOTHING may be written to the device — FR-013).
  webServer: {
    command: `pnpm exec vite preview --port ${PORT} --strictPort --host 127.0.0.1`,
    cwd: __dirname,
    url: BASE_URL,
    timeout: 120_000,
    reuseExistingServer: !process.env.CI,
  },
});
