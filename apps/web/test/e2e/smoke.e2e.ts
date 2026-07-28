// smoke.e2e.ts — proves the app actually renders in a real browser.
//
// Scope is deliberately narrow: these assertions must hold with NO backend
// running, so the check stays fast and has no infrastructure prerequisites. The
// app's route switch defaults to the onboarding flow and does not fetch on
// mount, which makes a backend-free smoke honest rather than a stub.
//
// Deeper flows (onboarding -> org dashboard -> war room) need core-api and its
// Testcontainers stack; those belong in a separate, slower suite so this one can
// stay in the fast local gate.
import { test, expect } from '@playwright/test';

test.describe('web app smoke', () => {
  test('mounts and renders the onboarding entry point', async ({ page }) => {
    await page.goto('/');
    // #root having children is the real assertion: a white page with a mounted
    // but empty React tree is the exact failure a typecheck cannot catch.
    const root = page.locator('#root');
    await expect(root).toBeAttached();
    await expect(root.locator('*').first()).toBeVisible();
  });

  test('renders without console errors or failed requests', async ({ page }) => {
    const consoleErrors: string[] = [];
    const failedRequests: string[] = [];

    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text());
    });
    page.on('requestfailed', (req) => {
      // Backend calls are expected to fail here — no API is running. Only
      // first-party asset failures indicate a broken build.
      const url = req.url();
      if (url.startsWith('http') && !url.includes('/api/') && !url.includes('/o/')) {
        failedRequests.push(`${url} — ${req.failure()?.errorText ?? 'unknown'}`);
      }
    });

    await page.goto('/');
    await page.waitForLoadState('networkidle');

    expect(failedRequests, `failed asset requests:\n${failedRequests.join('\n')}`).toEqual([]);
    expect(consoleErrors, `console errors:\n${consoleErrors.join('\n')}`).toEqual([]);
  });

  test('honours a stored theme preference, and defers to the OS without one', async ({ page }) => {
    // Default is 'system', which DELIBERATELY removes data-theme so the CSS
    // media query decides. Asserting a concrete value on a fresh profile would
    // be asserting the wrong thing.
    await page.goto('/');
    await expect(page.locator('html')).not.toHaveAttribute('data-theme', /.+/);

    // With a stored preference, initTheme must stamp it on <html> before paint —
    // styles.css keys off that attribute, so a regression here is a flash of the
    // wrong theme on every load.
    await page.evaluate(() => window.localStorage.setItem('landfall.theme', 'dark'));
    await page.reload();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  });

  test('serves the SPA shell for an unknown deep link', async ({ page }) => {
    // The route switch falls through to onboarding rather than 404ing — a
    // regression here means direct links into the app break on refresh.
    const response = await page.goto('/o/does-not-exist/incidents/nope');
    expect(response?.status()).toBeLessThan(400);
    await expect(page.locator('#root')).toBeAttached();
  });
});
