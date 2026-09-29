// governance.e2e.ts — the Context tab as a Ledger (spec
// 20260929-201526-context-ledger-timeline; first written for Main-Context
// Governance, feature 20260903-101046, task T076).
//
// Follows tour.e2e.ts: the API is stubbed at the network boundary with the
// governance fixtures the unit tests share, so it needs no database, no
// account and no password: the real production bundle (`vite preview`), real
// routing, real components, real CSS. What it asserts, end to end:
//
//   - the Context tab opens INSIDE the war-room shell (incident header + chat)
//   - one row per item, oldest first, each naming who proposed and who voted
//   - a row opens in place to the item's whole story; nothing nests further
//   - a vote POSTs and the row updates from the refetched view
//   - "Challenge…" asks for a reason before it can start a removal vote
//   - filter chips narrow the ledger to one kind of item
//   - an item link opens the tab on that row
//   - the canvas carries no governance row; the header chip leads here
//   - a long statement opens as a brief with a pinned timeline, and scrolling
//     or clicking a lane marks the line being read (spec 20260929-230000)
//
// Run:  pnpm exec playwright test --config apps/web/playwright.config.ts governance
import path from 'node:path';
import { test, expect, type Page } from '@playwright/test';
import { view } from '../../../../libs/warroom-ui/src/governance/fixtures';
import corpus from '../../../../libs/warroom-ui/src/findingText/corpus.fixture.json';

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

const ENTRY_AT = '2026-09-03T11:01:00.000Z';

/** The fixture view after Sam corroborates finding 7: bar met, entered. */
function votedView(): typeof view {
  const items = view.items.map((i) =>
    i.ref.kind === 'finding' && i.ref.seq === 7
      ? {
          ...i,
          state: 'in-context' as const,
          tally: { ...i.tally, for: 2, humanFor: 2 },
          positions: [...i.positions, { by: { displayName: 'Sam Idle', kind: 'member' as const, humanActorId: 'h-sam' }, position: 'support' as const, at: ENTRY_AT, castVia: 'web' }],
          entry: { at: ENTRY_AT, atSeq: 61, reason: 'bar-met' as const, requiredBar: i.bar, contributions: [], verifiedBy: [] },
        }
      : i,
  );
  return {
    ...view,
    items,
    status: { ...view.status, inContext: view.status.inContext + 1, waiting: view.status.waiting - 1, lastChangeSeq: 61 },
    transitions: [...view.transitions, { seq: 61, at: ENTRY_AT, kind: 'entered' as const, item: { kind: 'finding' as const, seq: 7 }, label: 'Entered: finding 7' }],
  };
}

interface Stub {
  votes: Array<{ path: string; body: unknown }>;
  /** `POST …/claims/:seq/admit` bodies (feature 20260904-095747, D2). */
  admits: Array<{ path: string; body: unknown }>;
  /** Every `GET /o/:slug/governance-settings` the page made. */
  settingsReads: number;
}

/** Feature 20260904-095747 (D2): the viewer's role as `GET /me/organizations`
 * reports it (`membership.role.key`), and the org's admin-admit setting. */
interface StubOptions {
  role?: 'owner' | 'admin' | 'member';
  adminAdmitEnabled?: boolean;
  /** Give finding 25 a long, line-broken statement (spec 20260929-230000). */
  longStatement?: boolean;
}

/** Landfall 166's first finding as its author wrote it: a headline, five
 * points with times, two quoted log lines and sources. */
const LONG = (corpus as Array<{ statement: string }>)[2].statement;

function withLongStatement(v: typeof view): typeof view {
  const flat = LONG.replace(/\s+/g, ' ').trim();
  return {
    ...v,
    items: v.items.map((i) => (i.ref.kind === 'finding' && i.ref.seq === 25 ? { ...i, statement: flat, statementText: LONG } : i)),
  };
}

/** The fixture view after the admin admits finding 7 directly: entered by
 * human override, with the reason on the trail. */
function adminAdmittedView(reason: string): typeof view {
  const items = view.items.map((i) =>
    i.ref.kind === 'finding' && i.ref.seq === 7
      ? {
          ...i,
          state: 'in-context' as const,
          entry: {
            at: '2026-09-03T11:01:00.000Z',
            atSeq: 61,
            reason: 'human-override' as const,
            requiredBar: i.bar,
            contributions: i.positions,
            verifiedBy: [],
            overriddenBy: { displayName: 'Dana Ops', kind: 'member' as const, humanActorId: 'h-dana' },
            overrideReason: reason,
          },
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

async function stubApi(page: Page, opts: StubOptions = {}): Promise<Stub> {
  const stub: Stub = { votes: [], admits: [], settingsReads: 0 };
  let governance: typeof view = opts.longStatement ? withLongStatement(view) : view;
  await page.route('**/localhost:3001/**', async (route) => {
    const url = new URL(route.request().url());
    const p = url.pathname;
    const method = route.request().method();
    const json = (body: unknown) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });

    if (p === '/me') return json(ME);
    // `role` is what the Context tab reads to decide whether the viewer is an
    // admin; the default stub is a role-less membership, i.e. a member.
    if (p === '/me/organizations') return json([{ slug: SLUG, name: 'Acme', role: opts.role ?? 'member' }]);
    if (p === `/o/${SLUG}/governance-settings`) {
      stub.settingsReads += 1;
      // The real route is admin-only: a member's read is a 403, so a page that
      // asked for it as a member would surface here as a failed request.
      if (opts.role !== 'admin' && opts.role !== 'owner') return route.fulfill({ status: 403, contentType: 'application/json', body: JSON.stringify({ message: 'Forbidden' }) });
      return json({ retractionDeliveryMode: 'urgency-routing', retractionDeliveryModes: ['urgency-routing', 'always-interrupt', 'next-interaction'], adminAdmitEnabled: opts.adminAdmitEnabled ?? true });
    }
    if (method === 'POST' && /\/claims\/7\/admit$/.test(p)) {
      const body = route.request().postDataJSON() as { reason?: string };
      stub.admits.push({ path: p, body });
      governance = adminAdmittedView(String(body?.reason ?? ''));
      return route.fulfill({ status: 202, contentType: 'application/json', body: JSON.stringify({ ok: true, state: 'admitted' }) });
    }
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

/** The ledger row for one item (the strip above the ledger uses another attribute). */
const row = (page: Page, key: string) => page.locator(`[data-testid="context-timeline"] > li[data-item="${key}"]`);
const rowButton = (page: Page, key: string) => row(page, key).locator('> button.gov-row');

test.describe('The Context tab as a Ledger', () => {
  test.beforeEach(async ({ page }) => {
    page.on('pageerror', (e) => {
      throw e;
    });
  });

  test('opens inside the war-room shell with one row per item, oldest first, each naming who and when', async ({ page }) => {
    await stubApi(page);
    await signIn(page);
    await page.goto(contextUrl);
    // Same shell as the canvas: the incident header and the chat panel.
    await expect(page.getByText('Acme 42')).toBeVisible();
    await expect(page.getByRole('button', { name: /waiting on you/ })).toBeVisible();
    await expect(page.getByPlaceholder(/@Beacon to ask/)).toBeVisible();
    await expect(page.getByTestId('context-tab')).toBeVisible();
    await expect(page.getByTestId('governance-status')).toContainText('3 in context · 3 waiting · 1 removed');
    await expect(page.getByTestId('sync-pill')).toHaveText(/1 of 2 agents up to date/);
    await expect(page.getByTestId('context-legend')).toHaveCount(0);
    await expect(page.locator('[data-testid="context-timeline"] > li[data-item]')).toHaveCount(8);
    // Oldest first: the declaration opens the ledger.
    await expect(page.locator('[data-testid="context-timeline"] > li').first()).toContainText('Incident declared');
    // Who proposed, who voted and when, on the collapsed row.
    await expect(row(page, 'finding:25').getByTestId('tally')).toContainText('Proposed by Dana Ops. For: Vic Guest. Accepted 10:30.');
    await expect(row(page, 'finding:3')).toContainText('restored 10:50');
    await expect(row(page, 'finding:5')).toContainText('removed 10:42');
    await expect(page.getByTestId('row-detail')).toHaveCount(0);
    await page.screenshot({ path: `${SHOTS}/11-context-tab.png` });
  });

  test('a row opens in place to its whole story, and "Challenge…" asks for a reason first', async ({ page }) => {
    await stubApi(page);
    await signIn(page);
    await page.goto(contextUrl);
    const button = rowButton(page, 'finding:25');
    await expect(button).toHaveAttribute('aria-expanded', 'false');
    await button.click();
    await expect(button).toHaveAttribute('aria-expanded', 'true');
    const detail = row(page, 'finding:25').getByTestId('row-detail');
    await expect(detail).toContainText('dns resolution failed for origin-b');
    await expect(detail.getByTestId('item-story')).toContainText('Accepted into context');
    await expect(detail.getByTestId('item-story')).toContainText('reproduced with dig');
    // No always-on controls: one "Challenge…" until asked.
    await expect(detail.getByRole('button', { name: /Flag/ })).toHaveCount(0);
    await detail.getByRole('button', { name: 'Challenge…' }).click();
    const start = detail.getByRole('button', { name: 'Start a removal vote' });
    await expect(start).toBeDisabled();
    await detail.getByPlaceholder('Why is this wrong? (required)').fill('origin-b resolves now');
    await expect(start).toBeEnabled();
    await page.screenshot({ path: `${SHOTS}/14-context-row-open.png` });
  });

  test('a vote posts the position and the row updates from the refetched view', async ({ page }) => {
    const stub = await stubApi(page);
    await signIn(page);
    await page.goto(contextUrl);
    await rowButton(page, 'finding:7').click();
    await row(page, 'finding:7').getByRole('button', { name: '✓ Relevant' }).click();
    await expect.poll(() => stub.votes.length).toBe(1);
    expect(stub.votes[0].body).toMatchObject({ position: 'corroborate' });
    await expect(row(page, 'finding:7')).toContainText('accepted 11:01');
    await expect(page.getByTestId('governance-status')).toContainText('4 in context · 2 waiting');
  });

  test('filter chips narrow the ledger to one kind of item', async ({ page }) => {
    await stubApi(page);
    await signIn(page);
    await page.goto(contextUrl);
    await page.locator('[data-filter="removed"]').click();
    await expect(page.locator('[data-testid="context-timeline"] > li[data-item]')).toHaveCount(2);
    await expect(page.getByText('Incident declared')).toHaveCount(0);
    await page.locator('[data-filter="all"]').click();
    await expect(page.locator('[data-testid="context-timeline"] > li[data-item]')).toHaveCount(8);
  });

  test('an item link opens the tab on that row', async ({ page }) => {
    await stubApi(page);
    await signIn(page);
    await page.goto(`${contextUrl}&item=finding-25`);
    await expect(rowButton(page, 'finding:25')).toHaveAttribute('aria-expanded', 'true');
    await expect(rowButton(page, 'finding:25')).toBeFocused();
  });

  test('the canvas carries no governance row; the header chip leads to the Context tab', async ({ page }) => {
    await stubApi(page);
    await signIn(page);
    await page.goto(warroomUrl);
    await expect(page.getByText('Acme 42')).toBeVisible();
    await expect(page.locator('.wr-canvas-head')).toHaveCount(0);
    await expect(page.getByTestId('main-context-bar')).toHaveCount(0);
    await expect(page.locator('.wr-subtabs .wr-canvas-sub')).toBeVisible();
    await expect(page.getByTestId('context-tab-badge')).toContainText('1');
    await page.getByRole('button', { name: /1 item waiting on you/ }).click();
    await expect(page).toHaveURL(/context=1/);
    await expect(page.getByTestId('context-tab')).toBeVisible();
  });

  // Feature 20260904-095747 (D2): admin admit on a waiting finding, reason
  // required; a member never sees it and never reads the admin-only route.
  test('an admin admits a waiting finding with a reason, and its story names the reason', async ({ page }) => {
    const stub = await stubApi(page, { role: 'admin', adminAdmitEnabled: true });
    await signIn(page);
    await page.goto(contextUrl);
    await rowButton(page, 'finding:7').click();
    await rowButton(page, 'proposal:p-1').click();
    await expect(row(page, 'proposal:p-1').getByRole('button', { name: 'Admit now…' })).toHaveCount(0);
    const card = row(page, 'finding:7');
    await card.getByRole('button', { name: 'Admit now…' }).click();
    const admit = card.getByRole('button', { name: 'Admit', exact: true });
    await expect(admit).toBeDisabled();
    await expect(admit).toHaveAttribute('title', 'A reason is required to admit');
    await card.getByPlaceholder('Reason to admit (required)').fill('confirmed on the LB health panel');
    await expect(admit).toBeEnabled();
    await page.screenshot({ path: `${SHOTS}/13-admin-admit.png` });
    await admit.click();
    await expect.poll(() => stub.admits.length).toBe(1);
    expect(stub.admits[0].path).toMatch(/\/claims\/7\/admit$/);
    expect(stub.admits[0].body).toEqual({ reason: 'confirmed on the LB health panel' });
    await expect(card.getByTestId('item-story')).toContainText('Admitted directly by an admin: “confirmed on the LB health panel”');
  });

  test('an admin with the setting off sees no admit', async ({ page }) => {
    await stubApi(page, { role: 'admin', adminAdmitEnabled: false });
    await signIn(page);
    await page.goto(contextUrl);
    await rowButton(page, 'finding:7').click();
    await expect(row(page, 'finding:7').getByRole('button', { name: '✓ Relevant' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Admit now…' })).toHaveCount(0);
  });

  test('a member session never sees admit, and the page never reads the admin-only settings route', async ({ page }) => {
    const stub = await stubApi(page, { role: 'member' });
    await signIn(page);
    await page.goto(contextUrl);
    await rowButton(page, 'finding:7').click();
    await expect(row(page, 'finding:7').getByRole('button', { name: '✓ Relevant' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Admit now…' })).toHaveCount(0);
    expect(stub.settingsReads).toBe(0);
  });

  test('the document tabs render inside the same shell', async ({ page }) => {
    await stubApi(page);
    await signIn(page);
    await page.goto(`/?postmortem=1&slug=${SLUG}&incident=${INCIDENT}`);
    await expect(page.getByText('Acme 42').first()).toBeVisible();
    await expect(page.getByPlaceholder(/@Beacon to ask/)).toBeVisible();
    await expect(page.getByTestId('postmortem-tab')).toBeVisible();
    await expect(page.locator('.wr-subtabs').getByText(/A draft built from the timeline/)).toBeVisible();
    await page.screenshot({ path: `${SHOTS}/12-postmortem-in-shell.png` });
  });

  // FR-030: the same tab works in a narrow column (the Edge panel's width),
  // in the dark theme, without scrolling sideways.
  test('a long statement opens as a brief whose timeline follows the reading', async ({ page }) => {
    await stubApi(page, { longStatement: true });
    await signIn(page);
    await page.setViewportSize({ width: 1280, height: 760 });
    await page.goto(`${contextUrl}&item=finding-25`);
    const detail = row(page, 'finding:25').getByTestId('row-detail');
    const text = detail.getByTestId('finding-text');
    await expect(text).toBeVisible();
    // The brief: numbered lines, labelled values, the two log lines, sources.
    await expect(text.locator('[data-ft-step]')).toHaveCount(6);
    await expect(text.locator('.ft-term')).toHaveCount(2);
    await expect(text.locator('.ft-tk--status').first()).toHaveText('502 Bad Gateway');
    const timeline = text.getByTestId('finding-timeline');
    await expect(timeline).toContainText('09:12 to 09:32');
    await page.screenshot({ path: `${SHOTS}/16-finding-brief.png` });

    // Clicking a lane brings its line to the reading position and marks it.
    await timeline.locator('.ft-lab[data-lane="4"]').click();
    await expect(text.locator('[data-ft-step="4"]')).toHaveClass(/ft-on/);
    await expect(timeline.locator('.ft-cursor')).toBeVisible();
    // The line scrolls to the reading position (a smooth scroll, so wait for
    // it to settle) while the timeline stays pinned at the top of the area.
    const pinned = () =>
      timeline.evaluate((el) => {
        let p = el.parentElement;
        while (p && !/auto|scroll/.test(getComputedStyle(p).overflowY)) p = p.parentElement;
        if (!p || p.scrollTop === 0) return 'not scrolled';
        return Math.abs(el.getBoundingClientRect().top - p.getBoundingClientRect().top) <= 2 ? 'pinned' : 'moved';
      });
    await expect.poll(pinned, { timeout: 3000 }).toBe('pinned');
    await page.screenshot({ path: `${SHOTS}/17-finding-reading.png` });

    // Scrolling the other way marks an earlier line.
    await text.locator('[data-ft-step="1"]').evaluate((el) => el.scrollIntoView({ block: 'center' }));
    await expect(text.locator('[data-ft-step="1"]')).toHaveClass(/ft-on/);

    // "Show original text" gives the stored words back, and hides the timeline.
    await text.getByRole('switch', { name: 'Show original text' }).click();
    await expect(text.locator('.ft-raw')).toContainText('verbatim: “WARN edge=eu-west-1');
    await expect(text.getByTestId('finding-timeline')).toHaveCount(0);
  });

  test('a long statement fits a narrow dark panel without scrolling sideways', async ({ page }) => {
    await stubApi(page, { longStatement: true });
    await page.addInitScript(() => {
      window.localStorage.setItem('landfall.accessToken', 'e2e-governance-token');
      window.localStorage.setItem('landfall.theme', 'dark');
    });
    await page.emulateMedia({ colorScheme: 'dark' });
    await page.setViewportSize({ width: 400, height: 900 });
    await page.goto(`${contextUrl}&item=finding-25`);
    const text = row(page, 'finding:25').getByTestId('finding-text');
    await expect(text).toBeVisible();
    const tab = page.getByTestId('context-view');
    const overflow = await tab.evaluate((el) => el.scrollWidth - el.clientWidth);
    expect(overflow).toBeLessThanOrEqual(1);
    // The phone layout stacks chat above the tab; picture the tab alone.
    await page.setViewportSize({ width: 400, height: 2200 });
    await text.getByTestId('finding-timeline').scrollIntoViewIfNeeded();
    await tab.screenshot({ path: `${SHOTS}/18-finding-narrow-dark.png` });
  });

  test('works at a narrow width in the dark theme without scrolling sideways', async ({ page }) => {
    await stubApi(page);
    await page.addInitScript(() => {
      window.localStorage.setItem('landfall.accessToken', 'e2e-governance-token');
      window.localStorage.setItem('landfall.theme', 'dark');
    });
    await page.emulateMedia({ colorScheme: 'dark' });
    await page.setViewportSize({ width: 420, height: 900 });
    await page.goto(`${contextUrl}&item=finding-3`);
    const tab = page.getByTestId('context-view');
    await expect(tab).toBeVisible();
    await expect(rowButton(page, 'finding:3')).toHaveAttribute('aria-expanded', 'true');
    const overflow = await tab.evaluate((el) => el.scrollWidth - el.clientWidth);
    expect(overflow).toBeLessThanOrEqual(1);
    await tab.screenshot({ path: `${SHOTS}/15-context-narrow-dark.png` });
  });
});
