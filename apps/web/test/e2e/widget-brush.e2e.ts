// widget-brush.e2e.ts — feature 20260921-102919 (FR-016, research R10): brush
// to zoom, per-widget windows, apply to canvas, legend toggle, shared hover
// and links with a range, in a real browser against an API stubbed at the
// network boundary (the phase-1 `widget-menu.e2e.ts` pattern). The
// `widgets/data` stub honours `body.windows[id]` and spaces the points it
// returns by the SERVER's step rule (`stepSecondsFor`, mirrored here), so the
// "more points after a zoom" assertion (SC-002) tests the rule, not luck.
//
//   pnpm exec playwright test --config apps/web/playwright.config.ts widget-brush
import path from 'node:path';
import { test, expect, type Page } from '@playwright/test';

const SLUG = 'acme';
const INCIDENT = '019fb74a-f5a3-7f40-92ca-d30af26ff766';
const SHOTS = path.join(__dirname, '__screenshots__');
const NOW_MS = Date.now() - 60_000; // the fixture's "now": a minute ago, so no range can be "in the future"
// A 24-hour incident window: long enough that CloudWatch's 60s floor coarsens it to
// a 300s step, so a zoom to about an hour visibly gains resolution (research R9).
const T0 = new Date(NOW_MS - 24 * 3600_000).toISOString();
const NOW = new Date(NOW_MS).toISOString();

const ME = { displayName: 'Jonathan Pick', email: 'jonathan@acme.com', kind: 'member', sessionOrganization: { slug: SLUG, name: 'Acme' } };
const BAR = { corroborators: 1, requireHumanInChain: true, requireMemberCorroborator: false, verificationSubstitutesOneCorroborator: true };
const BARS = { observation: BAR, correlation: BAR, causal: BAR, directive: BAR };
const POLICY = { kind: 'incident', bars: BARS, freshnessMs: 1_800_000, demoteOnStale: false, autoAdmitVerifiedObservations: true };
const CLAIMS = { claims: [], admittedSeqs: [], staleSeqs: [], pendingStagedCount: 0, engagementOpen: true, gateEnabled: false, policy: POLICY };
const VETTING = { items: [], quarantinedSeqs: [], incidentOpen: true };
const VETTING_FEED = { feed: [], underReview: [], quarantinedSeqs: [] };

/** The server's step rule (libs/signals/src/model/window.ts stepSecondsFor), mirrored. */
function stepSecondsFor(fromMs: number, toMs: number, minStep = 60): number {
  const span = Math.max(1, toMs - fromMs) / 1000;
  const candidates = [10, 30, 60, 120, 300, 600, 900, 1800, 3600, 7200, 14400].filter((c) => c >= minStep);
  for (const c of candidates) if (span / c <= 360) return c;
  return 21600;
}

function chartData(fromMs: number, toMs: number): unknown {
  const step = stepSecondsFor(fromMs, toMs) * 1000;
  const n = Math.floor((toMs - fromMs) / step) + 1;
  const spikeAt = Date.parse(T0) + 16 * 3600_000; // sixteen hours in (two thirds across): the spike
  const pt = (i: number, base: number, spike: number) => {
    const t = fromMs + i * step;
    const inSpike = Math.abs(t - spikeAt) < 15 * 60_000;
    return { t: new Date(t).toISOString(), v: inSpike ? spike : base + (i % 3) * 0.1 };
  };
  return {
    series: [
      { label: 'eu-west-1', unit: '%', points: Array.from({ length: n }, (_, i) => pt(i, 0.4, 5.5)) },
      { label: 'us-east-1', unit: '%', points: Array.from({ length: n }, (_, i) => pt(i, 0.3, 0.3)) },
    ],
    thresholds: [{ value: 4.5, label: 'alert 4.5%', tone: 'warning' }],
    markers: [{ t: new Date(spikeAt - 5 * 60_000).toISOString(), label: 'deploy v2.14.0', kind: 'deploy' }],
    window: { from: new Date(fromMs).toISOString(), to: new Date(toMs).toISOString() },
  };
}

const SCOPE = { tenantId: 'tenant-acme', sources: ['cloudwatch'], operations: ['getMetricStatistics'], resources: ['cloudfront/5xxErrorRate'], query: { window: { lookback: '3h' } } };
function lifecycle(seq: number, id: string, title: string) {
  const moduleId = `mod_${id}`;
  return [
    { seq, type: 'agent.widget.requested', occurredAt: T0, payload: { widgetId: id, widgetType: 'chart', title, source: 'cloudwatch', resource: 'cloudfront/5xxErrorRate', rationale: 'r', window: { lookback: '3h' } } },
    { seq: seq + 1, type: 'agent.widget.validated', occurredAt: T0, payload: { widgetId: id, moduleId, sha256: 's', type: 'chart', descriptor: { sourceId: 0, operationId: 0, resourceId: 0, tenantId: 0 }, build: { intent: { type: 'chart', title, question: 'r', name: id }, scope: SCOPE, transform: 'identity' }, window: { lookback: '3h' } } },
    { seq: seq + 2, type: 'agent.widget.executed', occurredAt: T0, payload: { widgetId: id, moduleId, type: 'chart', status: 'rendered', data: chartData(Date.parse(T0), NOW_MS), provenance: { source: 'cloudwatch', operation: 'getMetricStatistics', resource: 'cloudfront/5xxErrorRate', moduleId, sha256: 's' }, fetchedAt: T0, window: { from: T0, to: NOW } } },
  ];
}
const EVENTS = [
  { seq: 0, type: 'incident.opened', occurredAt: T0, payload: { title: 'CloudFront 5xx spike on checkout', severity: 'sev2' } },
  ...lifecycle(1, 'w-5xx', '5xx rate · eu-west-1'),
  ...lifecycle(4, 'w-lat', 'Origin latency p99'),
  { seq: 10, type: 'edge.widget', occurredAt: T0, payload: { widgetType: 'chart', title: 'Shared chart', data: chartData(Date.parse(T0), NOW_MS), humanActorId: 'h-dana', agentInstanceId: 'agent-dana', displayName: 'Dana', edgeAgentLabel: 'Claude Code', kind: 'member', publishedVia: 'cli', capturedAt: T0 } },
];

interface Stubbed {
  dataRequests: Array<{ widgetIds: string[]; window?: unknown; windows?: Record<string, { from: string; to: string }> }>;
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
      const body = route.request().postDataJSON() as Stubbed['dataRequests'][number];
      stubbed.dataRequests.push(body);
      const batchFrom = body.window && 'from' in (body.window as object) ? Date.parse((body.window as { from: string }).from) : Date.parse(T0);
      const batchTo = body.window && 'to' in (body.window as object) ? Date.parse((body.window as { to: string }).to) : NOW_MS;
      const widgets: Record<string, unknown> = {};
      for (const id of body.widgetIds) {
        const o = body.windows?.[id];
        const fromMs = o ? Date.parse(o.from) : batchFrom;
        const toMs = o ? Date.parse(o.to) : batchTo;
        widgets[id] = { widgetId: id, status: 'rendered', data: chartData(fromMs, toMs), provenance: { moduleId: `mod_${id}`, hash: 'h', pluginCalls: [] }, window: { from: new Date(fromMs).toISOString(), to: new Date(toMs).toISOString() }, fetchedAt: NOW };
      }
      return json({ window: { from: new Date(batchFrom).toISOString(), to: new Date(batchTo).toISOString(), label: 'incident window' }, fetchedAt: NOW, widgets });
    }
    if (/\/widgets\/[^/]+\/detail$/.test(p)) return route.fulfill({ status: 404, contentType: 'application/json', body: '{"message":"not found"}' });
    if (p.endsWith('/incidents')) return json({ items: [], nextCursor: null });
    if (p.endsWith('/integrations')) return json({ providers: [] });
    if (p.endsWith('/slo')) return json([]);
    if (p.endsWith('/claims')) return json(CLAIMS);
    if (p.endsWith('/widgets')) return json([]);
    if (p.endsWith('/presence')) return json([]);
    if (p.endsWith('/vetting')) return json(VETTING);
    if (p.endsWith('/governance')) return json({ status: { inContext: 0, waiting: 0, removed: 0, lastChangeSeq: 0, gateMode: 'on' }, items: [], transitions: [], roster: [] });
    if (p.endsWith('/vetting/attention')) {
      return json({ participant: { displayName: ME.displayName, kind: 'member' }, votesAwaited: [], flaggedOwnContext: [], expiringClaims: [], counts: { votesAwaited: 0, flaggedOwnContext: 0, expiringClaims: 0, total: 0 }, incidentOpen: true });
    }
    if (p.endsWith('/vetting/feed')) return json(VETTING_FEED);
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

async function signIn(page: Page, theme?: 'light' | 'dark'): Promise<void> {
  await page.addInitScript(
    ({ theme }) => {
      window.localStorage.setItem('landfall.accessToken', 'e2e-brush-token');
      if (theme) window.localStorage.setItem('landfall.theme', theme);
      window.localStorage.setItem('landfall.warroom.chatLayout', JSON.stringify({ width: null, collapsed: true }));
      // Live off: the walkthrough counts requests, so no background cycle may add one.
      window.localStorage.setItem(`landfall.warroom.canvasView.acme.${'019fb74a-f5a3-7f40-92ca-d30af26ff766'}`, JSON.stringify({ v: 1, window: 'incident', live: false, intervalMs: 15000 }));
    },
    { theme: theme ?? null },
  );
}

const ROOM = `/?warroom=1&slug=${SLUG}&incident=${INCIDENT}`;
const card = (page: Page, id: string) => page.locator(`[data-widget-id="${id}"]`);
const plot = (page: Page, id: string) => card(page, id).locator('svg[data-brushable="true"]');
const pointCount = async (page: Page, id: string, label: string): Promise<number> => {
  const d = await card(page, id).locator(`path[data-series="${label}"]`).getAttribute('d');
  return (d?.match(/[ML]/g) ?? []).length;
};
/** Points per hour of the rendered window: the resolution a zoom is meant to improve (SC-002). */
const density = async (page: Page, id: string, label: string, spanMs: number): Promise<number> => (await pointCount(page, id, label)) / (spanMs / 3600_000);

async function openRoom(page: Page, stubbed: Stubbed): Promise<void> {
  await page.goto(ROOM);
  await expect(card(page, 'w-5xx')).toBeVisible();
  await expect(plot(page, 'w-5xx')).toBeVisible();
  await expect.poll(() => stubbed.dataRequests.length).toBeGreaterThan(0);
}

/** Drag across the plot from 63% to 70% of its width (about 100 minutes of a 24h axis; the spike sits at 66%). */
async function brush(page: Page, id: string, fromFrac = 0.63, toFrac = 0.7, release = true): Promise<void> {
  const box = await plot(page, id).boundingBox();
  if (!box) throw new Error('no plot');
  const y = box.y + box.height / 2;
  await page.mouse.move(box.x + box.width * fromFrac, y);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * (fromFrac + toFrac) / 2, y, { steps: 4 });
  await page.mouse.move(box.x + box.width * toFrac, y, { steps: 4 });
  if (release) await page.mouse.up();
}

for (const theme of ['light', 'dark'] as const) {
  test(`brush to zoom one widget, then back — ${theme}`, async ({ page }) => {
    const stubbed = await stubApi(page);
    await signIn(page, theme);
    await page.setViewportSize({ width: 1440, height: 900 });
    await openRoom(page, stubbed);
    const before = stubbed.dataRequests.length;
    const densityBefore = await density(page, 'w-5xx', 'eu-west-1', 24 * 3600_000);

    // Selection in progress: the band and its label are on screen before release.
    await brush(page, 'w-5xx', 0.63, 0.7, false);
    await expect(card(page, 'w-5xx').locator('.wg-brush')).toBeVisible();
    await expect(card(page, 'w-5xx').locator('.wg-brush-label')).toHaveText(/\d\d:\d\d → \d\d:\d\d/);
    await page.screenshot({ path: `${SHOTS}/widget-brush-01-selecting-${theme}.png` });
    await page.mouse.up();

    // One request, one widget, its own window; the other card untouched.
    await expect.poll(() => stubbed.dataRequests.length).toBe(before + 1);
    const req = stubbed.dataRequests[before];
    expect(req.widgetIds).toEqual(['w-5xx']);
    expect(req.windows?.['w-5xx']).toBeTruthy();
    const span = Date.parse(req.windows!['w-5xx'].to) - Date.parse(req.windows!['w-5xx'].from);
    expect(span).toBeGreaterThan(30_000);
    expect(span).toBeLessThan(3 * 3600_000);
    const spanMs = span;

    // The card: range chip, back control, zoomed dot, finer points (SC-002).
    const c = card(page, 'w-5xx');
    await expect(c.locator('.wg-range')).toBeVisible();
    await expect(c.locator('.wg-range-back')).toBeVisible();
    await expect(c.locator('.wg-dot')).toHaveAttribute('aria-label', /^zoomed · /);
    // SC-002: at least three times the points per hour (24h at a 300s step → ~100 min at 60s).
    await expect.poll(() => density(page, 'w-5xx', 'eu-west-1', spanMs)).toBeGreaterThanOrEqual(densityBefore * 3);
    await expect(card(page, 'w-lat').locator('.wg-range')).toHaveCount(0);
    await page.waitForTimeout(250);
    await page.screenshot({ path: `${SHOTS}/widget-brush-02-zoomed-${theme}.png` });

    // Back restores the canvas window with one more single-widget request.
    await c.locator('.wg-range-back').click();
    await expect.poll(() => stubbed.dataRequests.length).toBe(before + 2);
    expect(stubbed.dataRequests[before + 1].widgetIds).toEqual(['w-5xx']);
    expect(stubbed.dataRequests[before + 1].windows).toBeUndefined();
    await expect(c.locator('.wg-range')).toHaveCount(0);
  });
}

test('a tiny drag is not a zoom; Escape and the menu also zoom out; the canvas window change keeps the override', async ({ page }) => {
  const stubbed = await stubApi(page);
  await signIn(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  await openRoom(page, stubbed);
  const before = stubbed.dataRequests.length;
  await brush(page, 'w-5xx', 0.6, 0.6005);
  await page.waitForTimeout(300);
  expect(stubbed.dataRequests.length).toBe(before);
  await expect(card(page, 'w-5xx').locator('.wg-range')).toHaveCount(0);

  await brush(page, 'w-5xx');
  await expect(card(page, 'w-5xx').locator('.wg-range')).toBeVisible();
  // Change the canvas window: the zoomed card keeps its own range.
  // The window select lives in the time chip's popover (specs/20261018-ui-overhaul, T039).
  await page.getByTestId('canvas-window-chip').click();
  await page.getByRole('combobox', { name: 'Window' }).selectOption('1h');
  await page.keyboard.press('Escape');
  // Closing the popover hands focus back to its chip: wait for that, or it lands after the plot is focused below.
  await expect(page.getByTestId('canvas-window-chip')).toBeFocused();
  await expect(card(page, 'w-5xx').locator('.wg-range')).toBeVisible();
  const last = stubbed.dataRequests[stubbed.dataRequests.length - 1];
  expect(last.windows?.['w-5xx']).toBeTruthy();
  // Escape from the plot zooms out.
  await plot(page, 'w-5xx').focus();
  await page.keyboard.press('Escape');
  await expect(card(page, 'w-5xx').locator('.wg-range')).toHaveCount(0);
  // Menu route.
  await brush(page, 'w-5xx');
  await expect(card(page, 'w-5xx').locator('.wg-range')).toBeVisible();
  await page.locator('[data-widget-menu="w-5xx"]').click();
  await expect(page.getByRole('menuitem')).toHaveText(['Info', 'Zoom out', 'Apply this range to canvas', 'Refresh', 'Expand', 'Copy link', 'Ask Beacon about this widget', 'Hide']);
  await page.getByRole('menuitem', { name: 'Zoom out' }).click();
  await expect(card(page, 'w-5xx').locator('.wg-range')).toHaveCount(0);
});

test('Apply this range to canvas: the toolbar shows the range and every widget re-queries in one request', async ({ page }) => {
  const stubbed = await stubApi(page);
  await signIn(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  await openRoom(page, stubbed);
  await brush(page, 'w-5xx');
  await expect(card(page, 'w-5xx').locator('.wg-range')).toBeVisible();
  const zoomReq = stubbed.dataRequests[stubbed.dataRequests.length - 1];
  const range = zoomReq.windows!['w-5xx'];
  const before = stubbed.dataRequests.length;
  await page.locator('[data-widget-menu="w-5xx"]').click();
  await page.getByRole('menuitem', { name: 'Apply this range to canvas' }).click();
  await expect.poll(() => stubbed.dataRequests.length).toBe(before + 1);
  const batch = stubbed.dataRequests[before];
  expect(batch.widgetIds.sort()).toEqual(['w-5xx', 'w-lat']);
  expect(batch.window).toEqual({ from: range.from, to: range.to });
  expect(batch.windows).toBeUndefined();
  await expect(card(page, 'w-5xx').locator('.wg-range')).toHaveCount(0);
  // The toolbar's custom inputs (in the time chip's popover) hold the applied range (not stale text).
  await page.getByTestId('canvas-window-chip').click();
  const inputs = page.locator('.wr-toolbar-input');
  await expect(inputs).toHaveCount(2);
  await expect(inputs.first()).not.toHaveValue('');
  await page.waitForTimeout(250);
  await page.screenshot({ path: `${SHOTS}/widget-brush-03-applied-light.png` });
});

test('keyboard zoom: Tab to the plot, Right, Shift+Right, Enter (SC-004)', async ({ page }) => {
  const stubbed = await stubApi(page);
  await signIn(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  await openRoom(page, stubbed);
  const before = stubbed.dataRequests.length;
  await plot(page, 'w-5xx').focus();
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowRight');
  await expect(card(page, 'w-5xx').locator('.wg-crosshair--kb')).toHaveCount(1); // an SVG line has no width: count, not visibility
  await page.keyboard.press('Shift+ArrowRight');
  await page.keyboard.press('Shift+ArrowRight');
  await expect(card(page, 'w-5xx').locator('.wg-brush')).toBeVisible();
  await page.keyboard.press('Enter');
  await expect.poll(() => stubbed.dataRequests.length).toBe(before + 1);
  expect(stubbed.dataRequests[before].widgetIds).toEqual(['w-5xx']);
  await expect(card(page, 'w-5xx').locator('.wg-range')).toBeVisible();
});

test('legend toggles keep colours; shared hover mirrors the crosshair on the other chart', async ({ page }) => {
  const stubbed = await stubApi(page);
  await signIn(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  await openRoom(page, stubbed);
  const c = card(page, 'w-5xx');
  const strokeBefore = await c.locator('path[data-series="us-east-1"]').getAttribute('stroke');
  const legend = (label: string) => c.locator('.wg-legend-item', { hasText: label });
  await legend('eu-west-1').click();
  await expect(c.locator('path[data-series="eu-west-1"]')).toHaveCount(0);
  await expect(c.locator('path[data-series="us-east-1"]')).toHaveAttribute('stroke', strokeBefore!);
  await expect(c.locator('.wg-legend-item--off')).toHaveCount(1);
  await expect(legend('eu-west-1')).toHaveAttribute('aria-pressed', 'false');
  await page.waitForTimeout(200);
  await page.screenshot({ path: `${SHOTS}/widget-brush-04-legend-light.png` });
  await legend('eu-west-1').click();
  await expect(c.locator('path[data-series="eu-west-1"]')).toHaveCount(1);
  // shift-click isolates, plain click on it restores all
  await legend('us-east-1').click({ modifiers: ['Shift'] });
  await expect(c.locator('path[data-series="eu-west-1"]')).toHaveCount(0);
  await expect(c.locator('path[data-series="us-east-1"]')).toHaveCount(1);
  await legend('us-east-1').click();
  await expect(c.locator('path[data-series="eu-west-1"]')).toHaveCount(1);

  // Shared hover: hovering the first chart draws a crosshair on the second.
  const box = await plot(page, 'w-5xx').boundingBox();
  await page.mouse.move(box!.x + box!.width * 0.5, box!.y + box!.height / 2);
  await expect(card(page, 'w-lat').locator('.wg-crosshair--shared')).toHaveCount(1);
  await expect(card(page, 'w-lat').locator('.wg-tooltip')).toBeVisible();
  await page.waitForTimeout(200);
  await page.screenshot({ path: `${SHOTS}/widget-brush-05-shared-hover-light.png` });
  await page.mouse.move(10, 10);
  await expect(card(page, 'w-lat').locator('.wg-crosshair--shared')).toHaveCount(0);
});

test('a data-only chart is not brushable', async ({ page }) => {
  const stubbed = await stubApi(page);
  await signIn(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`${ROOM}&sub=h-dana`);
  const edge = page.locator('[data-widget-id^="edge-widget-"]').first();
  await expect(edge).toBeVisible();
  await expect(edge.locator('svg[data-brushable="false"]')).toHaveCount(1);
  // A drag on it changes nothing: no override request was issued for an edge widget.
  const box = await edge.locator('svg').boundingBox();
  await page.mouse.move(box!.x + box!.width * 0.6, box!.y + box!.height / 2);
  await page.mouse.down();
  await page.mouse.move(box!.x + box!.width * 0.7, box!.y + box!.height / 2, { steps: 4 });
  await page.mouse.up();
  await page.waitForTimeout(300);
  expect(stubbed.dataRequests.every((r) => !r.windows)).toBeTruthy();
  await expect(edge.locator('.wg-range')).toHaveCount(0);
});

test('Copy link carries the range and opening it zooms the widget; a bad range is refused with a notice', async ({ page, context }) => {
  const stubbed = await stubApi(page);
  await signIn(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  await openRoom(page, stubbed);
  await brush(page, 'w-5xx');
  await expect(card(page, 'w-5xx').locator('.wg-range')).toBeVisible();
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.locator('[data-widget-menu="w-5xx"]').click();
  await page.getByRole('menuitem', { name: 'Copy link' }).click();
  const link = await page.evaluate(() => navigator.clipboard.readText());
  expect(link).toMatch(/&widget=w-5xx&from=.+&to=.+/);

  const fresh = await context.newPage();
  const stub2 = await stubApi(fresh);
  await signIn(fresh);
  await fresh.setViewportSize({ width: 1440, height: 900 });
  await fresh.goto(link.replace(/^https?:\/\/[^/]+/, ''));
  await expect(card(fresh, 'w-5xx').locator('.wg-range')).toBeVisible();
  await expect.poll(() => stub2.dataRequests.some((r) => r.windows?.['w-5xx'])).toBeTruthy();

  await fresh.goto(`${ROOM}&widget=w-5xx&from=2026-01-01T00:00:00Z&to=2025-01-01T00:00:00Z`);
  await expect(fresh.getByText(/Linked range rejected/)).toBeVisible();
});
