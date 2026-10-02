// org-memory.e2e.ts — feature 054, Story 6: an admin browses, edits, and
// deletes an org-memory entry end to end. Same route-stubbing pattern as
// tour.e2e.ts (no real backend, no account) — the point is proving the real
// production bundle renders and wires clicks to the right requests, not
// re-testing server behavior the integration suite already covers.
//
// Run: pnpm exec playwright test --config apps/web/playwright.config.ts org-memory
import { test, expect, type Page } from '@playwright/test';

const SLUG = 'acme';
const ENTRY_ID = '019fb74a-aaaa-7f40-92ca-d30af26ff701';

const ME = {
  displayName: 'Jonathan Pick',
  email: 'jonathan@acme.com',
  kind: 'member',
  sessionOrganization: { slug: SLUG, name: 'Acme' },
};

// The default settings sub-tab ('general') mounts GuestJoinConfig +
// AdmissionPolicyConfig, which need these shapes to avoid crashing the whole
// page to a white screen before the Org Memory tab is ever reached — same
// fixture shapes as tour.e2e.ts's stubApi. The gate is STUBBED OFF here as a
// scenario choice (this test never reaches the feed); the shipped default is
// ON since Main-Context Governance FR-027.
const BAR = { corroborators: 1, requireHumanInChain: true, requireMemberCorroborator: false, verificationSubstitutesOneCorroborator: true };
const BARS = { observation: BAR, correlation: BAR, causal: BAR, directive: BAR };
const POLICY = { kind: 'incident', bars: BARS, freshnessMs: 1_800_000, demoteOnStale: false, autoAdmitVerifiedObservations: true };
const CLAIMS = { claims: [], admittedSeqs: [], staleSeqs: [], pendingStagedCount: 0, engagementOpen: true, gateEnabled: false, policy: POLICY };
const ADMISSION_POLICY = {
  enabled: false,
  kinds: {},
  defaults: { incident: POLICY, feature: POLICY, security: POLICY, 'network-op': POLICY, change: POLICY },
  floor: { bars: BARS, maxAgentOnlyClass: 'correlation', autoAdmitOnlyClass: 'observation' },
  productEnabled: false,
};

const ENTRY = {
  id: ENTRY_ID,
  subjectType: 'service',
  subjectKey: 'checkout-api',
  tags: ['checkout-api', '5xx'],
  title: 'checkout-api intermittent 5xx under load',
  summary: 'checkout-api returns 5xx once concurrent requests exceed ~200 rps.',
  confidence: 'established',
  status: 'active',
  revision: 1,
  sourceIncidentIds: ['019fb74a-f5a3-7f40-92ca-d30af26ff766'],
  createdAt: '2026-08-01T00:00:00.000Z',
  updatedAt: '2026-08-01T00:00:00.000Z',
};

async function stubApi(page: Page): Promise<{ patchBodies: unknown[]; deletedIds: string[] }> {
  const patchBodies: unknown[] = [];
  const deletedIds: string[] = [];

  await page.route('**/localhost:3001/**', async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    const p = url.pathname;
    const json = (body: unknown) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });

    if (p === '/me') return json(ME);
    if (p === '/me/organizations') return json([{ slug: SLUG, name: 'Acme' }]);
    if (p.endsWith('/incidents')) return json({ items: [], nextCursor: null });
    if (p.endsWith('/metrics')) return json({});
    if (p.endsWith('/demo')) return route.fulfill({ status: 404, body: '' });
    if (p.endsWith('/claims')) return json(CLAIMS);
    if (p.endsWith('/admission-policy')) return json(ADMISSION_POLICY);

    // The Grandbo page reads the member-facing entries route (paired
    // `sourceIncidents`, `canAdminister` for the edit/delete controls); the bare
    // admin list stays for the older admin API.
    if (p === `/o/${SLUG}/memory/entries` && req.method() === 'GET') {
      const { sourceIncidentIds, ...rest } = ENTRY;
      return json({ entries: [{ ...rest, sourceIncidents: sourceIncidentIds.map((incidentId) => ({ incidentId, incidentDisplayId: 'ACME-1' })) }], canAdminister: true });
    }
    if (p === `/o/${SLUG}/memory` && req.method() === 'GET') {
      return json({ entries: [ENTRY] });
    }
    if (p === `/o/${SLUG}/memory/${ENTRY_ID}` && req.method() === 'PATCH') {
      patchBodies.push(req.postDataJSON());
      return json({ ...ENTRY, ...req.postDataJSON() });
    }
    if (p === `/o/${SLUG}/memory/${ENTRY_ID}` && req.method() === 'DELETE') {
      deletedIds.push(ENTRY_ID);
      return route.fulfill({ status: 204, body: '' });
    }
    return json({});
  });

  return { patchBodies, deletedIds };
}

async function signIn(page: Page): Promise<void> {
  await page.addInitScript(() => {
    window.localStorage.setItem('landfall.accessToken', 'e2e-org-memory-token');
  });
}

// The map moves nodes with a transition when a person drills. With reduced motion
// the page turns that off, so a click never races a node that is still travelling.
test.use({ contextOptions: { reducedMotion: 'reduce' } });

test.describe('feature 054 — org memory admin panel', () => {
  test('an admin browses, edits, and deletes an entry', async ({ page }) => {
    const { patchBodies, deletedIds } = await stubApi(page);
    await signIn(page);

    // Organization memory is its own top-level destination, the company second
    // brain (`tab=grandbo`), and it opens as a mind map a person drills into.
    await page.goto(`/?org=1&slug=${SLUG}&tab=grandbo`);
    await expect(page.getByRole('heading', { name: 'Company second brain' }).first()).toBeVisible();
    await expect(page.getByRole('group', { name: 'Mind map centred on Second brain' })).toBeVisible();

    // Drill: kinds of things, then the thing, then the thought. Selecting the
    // thought opens it in the panel beside the map, with its admin controls.
    await page.getByRole('button', { name: /^Services: 1 thought/ }).click();
    await expect(page.getByRole('group', { name: 'Mind map centred on Services' })).toBeVisible();
    await page.getByRole('button', { name: /^checkout-api intermittent 5xx under load\./ }).click();
    const thought = page.getByRole('complementary', { name: 'The selected thought' });
    await expect(thought).toBeVisible();

    await expect(thought.getByText('checkout-api intermittent 5xx under load', { exact: true })).toBeVisible();
    await expect(thought.getByText('established', { exact: true })).toBeVisible();
    await expect(thought.getByText('active', { exact: true })).toBeVisible();

    // Edit
    await page.getByRole('button', { name: 'Edit' }).click();
    const titleInput = page.locator('input[value="checkout-api intermittent 5xx under load"]');
    await titleInput.fill('checkout-api 5xx — root cause: connection pool exhaustion');
    await page.getByRole('button', { name: 'Save' }).click();
    await expect
      .poll(() => patchBodies.length)
      .toBeGreaterThan(0);
    expect(patchBodies[0]).toMatchObject({ title: 'checkout-api 5xx — root cause: connection pool exhaustion' });

    // Delete (two-step confirm)
    await page.getByRole('button', { name: 'Delete' }).click();
    await page.getByRole('button', { name: 'Confirm delete' }).click();
    await expect.poll(() => deletedIds.length).toBeGreaterThan(0);
  });

  test('the list is one click away and still lists every thought', async ({ page }) => {
    await stubApi(page);
    await signIn(page);
    await page.goto(`/?org=1&slug=${SLUG}&tab=grandbo`);
    await page.getByRole('button', { name: 'List', exact: true }).click();
    await expect(page.getByText('checkout-api intermittent 5xx under load', { exact: true })).toBeVisible();
    await expect(page.getByRole('group', { name: /Mind map/ })).toHaveCount(0);
    await page.getByRole('button', { name: 'Map', exact: true }).click();
    await expect(page.getByRole('group', { name: /Mind map/ })).toBeVisible();
  });

  test('a non-admin sees a friendly message, not a raw error code', async ({ page }) => {
    await signIn(page);
    await page.route('**/localhost:3001/**', async (route) => {
      const url = new URL(route.request().url());
      const json = (body: unknown) =>
        route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
      if (url.pathname === '/me') return json(ME);
      if (url.pathname === '/me/organizations') return json([{ slug: SLUG, name: 'Acme' }]);
      if (url.pathname.endsWith('/claims')) return json(CLAIMS);
      if (url.pathname.endsWith('/admission-policy')) return json(ADMISSION_POLICY);
      if (url.pathname.endsWith('/demo')) return route.fulfill({ status: 404, body: '' });
      if (url.pathname === `/o/${SLUG}/memory` || url.pathname === `/o/${SLUG}/memory/entries`) {
        return route.fulfill({ status: 403, contentType: 'application/json', body: JSON.stringify({ error: 'forbidden' }) });
      }
      return json({});
    });

    await page.goto(`/?org=1&slug=${SLUG}&tab=grandbo`);
    await expect(page.getByRole('heading', { name: 'Company second brain' }).first()).toBeVisible();

    await expect(page.getByText('You do not have access to this.')).toBeVisible();
    await expect(page.getByText('forbidden', { exact: true })).not.toBeVisible();
  });
});
