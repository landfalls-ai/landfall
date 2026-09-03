// governance.e2e.ts — the Context tab (Main-Context Governance, feature
// 20260903-101046, task T076; design revision 2026-09-03 in PR #2162).
//
// Follows tour.e2e.ts: the API is stubbed at the network boundary with the
// governance fixtures the unit tests share, so it needs no database, no
// account and no password — the real production bundle (`vite preview`),
// real routing, real components, real CSS. What it asserts, end to end:
//
//   - the Context tab opens INSIDE the war-room shell (incident header + chat)
//   - a waiting item is visible, open, with its vote buttons, without a click
//   - the header's "n waiting on you" chip navigates to the Context tab
//   - a vote POSTs and the tally updates from the refetched view
//   - a closed card opens on click; the record disclosure opens the history
//   - the legend spotlights a colour by dimming the other rows
//   - the canvas carries no governance row; its note rides the tab strip
//
// Run:  pnpm exec playwright test --config apps/web/playwright.config.ts governance
import path from 'node:path';
import { test, expect, type Page } from '@playwright/test';
import { view } from '../../../../libs/warroom-ui/src/governance/fixtures';

const SHOTS = path.join(__dirname, '__screenshots__');
const SLUG = 'acme';
const INCIDENT = '019fb74a-f5a3-7f40-92ca-d30af26ff766';

const ME = {
  displayName: 'Dana Ops',
  email: 'dana@acme.com',
  kind: 'member',
  sessionOrganization: { slug: SLUG, name: 'Acme' },
};

const ATTENTION = {
  participant: { displayName: 'Dana Ops', kind: 'member' },
  votesAwaited: [],
  flaggedOwnContext: [],
  expiringClaims: [],
  counts: { votesAwaited: 1, flaggedOwnContext: 0, expiringClaims: 0, total: 1 },
  incidentOpen: true,
};

/** The fixture view after Dana corroborates finding 7: 2 for, bar met, entered. */
function votedView(): typeof view {
  const items = view.items.map((i) =>
    i.ref.kind === 'finding' && i.ref.seq === 7
      ? {
          ...i,
          state: 'in-context' as const,
          tally: { ...i.tally, for: 2, humanFor: 2 },
          positions: [...i.positions, { by: { displayName: 'Dana Ops', kind: 'member' as const, humanActorId: 'h-dana' }, position: 'support' as const, at: '2026-09-03T11:01:00.000Z', castVia: 'web' }],
        }
      : i,
  );
  return {
    ...view,
    items,
    status: { ...view.status, inContext: view.status.inContext + 1, waiting: view.status.waiting - 1, lastChangeSeq: 61 },
    transitions: [...view.transitions, { seq: 61, at: '2026-09-03T11:01:00.000Z', kind: 'entered' as const, item: { kind: 'finding' as const, seq: 7 }, label: 'Entered: finding 7' }],
  };
}

interface Stub {
  votes: Array<{ path: string; body: unknown }>;
}

async function stubApi(page: Page): Promise<Stub> {
  const stub: Stub = { votes: [] };
  let governance: typeof view = view;
  await page.route('**/localhost:3001/**', async (route) => {
    const url = new URL(route.request().url());
    const p = url.pathname;
    const method = route.request().method();
    const json = (body: unknown) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });

    if (p === '/me') return json(ME);
    if (p === '/me/organizations') return json([{ slug: SLUG, name: 'Acme' }]);
    if (p.endsWith(`/incidents/${INCIDENT}/state`)) {
      return json({
        incidentId: INCIDENT,
        state: { number: 42, displayId: 'Acme 42', title: 'CloudFront 5xx spike on checkout', severity: 'sev2', status: 'investigating', selfMonitoring: false },
      });
    }
    if (p.endsWith('/governance')) return json(governance);
    if (method === 'POST' && /\/claims\/7\/position$/.test(p)) {
      stub.votes.push({ path: p, body: route.request().postDataJSON() });
      governance = votedView();
      return route.fulfill({ status: 204, body: '' });
    }
    if (p.endsWith('/vetting/attention')) return json(ATTENTION);
    if (p.endsWith('/events')) return json([]);
    if (p.endsWith('/incidents')) return json({ items: [], nextCursor: null });
    // `AdmissionProjection` — an envelope, not a bare array (useAdmission
    // reads `.claims`).
    if (p.endsWith('/claims')) return json({ claims: [], admittedSeqs: [], staleSeqs: [], pendingStagedCount: 0, engagementOpen: true, gateEnabled: true });
    if (p.endsWith('/widgets')) return json([]);
    if (p.endsWith('/presence')) return json([]);
    if (p.endsWith('/vetting')) return json({ items: [], quarantinedSeqs: [], incidentOpen: true });
    if (p.endsWith('/vetting/feed')) return json({ feed: [], underReview: [], quarantinedSeqs: [] });
    if (p.endsWith('/vetting/paths')) return json([]);
    if (p.endsWith('/demo')) return route.fulfill({ status: 404, body: '' });
    // No on-call schedule and no postmortem draft in this org: both hooks
    // treat a 404 as "nothing yet", whereas an empty object crashes them.
    if (p.includes('/oncall/')) return route.fulfill({ status: 404, body: '' });
    if (p.includes('/postmortem')) return route.fulfill({ status: 404, body: '' });
    if (process.env.STUB_DEBUG) console.log('[stub-miss]', method, p);
    return json({});
  });
  return stub;
}

async function signIn(page: Page): Promise<void> {
  await page.addInitScript(() => {
    window.localStorage.setItem('landfall.accessToken', 'e2e-governance-token');
  });
}

const contextUrl = `/?context=1&slug=${SLUG}&incident=${INCIDENT}`;
const warroomUrl = `/?warroom=1&slug=${SLUG}&incident=${INCIDENT}`;

test.describe('Main-Context Governance — the Context tab', () => {
  test.beforeEach(async ({ page }) => {
    page.on('pageerror', (e) => {
      throw e;
    });
  });

  test('opens inside the war-room shell with a waiting item open and votable without a click', async ({ page }) => {
    await stubApi(page);
    await signIn(page);
    await page.goto(contextUrl);
    // Same shell as the canvas: the incident header and the chat panel.
    await expect(page.getByText('Acme 42')).toBeVisible();
    await expect(page.getByRole('button', { name: /waiting on you/ })).toBeVisible();
    await expect(page.getByPlaceholder(/Address Beacon/)).toBeVisible();
    await expect(page.getByTestId('context-tab')).toBeVisible();
    // The status line, the gate, the legend with its four colours.
    await expect(page.getByTestId('governance-status')).toContainText('2 in context · 2 waiting · 1 removed');
    await expect(page.getByTestId('governance-status')).toContainText('gate on');
    const legend = page.getByTestId('context-legend');
    for (const t of ['Entered', 'Removed', 'Waiting', 'Lifecycle']) await expect(legend.getByRole('button', { name: new RegExp(t) })).toBeVisible();
    // Both waiting items are open by default with their vote buttons; every
    // other card is closed.
    const waiting = page.locator('[data-entry="waiting"] [data-expanded="true"]');
    await expect(waiting).toHaveCount(2);
    await expect(page.getByRole('button', { name: '✓ Relevant' })).toBeVisible();
    await expect(page.getByRole('button', { name: '✓ Support' })).toBeVisible();
    await expect(page.locator('[data-entry="entered"] [data-expanded="true"]')).toHaveCount(0);
    // The waiting finding's statement is readable without a click.
    await expect(page.getByText('finding 7: origin latency rose at 10:07')).toBeVisible();
    await page.screenshot({ path: `${SHOTS}/11-context-tab.png` });
  });

  test('a vote posts the position and the tally updates from the refetched view', async ({ page }) => {
    const stub = await stubApi(page);
    await signIn(page);
    await page.goto(contextUrl);
    const card = page.locator('[data-item="finding:7"]');
    await expect(card.getByTestId('tally')).toHaveText('1 for · 0 against');
    await card.getByRole('button', { name: '✓ Relevant' }).click();
    await expect.poll(() => stub.votes.length).toBe(1);
    expect(stub.votes[0].body).toMatchObject({ position: 'corroborate' });
    // The refetched view: the finding entered, so its waiting card is gone and
    // a new green "entered" point tops the feed with the updated tally.
    await expect(page.locator('[data-entry="waiting"] [data-item="finding:7"]')).toHaveCount(0);
    const entered = page.locator('[data-entry="entered"] [data-item="finding:7"]').first();
    await expect(entered).toBeVisible();
    await entered.getByRole('button', { name: /Entered the main context/ }).click();
    await expect(entered.getByTestId('tally')).toHaveText('2 for · 0 against');
    await expect(page.getByTestId('governance-status')).toContainText('3 in context · 1 waiting');
  });

  test('a closed card opens on click and the record disclosure opens the history', async ({ page }) => {
    await stubApi(page);
    await signIn(page);
    await page.goto(contextUrl);
    const card = page.locator('[data-item="finding:25"]').first();
    await expect(card).toHaveAttribute('data-expanded', 'false');
    await expect(card.getByTestId('row-detail')).toHaveCount(0);
    await card.getByRole('button', { name: /Entered the main context/ }).click();
    await expect(card).toHaveAttribute('data-expanded', 'true');
    await expect(card.getByText('dns resolution failed for origin-b')).toBeVisible();
    await expect(card.getByRole('button', { name: '⚑ Flag' })).toBeVisible();
    await expect(card.getByTestId('item-history')).toHaveCount(0);
    await card.getByRole('button', { name: /Positions, evidence and history/ }).click();
    await expect(card.getByTestId('item-history')).toBeVisible();
    await expect(card.getByTestId('item-history')).toContainText('entered the main context');
    // Vote out stays disabled until a reason is typed (FR-019).
    const voteOut = card.getByRole('button', { name: '✕ Vote out' });
    await expect(voteOut).toBeDisabled();
    await card.getByPlaceholder('reason (required to vote out)').fill('stale');
    await expect(voteOut).toBeEnabled();
  });

  test('the legend spotlights a colour by dimming the other rows, and clears on a second click', async ({ page }) => {
    await stubApi(page);
    await signIn(page);
    await page.goto(contextUrl);
    const rows = page.locator('[data-testid="context-timeline"] > li');
    await expect(rows.first()).toBeVisible();
    const total = await rows.count();
    expect(total).toBeGreaterThan(4);
    await expect(page.locator('li[data-dim="true"]')).toHaveCount(0);
    const removed = page.getByTestId('context-legend').getByRole('button', { name: /Removed/ });
    await removed.click();
    await expect(removed).toHaveAttribute('aria-pressed', 'true');
    const removedRows = await page.locator('li[data-tone="removed"]').count();
    await expect(page.locator('li[data-dim="true"]')).toHaveCount(total - removedRows);
    await expect(rows).toHaveCount(total); // dimmed, never removed
    await removed.click();
    await expect(page.locator('li[data-dim="true"]')).toHaveCount(0);
  });

  test('the canvas carries no governance row; the header chip leads to the Context tab', async ({ page }) => {
    await stubApi(page);
    await signIn(page);
    await page.goto(warroomUrl);
    await expect(page.getByText('Acme 42')).toBeVisible();
    // Two header rows: the incident header and the tab strip (with the canvas
    // note at its right end). No main-context bar, no separate canvas head.
    await expect(page.locator('.wr-canvas-head')).toHaveCount(0);
    await expect(page.getByTestId('main-context-bar')).toHaveCount(0);
    await expect(page.locator('.wr-subtabs .wr-canvas-sub')).toBeVisible();
    // The Context tab badge carries the waiting count.
    await expect(page.getByTestId('context-tab-badge')).toContainText('2');
    await page.getByRole('button', { name: /1 item waiting on you/ }).click();
    await expect(page).toHaveURL(/context=1/);
    await expect(page.getByTestId('context-tab')).toBeVisible();
  });

  test('the document tabs render inside the same shell', async ({ page }) => {
    await stubApi(page);
    await signIn(page);
    await page.goto(`/?postmortem=1&slug=${SLUG}&incident=${INCIDENT}`);
    await expect(page.getByText('Acme 42').first()).toBeVisible();
    await expect(page.getByPlaceholder(/Address Beacon/)).toBeVisible();
    await expect(page.getByTestId('postmortem-tab')).toBeVisible();
    await expect(page.locator('.wr-subtabs').getByText(/Scribe Agent/)).toBeVisible();
    await page.screenshot({ path: `${SHOTS}/12-postmortem-in-shell.png` });
  });
});
