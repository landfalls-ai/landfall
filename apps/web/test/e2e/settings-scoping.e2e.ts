// settings-scoping.e2e.ts — organization settings for admins, personal settings
// for members (feature 20260904-091743, T019). Stubbed API at the network
// boundary, real `vite preview` bundle. Two sessions differ only in the role the
// organization list reports.
//
// Run:  pnpm exec playwright test --config apps/web/playwright.config.ts settings-scoping
import { test, expect, type Page } from '@playwright/test';

const SLUG = 'acme';
const ME = { displayName: 'Dana Ops', email: 'dana@acme.com', kind: 'member', sessionOrganization: { slug: SLUG, name: 'Acme' } };

const AUDIT = {
  items: [
    { id: 'a1', occurredAt: '2026-09-04T09:12:00.000Z', actorType: 'human', actorId: 'u-1', actorDisplayName: 'Dana Ops', action: 'sso.configured', targetType: 'organization', targetId: 't-1', outcome: 'allowed' },
    { id: 'a2', occurredAt: '2026-09-04T09:10:00.000Z', actorType: 'human', actorId: 'u-2', actorDisplayName: 'Ravi IC', action: 'audit.read', targetType: 'audit_log', outcome: 'denied' },
  ],
  nextCursor: null,
};

async function stubApi(page: Page, role: 'owner' | 'responder'): Promise<{ exports: string[] }> {
  const stub = { exports: [] as string[] };
  await page.route('**/localhost:3001/**', async (route) => {
    const url = new URL(route.request().url());
    const p = url.pathname;
    const json = (body: unknown, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
    if (p === '/me') return json(ME);
    if (p === '/me/organizations') return json([{ slug: SLUG, name: 'Acme', role }]);
    if (p === '/me/assistants') return json({ assistants: [] });
    if (p === '/me/api-keys') return json({ keys: [] });
    if (p.endsWith('/organization')) return json({ id: 't-1', slug: SLUG, name: 'Acme' });
    if (p.endsWith('/admins')) return json([{ displayName: 'Dana Ops' }, { displayName: 'Ravi IC' }]);
    if (p.endsWith('/metrics')) return json({ openIncidents: 0, resolvedIncidents: 0, totalIncidents: 0, bySeverity: {}, byStatus: {} });
    // The Overview home reads its stats and panels from one request.
    if (p.endsWith('/overview')) return json({ metrics: { openIncidents: 0, resolvedIncidents: 0, totalIncidents: 0, bySeverity: {}, byStatus: {} }, incidents: [], improvements: [], memory: [], unavailable: [] });
    if (p.endsWith('/demo')) return route.fulfill({ status: 404, body: '' });
    if (p.endsWith('/slo')) return json([]);
    if (p.endsWith('/self-monitoring/coverage')) return json({ ingestEnabled: false, reconcileEnabled: false, topicArnConfigured: false, lastSweepAt: null, sweepStale: false, lastGapDetectedAt: null, gapsLast24h: 0, allowlistedAlarms: [] });
    if (p.endsWith('/incidents')) return json({ items: [], nextCursor: null });
    if (p.endsWith('/guest-join')) return role === 'owner' ? json({ guestJoinEnabled: false }) : json({ error: 'forbidden' }, 403);
    // The Members section (the default) lists people, invitations and who has given contact details.
    if (p.endsWith('/members/contact-status')) return json({ items: [] });
    if (p.endsWith('/members')) return json({ items: [{ userId: 'u-1', displayName: 'Dana Ops', role: 'owner' }] });
    if (p.endsWith('/invitations')) return json([]);
    if (p.endsWith('/audit/export')) {
      stub.exports.push(url.search);
      return route.fulfill({ status: 200, contentType: 'text/csv', headers: { 'content-disposition': 'attachment; filename="audit-acme-2026-09-04.csv"', 'access-control-expose-headers': 'Content-Disposition, X-Landfall-Export-Capped' }, body: 'occurredAt,actorType\r\n' });
    }
    if (p.endsWith('/audit')) return role === 'owner' ? json(AUDIT) : json({ error: 'forbidden' }, 403);
    if (role !== 'owner' && (p.endsWith('/identity-provider') || p.endsWith('/domains') || p.endsWith('/sso') || p.endsWith('/sso-policy'))) return json({ error: 'forbidden' }, 403);
    if (p.endsWith('/identity-provider')) return json({ error: 'not configured' }, 404);
    if (p.endsWith('/domains')) return json([]);
    if (p.endsWith('/sso-policy')) return json({ ssoRequired: false, jitProvisioningEnabled: false, defaultRoleId: null, ownerBreakGlassAvailable: true });
    if (p.endsWith('/sso')) return json({ ssoEnabled: false });
    return json({});
  });
  return stub;
}

async function signIn(page: Page): Promise<void> {
  await page.addInitScript(() => {
    window.localStorage.setItem('landfall.accessToken', 'e2e-settings-token');
  });
}

/** specs/20261018-ui-overhaul (T031): "Your settings" left the rail's list; it is the first item of the avatar's account menu. */
async function expectYourSettingsInAccountMenu(page: Page): Promise<void> {
  const rail = page.getByRole('navigation', { name: 'Landfall' });
  await expect(rail.getByRole('link', { name: 'Your settings' })).toHaveCount(0);
  await rail.getByRole('button', { name: /^Account menu/ }).click();
  await expect(page.getByRole('menuitem', { name: 'Your settings' })).toBeVisible();
  await page.keyboard.press('Escape');
}

test.describe('Settings scoping (feature 20260904-091743)', () => {
  test.beforeEach(async ({ page }) => {
    page.on('pageerror', (e) => {
      throw e;
    });
  });

  test('a responder sees Your settings and no organization Settings entry; the settings address explains', async ({ page }) => {
    await stubApi(page, 'responder');
    await signIn(page);
    await page.goto(`/?org=1&slug=${SLUG}`);
    const rail = page.getByRole('navigation', { name: 'Landfall' });
    await expectYourSettingsInAccountMenu(page);
    await expect(rail.getByRole('link', { name: 'Settings', exact: true })).toHaveCount(0);

    await page.goto(`/?org=1&slug=${SLUG}&tab=settings&section=audit`);
    const managed = page.getByTestId('settings-managed-by-admins');
    await expect(managed).toBeVisible();
    await expect(managed).toContainText('Dana Ops');
    await expect(managed).toContainText('Ravi IC');
    await expect(page.getByTestId('audit-log-panel')).toHaveCount(0);
    await expect(page.getByRole('button', { name: /^Save$/ })).toHaveCount(0);

    await page.goto(`/?me=1&slug=${SLUG}`);
    await expect(page.getByTestId('your-settings-role')).toContainText('Responder');
    await expect(page.getByTestId('profile-panel')).toBeVisible();
    await page.getByRole('link', { name: 'Connected assistants' }).click();
    await expect(page).toHaveURL(/tab=assistants/);
    await page.getByRole('link', { name: 'API keys' }).click();
    await expect(page).toHaveURL(/tab=api-keys/);
  });

  test('an owner sees both entries, the grouped settings navigation, no personal credentials under Sign-in and SSO, and the Audit log with export', async ({ page }) => {
    const stub = await stubApi(page, 'owner');
    await signIn(page);
    await page.goto(`/?org=1&slug=${SLUG}&tab=settings`);
    const rail = page.getByRole('navigation', { name: 'Landfall' });
    await expect(rail.getByRole('link', { name: 'Settings', exact: true })).toBeVisible();
    await expectYourSettingsInAccountMenu(page);
    // specs/20261018-ui-overhaul (T060): one grouped navigation, not a row of tabs.
    const nav = page.getByRole('navigation', { name: 'Settings sections' });
    for (const label of ['Members', 'Sign-in and SSO', 'Workflows', 'Maintenance windows', 'Governance', 'Agent instructions', 'Audit log']) {
      await expect(nav.getByRole('link', { name: label, exact: true })).toBeVisible();
    }
    // No section opens Members, which lists people first.
    await expect(page.getByTestId('members-panel')).toContainText('Dana Ops');
    await nav.getByRole('link', { name: 'Sign-in and SSO', exact: true }).click();
    await expect(page.getByText('The organization owner always keeps a password sign-in, even when SSO is required.')).toBeVisible();
    await expect(page.getByText('Connected assistants', { exact: true })).toHaveCount(0);

    await page.getByRole('navigation', { name: 'Settings sections' }).getByRole('link', { name: 'Audit log', exact: true }).click();
    await expect(page).toHaveURL(/section=audit/);
    const panel = page.getByTestId('audit-log-panel');
    // Each entry is a sentence, not the raw action.
    await expect(panel.getByTestId('audit-log-table')).toContainText('Dana Ops');
    await expect(panel.getByTestId('audit-log-table')).toContainText('Saved the legacy SSO settings');
    await expect(panel.getByTestId('audit-log-table')).toContainText('Denied');
    // Each row is a disclosure: the sentence is its summary, and the raw action sits behind it, closed
    // until the row is opened.
    const raw = panel.locator('details.st-raw code', { hasText: 'sso.configured' });
    await expect(raw).toBeHidden();
    await panel.locator('summary.st-what', { hasText: 'Saved the legacy SSO settings' }).click();
    await expect(raw).toBeVisible();
    // Filters apply as they change: there is no Apply button.
    await expect(panel.getByRole('button', { name: 'Apply' })).toHaveCount(0);
    await panel.getByRole('switch', { name: 'Denied only' }).click();
    await expect(page).toHaveURL(/outcome=denied/);
    await panel.getByRole('button', { name: 'Export' }).click();
    await page.getByRole('menuitem', { name: 'Export CSV' }).click();
    await expect.poll(() => stub.exports.length).toBe(1);
    expect(stub.exports[0]).toContain('format=csv');
    expect(stub.exports[0]).toContain('outcome=denied');
    expect(stub.exports[0]).toContain('routine=hide');
    await expect(panel.getByTestId('audit-export-note')).toContainText('Exported audit-acme-2026-09-04.csv');
  });
});
