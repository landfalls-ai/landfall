// canvas-polish.e2e.ts — feature 20260921-180000 (T018), the screenshot record
// for "the canvas answers back".
//
// **This is a record, not a gate.** `.github/workflows/ci.yml` runs Playwright on no
// branch, which is precisely why every decision this feature adds is a pure function
// beside its own unit test (`status.test.ts`, `emptyState.test.ts`,
// `viz/describe.test.ts`, `state/canvasDensity.test.ts`, `state/canvasView.test.ts`).
// What this file adds is the thing a unit test here cannot: proof that the four changes
// compose on a real wall, in both themes, and pictures a person can look at.
//
// It also covers the wiring the automated review of PR #2268 found broken, which is
// exactly the seam a pure function cannot reach: the layout instance compact mode reads
// (one now, passed down), the range comparison behind the widen offer, and the CSS
// exemption for a card resized by height alone.
//
// Stubbed at the network boundary, the `widget-menu.e2e.ts` pattern: no docker, no
// core-api, no account. Six widgets, each one a case:
//
//   w-5xx    a chart that rendered           → the <desc> summary
//   w-geo    a map that rendered             → the places label
//   w-quiet  no-data, `partial` FALSE        → "No data in this window"
//   w-out    no-data, `partial` TRUE         → "The source could not be read"
//   w-fail   failed                          → never offered a widen
//   w-cpu    a chart nobody resized          → the body compact mode may shrink
//
// Screenshots land in `__screenshots__/canvas-polish-*.png`, light and dark.
// Never `fullPage` on the war room (`.wr-root` is `position: fixed`).
//
//   pnpm exec playwright test --config apps/web/playwright.config.ts canvas-polish
import path from 'node:path';
import { test, expect, type Page } from '@playwright/test';

const SLUG = 'acme';
const INCIDENT = '019fb74a-f5a3-7f40-92ca-d30af26ff766';
const SHOTS = path.join(__dirname, '__screenshots__');
// Relative to the clock, not a fixed date: an open incident's window runs from its opening to NOW, so a
// date in the past makes the incident window weeks wide and "a window wider than the incident's" untrue.
const NOW_MS = Date.now() - 60_000;
const T0 = new Date(NOW_MS - 3 * 3600_000).toISOString();
const NOW = new Date(NOW_MS).toISOString();

const ME = { displayName: 'Jonathan Pick', email: 'jonathan@acme.com', kind: 'member', sessionOrganization: { slug: SLUG, name: 'Acme' } };
const BAR = { corroborators: 1, requireHumanInChain: true, requireMemberCorroborator: false, verificationSubstitutesOneCorroborator: true };
const BARS = { observation: BAR, correlation: BAR, causal: BAR, directive: BAR };
const POLICY = { kind: 'incident', bars: BARS, freshnessMs: 1_800_000, demoteOnStale: false, autoAdmitVerifiedObservations: true };
const CLAIMS = { claims: [], admittedSeqs: [], staleSeqs: [], pendingStagedCount: 0, engagementOpen: true, gateEnabled: false, policy: POLICY };

const CHART_DATA = {
  series: [
    { label: 'eu-west-1', unit: '%', points: Array.from({ length: 36 }, (_, i) => ({ t: new Date(Date.parse(T0) + i * 300_000).toISOString(), v: i > 20 && i < 28 ? 4 + (i - 20) * 0.6 : 0.4 })) },
    { label: 'us-east-1', unit: '%', points: Array.from({ length: 36 }, (_, i) => ({ t: new Date(Date.parse(T0) + i * 300_000).toISOString(), v: 0.3 })) },
  ],
};
const GEO_DATA = {
  unit: '%',
  points: [
    { place: 'Dublin', lat: 53.35, lon: -6.26, value: 7.1, tone: 'critical' },
    { place: 'London', lat: 51.51, lon: -0.13, value: 2.2, tone: 'warning' },
    { place: 'Virginia', lat: 38.03, lon: -78.48, value: 0.3, tone: 'good' },
  ],
};

const RESOURCE = 'arn:aws:cloudfront::123456789012:distribution/E1ABC';
const SCOPE = {
  tenantId: 'tenant-acme',
  sources: ['cloudwatch'],
  operations: ['getMetricData'],
  resources: [RESOURCE],
  connectionId: 'conn_01H',
  query: { params: { namespace: 'AWS/CloudFront', metricName: '5xxErrorRate', stat: 'Average' }, account: '123456789012', window: { lookback: '3h' }, groupBy: 'Region' },
};

/** The three `agent.widget.*` events that make a widget query-backed, so it joins the
 * batched refresh cycle and the live envelope below decides its real state. */
function lifecycle(seq: number, id: string, type: string, title: string, data: unknown) {
  const moduleId = `mod_${id}`;
  const at = (s: number) => new Date(Date.parse(T0) + s * 1000).toISOString();
  return [
    { seq, type: 'agent.widget.requested', occurredAt: at(seq), payload: { widgetId: id, widgetType: type, title, source: 'cloudwatch', resource: RESOURCE, rationale: 'Because the alert named it.', window: { lookback: '3h' } } },
    { seq: seq + 1, type: 'agent.widget.validated', occurredAt: at(seq + 1), payload: { widgetId: id, moduleId, sha256: `sha-${moduleId}`, type, descriptor: { sourceId: 0, operationId: 0, resourceId: 0, tenantId: 0 }, build: { intent: { type, title, question: 'Because the alert named it.', name: id }, scope: SCOPE, transform: 'identity' }, window: { lookback: '3h' } } },
    { seq: seq + 2, type: 'agent.widget.executed', occurredAt: at(seq + 2), payload: { widgetId: id, moduleId, type, status: 'rendered', data, provenance: { source: 'cloudwatch', operation: 'getMetricData', resource: RESOURCE, moduleId, sha256: `sha-${moduleId}`, connectionId: 'conn_01H' }, fetchedAt: at(seq + 2), window: { from: T0, to: NOW } } },
  ];
}

const EVENTS = [
  { seq: 0, type: 'incident.opened', occurredAt: T0, payload: { title: 'CloudFront 5xx spike on checkout', severity: 'sev2' } },
  ...lifecycle(1, 'w-5xx', 'chart', '5xx rate · eu-west-1', CHART_DATA),
  ...lifecycle(4, 'w-geo', 'geo', 'Where the errors land', GEO_DATA),
  ...lifecycle(7, 'w-quiet', 'chart', 'Checkout latency', CHART_DATA),
  ...lifecycle(10, 'w-out', 'table', 'Worst edges by 5xx', { columns: [{ key: 'edge', label: 'Edge', type: 'string' }], rows: [] }),
  ...lifecycle(13, 'w-fail', 'chart', 'Origin CPU', CHART_DATA),
  ...lifecycle(16, 'w-cpu', 'chart', 'Origin CPU utilisation', CHART_DATA),
];

const CALL = (partial: boolean) => [{ source: 'cloudwatch', operation: 'getMetricData', fetchedAt: NOW, partial }];
const WINDOW = { from: T0, to: NOW };
const OK = (id: string, data: unknown) => ({ widgetId: id, status: 'rendered', data, provenance: { moduleId: `mod_${id}`, hash: `sha-mod_${id}`, pluginCalls: CALL(false) }, window: WINDOW, fetchedAt: NOW });
// The discriminator is the FLAG, never the message: both of these carry one, and the
// empty-window case says so in words.
const QUIET = { widgetId: 'w-quiet', status: 'no-data', data: null, error: { message: 'the window held no datapoints' }, provenance: { moduleId: 'mod_w-quiet', hash: 'h', pluginCalls: CALL(false) }, window: WINDOW, fetchedAt: NOW };
const OUT = { widgetId: 'w-out', status: 'no-data', data: null, error: { message: 'AccessDenied: sts:AssumeRole' }, provenance: { moduleId: 'mod_w-out', hash: 'h', pluginCalls: CALL(true) }, window: WINDOW, fetchedAt: NOW };
const FAIL = { widgetId: 'w-fail', status: 'failed', error: { message: 'the query timed out after 30s' }, provenance: { moduleId: 'mod_w-fail', hash: 'h', pluginCalls: CALL(false) }, window: WINDOW, fetchedAt: NOW };

const RESULTS: Record<string, unknown> = {
  'w-5xx': OK('w-5xx', CHART_DATA),
  'w-geo': OK('w-geo', GEO_DATA),
  'w-quiet': QUIET,
  'w-out': OUT,
  'w-fail': FAIL,
  'w-cpu': OK('w-cpu', CHART_DATA),
};

interface Stubbed {
  dataRequests: Array<{ widgetIds: string[] }>;
}

async function stubApi(page: Page): Promise<Stubbed> {
  const stubbed: Stubbed = { dataRequests: [] };
  await page.route('**/localhost:3001/**', async (route) => {
    const url = new URL(route.request().url());
    const p = url.pathname;
    const json = (body: unknown) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
    if (p === '/me') return json(ME);
    if (p === '/me/organizations') return json([{ slug: SLUG, name: 'Acme' }]);
    if (p.endsWith(`/incidents/${INCIDENT}/state`)) {
      return json({ incidentId: INCIDENT, state: { number: 42, displayId: 'Acme 42', title: 'CloudFront 5xx spike on checkout', severity: 'sev2', status: 'investigating', selfMonitoring: false, openedAt: T0 } });
    }
    if (p.endsWith('/events')) return json(url.searchParams.get('sinceSeq') ? [] : EVENTS);
    if (p.endsWith('/widgets/data') && route.request().method() === 'POST') {
      const body = route.request().postDataJSON() as { widgetIds: string[] };
      stubbed.dataRequests.push(body);
      const widgets: Record<string, unknown> = {};
      for (const id of body.widgetIds) if (RESULTS[id]) widgets[id] = RESULTS[id];
      return json({ window: { from: T0, to: NOW, label: 'incident window' }, fetchedAt: NOW, widgets });
    }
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

interface SeedOpts {
  theme?: 'light' | 'dark';
  /** Narrow the canvas off the incident window, so widening would genuinely widen. */
  narrowed?: boolean;
  /** Pick a window WIDER than the incident window, where widening would narrow. */
  wide?: boolean;
  /** Pre-size cards the way a viewer who dragged them would have. */
  sized?: Record<string, { span?: number; h?: number }>;
}

async function signIn(page: Page, opts: SeedOpts = {}): Promise<void> {
  await page.addInitScript(
    ({ slug, incident, theme, narrowed, wide, sized }) => {
      window.localStorage.setItem('landfall.accessToken', 'e2e-canvas-polish-token');
      if (theme) window.localStorage.setItem('landfall.theme', theme);
      window.localStorage.setItem('landfall.warroom.chatLayout', JSON.stringify({ width: null, collapsed: true }));
      if (narrowed || wide) {
        window.localStorage.setItem(`landfall.warroom.canvasView.${slug}.${incident}`, JSON.stringify({ v: 1, window: wide ? '24h' : '15m', live: true, intervalMs: 15000 }));
      }
      if (sized) {
        window.localStorage.setItem(`landfall.warroom.canvasLayout.${slug}.${incident}.shared`, JSON.stringify({ v: 1, order: [], size: sized }));
      }
    },
    { slug: SLUG, incident: INCIDENT, theme: opts.theme ?? null, narrowed: Boolean(opts.narrowed), wide: Boolean(opts.wide), sized: opts.sized ?? null },
  );
}

const ROOM = `/?warroom=1&slug=${SLUG}&incident=${INCIDENT}`;
const card = (page: Page, id: string) => page.locator(`[data-widget-id="${id}"]`);
const offers = (page: Page, id: string) => card(page, id).locator('.wg-empty-actions');

async function openRoom(page: Page): Promise<void> {
  await page.goto(ROOM);
  await expect(card(page, 'w-5xx')).toBeVisible();
  // The batched read has landed, so every card below shows its LIVE state rather
  // than the timeline's optimistic one.
  await expect(card(page, 'w-quiet').locator('.wg-empty')).toBeVisible();
}

for (const theme of ['light', 'dark'] as const) {
  test.describe(`canvas polish — ${theme}`, () => {
    test('an outage and a silence say different things, on the card and on the dot', async ({ page }) => {
      await stubApi(page);
      await signIn(page, { theme });
      await page.setViewportSize({ width: 1440, height: 900 });
      await openRoom(page);

      const quiet = card(page, 'w-quiet');
      await expect(quiet.locator('.wg-empty')).toContainText('No data in this window');
      await expect(quiet.locator('.wg-empty--unavailable')).toHaveCount(0);
      await expect(quiet.locator('.wg-dot')).toHaveAttribute('aria-label', 'no data in this window');

      const out = card(page, 'w-out');
      // T040 (specs/20261018-ui-overhaul): "Source not read", the reason, and the distinction from
      // "no activity" as an info tip rather than a second sentence on the card.
      await expect(out.locator('.wg-empty--unavailable')).toContainText('Source not read');
      await expect(out.locator('.wg-empty--unavailable')).toContainText('AccessDenied: sts:AssumeRole');
      await expect(out.getByRole('button', { name: 'About an unread source' })).toBeVisible();
      await expect(out.locator('.wg-dot')).toHaveAttribute('aria-label', /^source unavailable/);
      // One claim per card: the dot is still the only status element on the face.
      await expect(out.locator('.wg-dot')).toHaveCount(1);
      await page.screenshot({ path: `${SHOTS}/canvas-polish-01-outage-vs-silence-${theme}.png` });
    });

    test('an empty card leads somewhere, and never offers what would change nothing', async ({ page }) => {
      await stubApi(page);
      await signIn(page, { theme, narrowed: true });
      await page.setViewportSize({ width: 1440, height: 900 });
      await openRoom(page);

      // Narrowed window plus a read that succeeded: widening is a real question.
      await expect(offers(page, 'w-quiet').getByRole('button')).toHaveText(['Widen to the incident window', 'Ask Beacon why']);
      // A source that refused will not be reached by a wider window.
      // ...with ONE button; asking Beacon is in the card's ⋯ menu (T040).
      await expect(offers(page, 'w-out').getByRole('button')).toHaveText(['Try again']);
      // A failure is not an empty window.
      await expect(offers(page, 'w-fail').getByRole('button')).toHaveText(['Try again']);
      await expect(card(page, 'w-fail')).toContainText('the query timed out after 30s');
      await page.screenshot({ path: `${SHOTS}/canvas-polish-02-empty-actions-${theme}.png` });

      // Taking the widen puts the canvas back on the incident window, and the offer
      // withdraws itself rather than staying on as a button that does nothing.
      await offers(page, 'w-quiet').getByRole('button', { name: 'Widen to the incident window' }).click();
      await expect(offers(page, 'w-quiet').getByRole('button')).toHaveText(['Ask Beacon why']);
    });

    test('compact packs the wall, and leaves a card its viewer resized alone', async ({ page }) => {
      await stubApi(page);
      // w-5xx was dragged wider; w-fail was dragged only TALLER (so it carries a custom
      // height and no span at all); w-out and w-geo were never touched.
      await signIn(page, { theme, sized: { 'w-5xx': { span: 2 }, 'w-fail': { h: 420 } } });
      await page.setViewportSize({ width: 1440, height: 900 });
      await openRoom(page);

      const wall = page.locator('.wr-wall');
      await expect(wall).not.toHaveAttribute('data-density', 'compact');
      // T040: compact is one more column for a card nobody resized (`--wg-bump`), not a fixed basis.
      const bump = (id: string) => card(page, id).evaluate((el) => getComputedStyle(el).getPropertyValue('--wg-bump').trim());
      const width = (id: string) => card(page, id).evaluate((el) => el.getBoundingClientRect().width);
      const comfortableUntouched = await width('w-out');
      const comfortableTall = await width('w-fail');
      await page.screenshot({ path: `${SHOTS}/canvas-polish-03-comfortable-${theme}.png` });

      await page.getByRole('button', { name: 'Canvas options' }).click();
      await page.getByRole('menuitem', { name: 'Fit more cards on the wall' }).click();
      await expect(wall).toHaveAttribute('data-density', 'compact');
      // An explicit choice outranks a global preference, in BOTH dimensions.
      await expect(card(page, 'w-5xx')).toHaveAttribute('data-span', '2');
      await expect(card(page, 'w-fail')).toHaveAttribute('data-custom-h', '1');
      expect(await bump('w-5xx')).toBe('0');
      expect(await bump('w-fail')).toBe('0');
      // Compact also tightens the wall's gap (13px to 8px), which frees a couple of pixels for every
      // card; what a resized card must NOT do is take the extra column, which is a drop of hundreds.
      expect(Math.abs((await width('w-fail')) - comfortableTall)).toBeLessThan(6);
      // …and a card nobody touched does take the compact width.
      expect(await bump('w-out')).toBe('1');
      expect(await width('w-out')).toBeLessThan(comfortableUntouched);
      // The untouched chart's body shrinks too; the widened one keeps its height.
      // (Only the chart and topology bodies take `compact`: those are the two whose
      // height feeds an SVG viewBox, which is why this half is a prop and not CSS.)
      expect(await card(page, 'w-5xx').locator('svg').first().getAttribute('height')).toBe('220');
      expect(await card(page, 'w-cpu').locator('svg').first().getAttribute('height')).toBe('150');
      await page.screenshot({ path: `${SHOTS}/canvas-polish-04-compact-${theme}.png` });

      // Remembered for this viewer, across every room they open.
      expect(await page.evaluate(() => window.localStorage.getItem('landfall.warroom.canvasDensity'))).toBe('compact');
      await page.reload();
      await expect(page.locator('.wr-wall')).toHaveAttribute('data-density', 'compact');
      await page.getByRole('button', { name: 'Canvas options' }).click();
      await expect(page.getByRole('menuitem', { name: 'Show the wall at full size' })).toBeVisible();
    });
  });
}

test('a card resized DURING a compact session stops being shrunk, without a remount', async ({ page }) => {
  // The regression the automated review of PR #2268 found: `CanvasPanel` and
  // `CanvasWall` each held their own `useCanvasLayout`, and the panel's copy is seeded
  // at mount, so the size the grip wrote never reached the compact decision. One
  // instance now, passed down. This is the seam a pure function cannot cover.
  await stubApi(page);
  await signIn(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  await openRoom(page);
  await page.getByRole('button', { name: 'Canvas options' }).click();
  await page.getByRole('menuitem', { name: 'Fit more cards on the wall' }).click();
  const cpu = card(page, 'w-cpu');
  await expect(cpu.locator('svg').first()).toHaveAttribute('height', '150');

  // Drag the grip down: a height-only resize, no remount, no reload.
  const grip = cpu.locator('.wg-resize');
  const box = await grip.boundingBox();
  expect(box).toBeTruthy();
  if (!box) return;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2 + 140, { steps: 8 });
  await page.mouse.up();

  await expect(cpu).toHaveAttribute('data-custom-h', '1');
  // The body is back at its full drawing height immediately.
  await expect(cpu.locator('svg').first()).toHaveAttribute('height', '220');
});

test('a window WIDER than the incident window is never offered a widen', async ({ page }) => {
  // The second regression the review found: the offer was gated on the preset being
  // literally 'incident', so a viewer on "Last 24 hours" was offered a widen that would
  // have cut their view down to the incident window. The gate compares ranges now.
  await stubApi(page);
  await signIn(page, { wide: true });
  await page.setViewportSize({ width: 1440, height: 900 });
  await openRoom(page);
  await expect(offers(page, 'w-quiet').getByRole('button')).toHaveText(['Ask Beacon why']);
  await expect(page.getByRole('button', { name: 'Widen to the incident window' })).toHaveCount(0);
});

test('a chart and a map describe themselves, without displacing the brush instructions', async ({ page }) => {
  await stubApi(page);
  await signIn(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  await openRoom(page);

  const chart = card(page, 'w-5xx').locator('svg[data-brushable]').first();
  // The accessible NAME stays the keyboard instructions: one accessibility win is
  // not traded for another.
  await expect(chart).toHaveAttribute('aria-label', /Shift\+Arrow keys to select a range/);
  const desc = await chart.locator('desc').first().textContent();
  expect(desc).toContain('2 series.');
  expect(desc).toContain('eu-west-1:');
  expect(desc).toContain('latest');

  // The map names the places in trouble, not how many dots were drawn.
  const map = card(page, 'w-geo').locator('svg[role="img"]').first();
  const label = await map.getAttribute('aria-label');
  expect(label).toContain('2 of 3 places affected');
  expect(label).toContain('Dublin');
  expect(label).not.toContain('placed points');
});

test('the polished canvas holds together at phone width', async ({ page }) => {
  await stubApi(page);
  await signIn(page, { narrowed: true });
  await page.setViewportSize({ width: 400, height: 800 });
  await openRoom(page);
  await card(page, 'w-out').scrollIntoViewIfNeeded();
  await expect(card(page, 'w-out').locator('.wg-empty--unavailable')).toBeVisible();
  // The offers wrap rather than pushing the wall sideways.
  const doc = await page.evaluate(() => ({ w: document.documentElement.scrollWidth, c: document.documentElement.clientWidth }));
  expect(doc.w).toBeLessThanOrEqual(doc.c + 1);
  await page.screenshot({ path: `${SHOTS}/canvas-polish-05-narrow-light.png` });
});
