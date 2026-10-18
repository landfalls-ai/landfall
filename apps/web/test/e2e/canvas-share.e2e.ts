// canvas-share.e2e.ts — feature 20260921-190000 (a wall two responders can
// both point at), the screenshot record.
//
// **This is a record, not a gate.** `.github/workflows/ci.yml` runs Playwright
// on no branch, which is why the decision logic itself (`state/layoutAdoption.
// ts`, `state/sharedLayout.ts`) is a pure function covered in the node test
// runner, not here. What THIS file proves is the one thing a pure-function
// test cannot: that the wiring around it — an effect that applies a decision,
// a click that posts an event, a control that respects `canWrite` — actually
// composes on a real page, in both themes.
//
// Deliberately NOT re-tested here, because it already has thorough, cheaper
// cover: the full adoption transition table (`layoutAdoption.test.ts`), each
// edit reaching it through the hook (`useSharedLayout.test.tsx`) and through
// the panel's hide, show, pin and unpin handlers (`CanvasPanel.wallEdits.
// test.tsx`), the fold picking the latest seq (`sharedLayout.test.ts`), the
// client-side size refusal (`canvas-layout-event.spec.ts`), and the read-only
// gating (`CanvasPanel.test.tsx`'s own render test).
//
// Stubbed at the network boundary, the `canvas-polish.e2e.ts` pattern: no
// docker, no core-api, no account.
//
//   pnpm exec playwright test --config apps/web/playwright.config.ts canvas-share
import path from 'node:path';
import { test, expect, type Page } from '@playwright/test';

const SLUG = 'acme';
const INCIDENT = '019fb74a-f5a3-7f40-92ca-d30af26ff766';
const SHOTS = path.join(__dirname, '__screenshots__');
const T0 = '2026-09-21T06:00:00.000Z';
const NOW = '2026-09-27T09:00:00.000Z';

const ME = { displayName: 'Lee', email: 'lee@acme.com', kind: 'member', sessionOrganization: { slug: SLUG, name: 'Acme' } };
const BAR = { corroborators: 1, requireHumanInChain: true, requireMemberCorroborator: false, verificationSubstitutesOneCorroborator: true };
const BARS = { observation: BAR, correlation: BAR, causal: BAR, directive: BAR };
const POLICY = { kind: 'incident', bars: BARS, freshnessMs: 1_800_000, demoteOnStale: false, autoAdmitVerifiedObservations: true };
const CLAIMS = { claims: [], admittedSeqs: [], staleSeqs: [], pendingStagedCount: 0, engagementOpen: true, gateEnabled: false, policy: POLICY };

// Two data-only (non query-backed) widgets, PINNED to the shared canvas
// (`widget.pinned {sourceSeq}` — the edge.widget event's own seq) — an
// unpinned edge widget belongs to its contributor's sub-investigation, not
// the main shared wall, so pinning is what makes both visible here.
const EVENTS_BASE = [
  { seq: 0, type: 'incident.opened', occurredAt: T0, payload: { title: 'CloudFront 5xx spike on checkout', severity: 'sev2' } },
  { seq: 1, type: 'edge.widget', occurredAt: T0, payload: { widgetType: 'stat', title: 'Pods restarting', data: { value: 2, unit: 'pods', tone: 'warning' }, humanActorId: 'h-dana', agentInstanceId: 'agent-dana', displayName: 'Dana', edgeAgentLabel: 'Claude Code', kind: 'member', publishedVia: 'cli', capturedAt: T0 } },
  { seq: 2, type: 'edge.widget', occurredAt: T0, payload: { widgetType: 'stat', title: 'Origin CPU', data: { value: 61, unit: '%', tone: 'ok' }, humanActorId: 'h-dana', agentInstanceId: 'agent-dana', displayName: 'Dana', edgeAgentLabel: 'Claude Code', kind: 'member', publishedVia: 'cli', capturedAt: T0 } },
  { seq: 3, type: 'widget.pinned', occurredAt: T0, payload: { sourceSeq: 1 } },
  { seq: 4, type: 'widget.pinned', occurredAt: T0, payload: { sourceSeq: 2 } },
];

/** A `canvas.layout.saved` event, as the server would store it (stamped
 * `displayName`, the shape `data-model.md` describes). */
function shareEvent(seq: number, order: string[], sharedBy: string) {
  return {
    seq,
    type: 'canvas.layout.saved',
    occurredAt: NOW,
    payload: { scope: 'shared', layout: { v: 1, order, size: {} }, displayName: sharedBy },
  };
}

interface Posted {
  type: string;
  expectedSeq: number;
  payload: Record<string, unknown>;
}

interface Stubbed {
  posted: Posted[];
  /** The seq the next successful POST should be assigned — the test controls
   * this the way the real server would (one past the highest existing seq). */
  nextSeq: number;
  /** Rows that land AFTER the page loaded: served to the `sinceSeq` poll, the
   * way somebody else's share reaches an open room. Push onto it mid-test. */
  later: Array<{ seq: number }>;
}

interface StubOpts {
  /** Make every POST /events fail, so the failure-surfacing path is exercised
   * against a REAL rejection rather than only the pure-function unit test. */
  postFailure?: { status: number; message: string };
}

async function stubApi(page: Page, initialEvents: unknown[], opts: StubOpts = {}): Promise<Stubbed> {
  const stubbed: Stubbed = { posted: [], nextSeq: initialEvents.length, later: [] };
  await page.route('**/localhost:3001/**', async (route) => {
    const url = new URL(route.request().url());
    const p = url.pathname;
    const method = route.request().method();
    const json = (body: unknown, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
    if (p === '/me') return json(ME);
    if (p === '/me/organizations') return json([{ slug: SLUG, name: 'Acme' }]);
    if (p.endsWith(`/incidents/${INCIDENT}/state`)) {
      return json({ incidentId: INCIDENT, state: { number: 42, displayId: 'Acme 42', title: 'CloudFront 5xx spike on checkout', severity: 'sev2', status: 'investigating', selfMonitoring: false, openedAt: T0 } });
    }
    if (p.endsWith('/events') && method === 'POST') {
      const body = route.request().postDataJSON() as { type: string; expectedSeq: number; payload: Record<string, unknown> };
      stubbed.posted.push(body);
      if (opts.postFailure) return json({ message: opts.postFailure.message }, opts.postFailure.status);
      const seq = stubbed.nextSeq++;
      // The server stamps displayName on every human-only type — the
      // mechanism the sharer's own name rides on (never trusted from the
      // client), unrelated to this feature and already shipped.
      return json({ seq, type: body.type, occurredAt: NOW, payload: { ...body.payload, displayName: ME.displayName } });
    }
    if (p.endsWith('/events')) {
      const since = url.searchParams.get('sinceSeq');
      return json(since ? stubbed.later.filter((e) => e.seq > Number(since)) : initialEvents);
    }
    if (p.endsWith('/widgets/data') && method === 'POST') return json({ window: { from: T0, to: NOW, label: 'incident window' }, fetchedAt: NOW, widgets: {} });
    if (/\/widgets\/[^/]+\/detail$/.test(p)) return route.fulfill({ status: 404, contentType: 'application/json', body: '{"message":"not found"}' });
    if (p.endsWith('/incidents')) return json({ items: [], nextCursor: null });
    if (p.endsWith('/integrations')) return json({ providers: [] });
    if (p.endsWith('/slo')) return json([]);
    if (p.endsWith('/claims')) return json(CLAIMS);
    if (p.endsWith('/widgets')) return json([]);
    if (p.endsWith('/presence')) return json([]);
    if (p.endsWith('/vetting')) return json({ items: [], quarantinedSeqs: [], incidentOpen: true });
    if (p.endsWith('/governance')) return json({ status: { inContext: 0, waiting: 0, removed: 0, lastChangeSeq: 0, gateMode: 'on' }, items: [], transitions: [], roster: [] });
    if (p.endsWith('/vetting/attention')) {
      return json({ participant: { displayName: ME.displayName, kind: 'member' }, votesAwaited: [], flaggedOwnContext: [], expiringClaims: [], counts: { votesAwaited: 0, flaggedOwnContext: 0, expiringClaims: 0, total: 0 }, incidentOpen: true });
    }
    if (p.endsWith('/vetting/feed')) return json({ feed: [], underReview: [], quarantinedSeqs: [] });
    if (p.endsWith('/vetting/paths')) return json([]);
    if (p.endsWith('/demo')) return route.fulfill({ status: 404, body: '' });
    if (p.includes('/oncall/')) return route.fulfill({ status: 404, body: '' });
    // Business impact is off for this org: the route does not exist (the panel reads a 404 as "feature off").
    if (p.endsWith('/business-impact')) return route.fulfill({ status: 404, body: '' });
    if (p.includes('/postmortem')) return route.fulfill({ status: 404, body: '' });
    return json({});
  });
  return stubbed;
}

async function signIn(page: Page, opts: { theme?: 'light' | 'dark' } = {}): Promise<void> {
  await page.addInitScript(
    ({ theme }) => {
      window.localStorage.setItem('landfall.accessToken', 'e2e-canvas-share-token');
      if (theme) window.localStorage.setItem('landfall.theme', theme);
      window.localStorage.setItem('landfall.warroom.chatLayout', JSON.stringify({ width: null, collapsed: true }));
    },
    { theme: opts.theme ?? null },
  );
}

const ROOM = `/?warroom=1&slug=${SLUG}&incident=${INCIDENT}`;
const card = (page: Page, id: string) => page.locator(`[data-widget-id="${id}"]`);

for (const theme of ['light', 'dark'] as const) {
  test.describe(`shared canvas wall — ${theme}`, () => {
    test('a fresh viewer adopts an existing share silently, no dialog', async ({ page }) => {
      await stubApi(page, [...EVENTS_BASE, shareEvent(5, ['edge-widget-2', 'edge-widget-1'], 'Dana')]);
      await signIn(page, { theme });
      await page.setViewportSize({ width: 1440, height: 900 });
      await page.goto(ROOM);
      const first = card(page, 'edge-widget-2');
      const second = card(page, 'edge-widget-1');
      await expect(first).toBeVisible();
      await expect(second).toBeVisible();
      // No offer for a viewer who had nothing of their own to lose.
      await expect(page.locator('.wr-layout-offer')).toHaveCount(0);
      // DOM order, not geometry: two similarly-sized stat tiles can land on the
      // SAME flex row at this width, where a y-coordinate proves nothing about
      // which the shared arrangement put first.
      const order = await page.evaluate(() => Array.from(document.querySelectorAll('[data-widget-id]')).map((el) => el.getAttribute('data-widget-id')));
      expect(order.indexOf('edge-widget-2')).toBeLessThan(order.indexOf('edge-widget-1'));
      await page.screenshot({ path: `${SHOTS}/canvas-share-01-silent-adopt-${theme}.png` });
    });

    test('a viewer with their own arrangement is offered a share, and can keep theirs', async ({ page }) => {
      await stubApi(page, [...EVENTS_BASE, shareEvent(5, ['edge-widget-1', 'edge-widget-2'], 'Dana')]);
      await signIn(page, { theme });
      await page.addInitScript(
        ({ slug, incident }) => {
          // This viewer already dragged their own wall — `own`, seen nothing yet. Seeded once: an init script
          // runs again on a reload, and would otherwise undo the dismissal the test is checking survives it.
          const key = `landfall.warroom.canvasLayoutAdoption.${slug}.${incident}.shared`;
          if (window.localStorage.getItem(key) === null) window.localStorage.setItem(key, JSON.stringify({ v: 1, state: 'own', seq: -1 }));
        },
        { slug: SLUG, incident: INCIDENT },
      );
      await page.setViewportSize({ width: 1440, height: 900 });
      await page.goto(ROOM);
      await expect(card(page, 'edge-widget-1')).toBeVisible();
      const offer = page.locator('.wr-layout-offer');
      await expect(offer).toBeVisible();
      await expect(offer).toContainText('Dana shared a new arrangement');
      await page.screenshot({ path: `${SHOTS}/canvas-share-02-offer-${theme}.png` });

      await offer.getByRole('button', { name: 'Keep mine' }).click();
      await expect(page.locator('.wr-layout-offer')).toHaveCount(0);
      // Dismissal is remembered: reloading does not bring the SAME share back.
      await page.reload();
      // The wall has loaded (so an offer would have had its chance to appear), and none did.
      await expect(card(page, 'edge-widget-1')).toBeVisible();
      await expect(page.locator('.wr-layout-offer')).toHaveCount(0);
    });

    test('Share arrangement posts the wall order, and the sharer is never offered their own share back', async ({ page }) => {
      const stubbed = await stubApi(page, EVENTS_BASE);
      await signIn(page, { theme });
      await page.setViewportSize({ width: 1440, height: 900 });
      await page.goto(ROOM);
      await expect(card(page, 'edge-widget-1')).toBeVisible();
      await page.getByRole('button', { name: 'Canvas options' }).click();
      await page.getByRole('menuitem', { name: 'Share arrangement' }).click();
      await expect.poll(() => stubbed.posted.length).toBe(1);
      expect(stubbed.posted[0]).toMatchObject({ type: 'canvas.layout.saved' });
      const payload = stubbed.posted[0].payload as { scope: string; layout: { order: string[] } };
      expect(payload.scope).toBe('shared');
      expect(payload.layout.order).toEqual(expect.arrayContaining(['edge-widget-1', 'edge-widget-2']));
      // The self-share fix (senior design review finding 2): no offer, ever,
      // about the sharer's own click.
      await expect(page.locator('.wr-layout-offer')).toHaveCount(0);
      await expect(page.locator('.wr-layout-share-error')).toHaveCount(0);
      await page.screenshot({ path: `${SHOTS}/canvas-share-03-shared-${theme}.png` });
    });
  });
}

// Automated review of #2273: `share()` used to read `roomAppend.error` after
// an `await`, a stale-closure bug that meant a fresh caller's first failure
// always surfaced the generic fallback rather than the real reason — and
// nothing exercised the path. `useSharedLayout.test.tsx` drives the hook's
// edits in the node runner, but a real rejection from the network is only
// available here.
test('a real 403 surfaces its own message, not the generic fallback', async ({ page }) => {
  await stubApi(page, EVENTS_BASE, { postFailure: { status: 403, message: 'human-only event type' } });
  await signIn(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(ROOM);
  await expect(card(page, 'edge-widget-1')).toBeVisible();
  await page.getByRole('button', { name: 'Canvas options' }).click();
  await page.getByRole('menuitem', { name: 'Share arrangement' }).click();
  const error = page.locator('.wr-layout-share-error');
  await expect(error).toBeVisible();
  await expect(error).toHaveText('human-only event type');
  await expect(error).not.toHaveText('Could not share the arrangement.');
});

// Not tested here on purpose: `apps/web`'s own host hardcodes `canWrite: true`
// unconditionally (`warroomUiHost.ts`: "this app only ever renders the room
// for a signed-in member, so it writes"), and `apps/edge`'s host never sets
// `canWrite` at all — neither app can reach `canWrite === false` today, a
// pre-existing gap this feature did not introduce (senior design review
// finding 5's own note). The read-only branch is real and covered where it
// IS reachable: `CanvasPanel.test.tsx`'s render test, driving it through the
// same `readOnly` prop override `RoomBar`/`RoomPanel` already use for exactly
// this reason.

test('narrow viewport: the offer and its two actions fit at 400px', async ({ page }) => {
  await stubApi(page, [...EVENTS_BASE, shareEvent(5, ['edge-widget-1', 'edge-widget-2'], 'Dana')]);
  await signIn(page);
  await page.addInitScript(
    ({ slug, incident }) => {
      window.localStorage.setItem(`landfall.warroom.canvasLayoutAdoption.${slug}.${incident}.shared`, JSON.stringify({ v: 1, state: 'own', seq: -1 }));
    },
    { slug: SLUG, incident: INCIDENT },
  );
  await page.setViewportSize({ width: 400, height: 800 });
  await page.goto(ROOM);
  // At 400px the room is one pane at a time and opens on Chat: switch to the canvas, where the offer lives.
  await page.getByTestId('room-pane-switch').getByRole('button', { name: 'Canvas' }).click();
  const offer = page.locator('.wr-layout-offer');
  await expect(offer).toBeVisible();
  const box = await offer.boundingBox();
  expect(box && box.width <= 400).toBeTruthy();
  const doc = await page.evaluate(() => ({ w: document.documentElement.scrollWidth, c: document.documentElement.clientWidth }));
  expect(doc.w).toBeLessThanOrEqual(doc.c + 1);
  await page.screenshot({ path: `${SHOTS}/canvas-share-04-narrow-light.png` });
});

// 2026-09-28: a viewer's own arrangement wins even when they made it before
// any share existed. These drive the real wiring the pure tests cannot: a
// share that arrives while the room is open (the `sinceSeq` poll), a real
// drag on the wall, and a scope switch inside one mounted canvas.
const ADOPTION_KEY = `landfall.warroom.canvasLayoutAdoption.${SLUG}.${INCIDENT}.shared`;
const LAYOUT_KEY = `landfall.warroom.canvasLayout.${SLUG}.${INCIDENT}.shared`;
const wallOrder = (page: Page): Promise<string[]> =>
  page.evaluate(() => Array.from(document.querySelectorAll('[data-widget-id^="edge-widget-"]')).map((el) => el.getAttribute('data-widget-id') ?? ''));
const storedAdoption = (page: Page): Promise<unknown> => page.evaluate((k) => JSON.parse(window.localStorage.getItem(k) ?? 'null'), ADOPTION_KEY);

test.describe('an arrangement made before any share', () => {
  test('a viewer who dragged their wall first is offered the next share, and keeps their order', async ({ page }) => {
    const stubbed = await stubApi(page, EVENTS_BASE);
    await signIn(page);
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(ROOM);
    await expect(card(page, 'edge-widget-1')).toBeVisible();
    await expect(card(page, 'edge-widget-2')).toBeVisible();
    const before = await wallOrder(page);
    expect(before).toHaveLength(2);

    // Lee, the viewer, drags the first card onto the second, by its handle.
    const handle = await card(page, before[0]).locator('.wg-drag').boundingBox();
    const target = await card(page, before[1]).boundingBox();
    if (!handle || !target) throw new Error('cards not laid out');
    await page.mouse.move(handle.x + handle.width / 2, handle.y + handle.height / 2);
    await page.mouse.down();
    await page.mouse.move(target.x + target.width / 2, target.y + target.height / 2, { steps: 12 });
    await page.mouse.up();
    await expect.poll(() => wallOrder(page)).toEqual([before[1], before[0]]);
    const mine = await wallOrder(page);
    // Persisted like any other own arrangement.
    await expect.poll(() => storedAdoption(page)).toEqual({ v: 1, state: 'own', seq: -1 });

    // Maya shares the ORIGINAL order while Lee's room is open.
    stubbed.later.push(shareEvent(5, before, 'Maya'));
    const offer = page.locator('.wr-layout-offer');
    await expect(offer).toBeVisible({ timeout: 10_000 });
    await expect(offer).toContainText('Maya shared a new arrangement');
    expect(await wallOrder(page)).toEqual(mine);

    // "Use it" still takes the room's arrangement when Lee wants it.
    await offer.getByRole('button', { name: 'Use it' }).click();
    await expect.poll(() => wallOrder(page)).toEqual(before);
    await expect(page.locator('.wr-layout-offer')).toHaveCount(0);
  });

  test('a viewer who never touched their wall follows a share silently, no offer', async ({ page }) => {
    const stubbed = await stubApi(page, EVENTS_BASE);
    await signIn(page);
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(ROOM);
    await expect(card(page, 'edge-widget-1')).toBeVisible();
    const before = await wallOrder(page);
    const reversed = [...before].reverse();

    stubbed.later.push(shareEvent(5, reversed, 'Maya'));
    await expect.poll(() => wallOrder(page), { timeout: 10_000 }).toEqual(reversed);
    await expect(page.locator('.wr-layout-offer')).toHaveCount(0);
    expect(await storedAdoption(page)).toEqual({ v: 1, state: 'following', seq: 5 });
  });

  test('a viewer whose wall was arranged on an older build (layout stored, no record) is offered, not overwritten', async ({ page }) => {
    await stubApi(page, [...EVENTS_BASE, shareEvent(5, ['edge-widget-2', 'edge-widget-1'], 'Maya')]);
    await signIn(page);
    await page.addInitScript((k) => window.localStorage.setItem(k, JSON.stringify({ v: 1, order: ['edge-widget-1', 'edge-widget-2'], size: {} })), LAYOUT_KEY);
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(ROOM);
    await expect(page.locator('.wr-layout-offer')).toContainText('Maya shared a new arrangement');
    expect(await wallOrder(page)).toEqual(['edge-widget-1', 'edge-widget-2']);
  });

  test("a viewer who hid a card through its ⋯ menu first is offered the next share", async ({ page }) => {
    const stubbed = await stubApi(page, EVENTS_BASE);
    await signIn(page);
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(ROOM);
    await expect(card(page, 'edge-widget-1')).toBeVisible();
    await expect(card(page, 'edge-widget-2')).toBeVisible();

    // Lee hides one card and does nothing else to the wall.
    await page.locator('[data-widget-menu="edge-widget-1"]').click();
    await page.getByRole('menuitem', { name: 'Hide' }).click();
    await expect(card(page, 'edge-widget-1')).toHaveCount(0);
    await expect.poll(() => storedAdoption(page)).toEqual({ v: 1, state: 'own', seq: -1 });

    // Maya shares while Lee's room is open.
    stubbed.later.push(shareEvent(5, ['edge-widget-2', 'edge-widget-1'], 'Maya'));
    const offer = page.locator('.wr-layout-offer');
    await expect(offer).toBeVisible({ timeout: 10_000 });
    await expect(offer).toContainText('Maya shared a new arrangement');
    // Offered, not applied: the record still says what Lee chose, and the card
    // Lee hid stays hidden.
    expect(await storedAdoption(page)).toEqual({ v: 1, state: 'own', seq: -1 });
    await expect(card(page, 'edge-widget-1')).toHaveCount(0);
    await page.screenshot({ path: `${SHOTS}/canvas-share-05-offer-after-hide-light.png` });
  });

  test("a trip into a teammate's sub-investigation and back does not apply the shared wall over the viewer's own", async ({ page }) => {
    await stubApi(page, [...EVENTS_BASE, shareEvent(5, ['edge-widget-2', 'edge-widget-1'], 'Maya')]);
    await signIn(page);
    await page.addInitScript(
      ({ a, l }) => {
        // Lee already looked at Maya's share and kept their own order.
        window.localStorage.setItem(a, JSON.stringify({ v: 1, state: 'own', seq: 5 }));
        window.localStorage.setItem(l, JSON.stringify({ v: 1, order: ['edge-widget-1', 'edge-widget-2'], size: {} }));
      },
      { a: ADOPTION_KEY, l: LAYOUT_KEY },
    );
    await page.setViewportSize({ width: 1440, height: 900 });
    // Opens on Dana's sub-investigation, the same mounted canvas the crew chips switch.
    await page.goto(`${ROOM}&sub=h-dana`);
    const back = page.getByRole('button', { name: 'Back to the shared canvas' });
    await expect(back).toBeVisible();
    await back.click();
    await expect(card(page, 'edge-widget-1')).toBeVisible();
    await expect(back).toHaveCount(0);
    // Give the decision effect every chance to misfire before asserting it did not.
    await page.waitForTimeout(1500);
    expect(await wallOrder(page)).toEqual(['edge-widget-1', 'edge-widget-2']);
    expect(await storedAdoption(page)).toEqual({ v: 1, state: 'own', seq: 5 });
    await expect(page.locator('.wr-layout-offer')).toHaveCount(0);
  });
});
