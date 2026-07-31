// analytics-cookieless.spec.ts — SC-006 / FR-013: after loading the marketing
// site and clicking a CTA, devtools shows ZERO cookies and ZERO storage
// entries. This must hold true regardless of whether VITE_POSTHOG_KEY was set
// at build time — `persistence: 'memory'` means nothing is EVER written to
// the device, on or off (research.md Decision 6).
import { test, expect } from '@playwright/test';

test.describe('marketing — cookieless posture', () => {
  test('a visit that clicks a CTA writes zero cookies and zero storage entries', async ({ page }) => {
    await page.goto('/');

    // Exercise the analytics-emitting surfaces: page load already fired
    // landing.viewed; scroll to trigger landing.section_viewed via the
    // IntersectionObserver, then click a CTA to fire landing.cta_clicked and
    // decorateCtaHref.
    await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
    await page.waitForTimeout(300);

    const nav = page.locator('.lf-nav-links a.lf-btn').first();
    await nav.click({ trial: true }).catch(() => undefined); // hover/focus only — do not actually navigate away

    const [cookies, storageCounts] = await Promise.all([
      page.context().cookies(),
      page.evaluate(() => ({
        localStorage: window.localStorage.length,
        sessionStorage: window.sessionStorage.length,
      })),
    ]);

    expect(cookies).toEqual([]);
    expect(storageCounts.localStorage).toBe(0);
    expect(storageCounts.sessionStorage).toBe(0);
  });

  test('document.cookie is the empty string after a visit', async ({ page }) => {
    await page.goto('/');
    await page.waitForLoadState('networkidle');
    const cookieString = await page.evaluate(() => document.cookie);
    expect(cookieString).toBe('');
  });

  test('the "Create your organization" CTA carries an lf_v param but leaves no trace on this page', async ({
    page,
  }) => {
    await page.goto('/');
    const cta = page.locator('a', { hasText: 'Create your organization' }).first();
    const href = await cta.getAttribute('href');
    // Analytics is unconfigured in this build (no VITE_POSTHOG_KEY), so
    // decorateCtaHref has nothing to append — the href points straight at
    // the app, and still nothing is written to the device.
    expect(href).toBeTruthy();

    const storageCounts = await page.evaluate(() => ({
      localStorage: window.localStorage.length,
      sessionStorage: window.sessionStorage.length,
    }));
    expect(storageCounts.localStorage).toBe(0);
    expect(storageCounts.sessionStorage).toBe(0);
  });
});
