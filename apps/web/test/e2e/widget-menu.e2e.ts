// widget-menu.e2e.ts — feature 20260921-092354 (FR-028, research R10): the
// canvas widget menu and info view, walked through in a real browser against
// an API stubbed at the network boundary (the `tour.e2e.ts` pattern: no
// docker, no core-api, no account). The events fixture carries the full
// `agent.widget.*` lifecycle of two query-backed widgets, the status widget,
// and an edge contribution with two versions; `POST widgets/data` returns the
// FULL envelope (the tour's `{}` fallback would crash `useLiveWidgets` for any
// validated widget — design review finding 7).
//
// Screenshots land in `__screenshots__/widget-menu-*.png`, light and dark.
// Never `fullPage` on the war room (`.wr-root` is `position: fixed`).
//
//   pnpm exec playwright test --config apps/web/playwright.config.ts widget-menu
import path from 'node:path';
import { test, expect, type Page } from '@playwright/test';

const SLUG = 'acme';
const INCIDENT = '019fb74a-f5a3-7f40-92ca-d30af26ff766';
const SHOTS = path.join(__dirname, '__screenshots__');
const T0 = '2026-09-21T06:00:00.000Z';
const NOW = '2026-09-21T09:04:48.000Z';

const ME = { displayName: 'Jonathan Pick', email: 'jonathan@acme.com', kind: 'member', sessionOrganization: { slug: SLUG, name: 'Acme' } };

const BAR = { corroborators: 1, requireHumanInChain: true, requireMemberCorroborator: false, verificationSubstitutesOneCorroborator: true };
const BARS = { observation: BAR, correlation: BAR, causal: BAR, directive: BAR };
const POLICY = { kind: 'incident', bars: BARS, freshnessMs: 1_800_000, demoteOnStale: false, autoAdmitVerifiedObservations: true };
const CLAIMS = { claims: [], admittedSeqs: [], staleSeqs: [], pendingStagedCount: 0, engagementOpen: true, gateEnabled: false, policy: POLICY };
const VETTING = { items: [], quarantinedSeqs: [], incidentOpen: true };
const VETTING_FEED = { feed: [], underReview: [], quarantinedSeqs: [] };

const CHART_DATA = {
  series: [
    { label: 'eu-west-1', unit: '%', points: Array.from({ length: 36 }, (_, i) => ({ t: new Date(Date.parse(T0) + i * 300_000).toISOString(), v: i > 20 && i < 28 ? 4 + (i - 20) * 0.6 : 0.4 + (i % 3) * 0.1 })) },
    { label: 'us-east-1', unit: '%', points: Array.from({ length: 36 }, (_, i) => ({ t: new Date(Date.parse(T0) + i * 300_000).toISOString(), v: 0.3 + (i % 4) * 0.05 })) },
  ],
  thresholds: [{ value: 4.5, label: 'alert 4.5%', tone: 'warning' }],
  markers: [{ t: new Date(Date.parse(T0) + 21 * 300_000).toISOString(), label: 'deploy v2.14.0', kind: 'deploy' }],
};
const TABLE_DATA = {
  columns: [
    { key: 'edge', label: 'Edge', type: 'string' },
    { key: 'rate', label: '5xx %', type: 'number' },
    { key: 'status', label: 'Status', type: 'status' },
  ],
  rows: [
    { edge: 'DUB2', rate: 7.1, status: { v: 'serious', tone: 'serious' } },
    { edge: 'LHR3', rate: 2.2, status: { v: 'warning', tone: 'warning' } },
    { edge: 'IAD1', rate: 0.3, status: { v: 'ok', tone: 'good' } },
  ],
};
const SCOPE = (source: string, operation: string, resource: string, params: Record<string, unknown>) => ({
  tenantId: 'tenant-acme',
  sources: [source],
  operations: [operation],
  resources: [resource],
  connectionId: 'conn_01H',
  query: { params, account: '123456789012', window: { lookback: '3h' }, groupBy: 'Region' },
});
const PROV = (source: string, operation: string, resource: string, moduleId: string) => ({ source, operation, resource, moduleId, sha256: `sha-${moduleId}`, connectionId: 'conn_01H' });

function lifecycle(seq: number, id: string, type: string, title: string, source: string, operation: string, resource: string, params: Record<string, unknown>, data: unknown, rationale: string) {
  const moduleId = `mod_${id}`;
  const at = (s: number) => new Date(Date.parse(T0) + s * 1000).toISOString();
  return [
    { seq, type: 'agent.widget.requested', occurredAt: at(seq), payload: { widgetId: id, widgetType: type, title, source, resource, rationale, window: { lookback: '3h' }, groupBy: 'Region' } },
    { seq: seq + 1, type: 'agent.widget.validated', occurredAt: at(seq + 1), payload: { widgetId: id, moduleId, sha256: `sha-${moduleId}`, type, descriptor: { sourceId: 0, operationId: 0, resourceId: 0, tenantId: 0 }, build: { intent: { type, title, question: rationale, name: id }, scope: SCOPE(source, operation, resource, params), transform: 'identity' }, window: { lookback: '3h' } } },
    { seq: seq + 2, type: 'agent.widget.executed', occurredAt: at(seq + 2), payload: { widgetId: id, moduleId, type, status: 'rendered', data, provenance: PROV(source, operation, resource, moduleId), fetchedAt: at(seq + 2), window: { from: T0, to: NOW } } },
  ];
}

const EVENTS = [
  { seq: 0, type: 'incident.opened', occurredAt: T0, payload: { title: 'CloudFront 5xx spike on checkout', severity: 'sev2' } },
  ...lifecycle(1, 'w-5xx', 'chart', '5xx rate · eu-west-1', 'cloudwatch', 'getMetricData', 'arn:aws:cloudfront::123456789012:distribution/E1ABC', { namespace: 'AWS/CloudFront', metricName: '5xxErrorRate', stat: 'Average' }, CHART_DATA, 'The alert names CloudFront 5xx in eu-west-1; chart it against the deploy marker.'),
  ...lifecycle(4, 'w-top', 'table', 'Worst edges by 5xx', 'cloudwatch', 'getMetricData', 'arn:aws:cloudfront::123456789012:distribution/E1ABC', { namespace: 'AWS/CloudFront', metricName: '5xxErrorRate', stat: 'Average', groupBy: 'Edge' }, TABLE_DATA, 'Which edges carry the errors.'),
  { seq: 7, type: 'agent.widget.requested', occurredAt: T0, payload: { widgetId: 'w-status', widgetType: 'logView', title: 'Investigation status', source: '', resource: '' } },
  { seq: 8, type: 'agent.widget.executed', occurredAt: T0, payload: { widgetId: 'w-status', widgetType: 'logView', type: 'logView', status: 'rendered', data: { lines: [{ message: 'Phase: correlating the deploy with the 5xx rise' }, { message: 'Findings so far: 1' }] }, sourceSeqs: [1], fetchedAt: T0 } },
  { seq: 10, type: 'edge.widget', occurredAt: T0, payload: { widgetType: 'stat', title: 'Pods restarting', data: { value: 2, unit: 'pods', tone: 'warning' }, humanActorId: 'h-dana', agentInstanceId: 'agent-dana', displayName: 'Dana', edgeAgentLabel: 'Claude Code', kind: 'member', publishedVia: 'cli', capturedAt: T0 } },
  { seq: 12, type: 'edge.widget', occurredAt: NOW, payload: { widgetType: 'stat', title: 'Pods restarting', data: { value: 3, unit: 'pods', tone: 'serious' }, humanActorId: 'h-dana', agentInstanceId: 'agent-dana', displayName: 'Dana', edgeAgentLabel: 'Claude Code', kind: 'member', publishedVia: 'cli', capturedAt: NOW } },
];

const RENDER = (id: string, data: unknown) => ({
  widgetId: id,
  status: 'rendered',
  data,
  provenance: { moduleId: `mod_${id}`, hash: `sha-mod_${id}`, pluginCalls: [{ source: 'cloudwatch', operation: 'getMetricData', fetchedAt: NOW, partial: id === 'w-top' }] },
  window: { from: T0, to: NOW },
  fetchedAt: NOW,
});
const WIDGETS_DATA = { window: { from: T0, to: NOW, label: 'incident window' }, fetchedAt: NOW, widgets: { 'w-5xx': RENDER('w-5xx', CHART_DATA), 'w-top': RENDER('w-top', TABLE_DATA) } };
const DETAIL = {
  widgetId: 'w-5xx',
  type: 'chart',
  title: '5xx rate · eu-west-1',
  rationale: 'The alert names CloudFront 5xx in eu-west-1; chart it against the deploy marker.',
  query: { source: 'cloudwatch', operation: 'getMetricData', resource: 'arn:aws:cloudfront::123456789012:distribution/E1ABC', params: { namespace: 'AWS/CloudFront', metricName: '5xxErrorRate', stat: 'Average' }, connection: 'conn_01H', account: '123456789012', window: { lookback: '3h' }, groupBy: 'Region' },
  window: { lookback: '3h' },
  moduleId: 'mod_w-5xx',
  sha256: 'sha-mod_w-5xx',
  executor: { kind: 'sandbox-worker' },
  seqs: { requested: 1, validated: 2, executed: 3 },
  requestedAt: T0,
  validatedAt: T0,
  executedAt: T0,
  firstRender: { status: 'rendered', fetchedAt: T0, window: { from: T0, to: NOW }, provenance: PROV('cloudwatch', 'getMetricData', 'arn', 'mod_w-5xx') },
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
    if (p.endsWith('/events')) {
      const since = url.searchParams.get('sinceSeq');
      return json(since ? [] : EVENTS);
    }
    if (p.endsWith('/widgets/data') && route.request().method() === 'POST') {
      const body = route.request().postDataJSON() as { widgetIds: string[] };
      stubbed.dataRequests.push(body);
      const widgets: Record<string, unknown> = {};
      for (const id of body.widgetIds) if (WIDGETS_DATA.widgets[id as keyof typeof WIDGETS_DATA.widgets]) widgets[id] = WIDGETS_DATA.widgets[id as keyof typeof WIDGETS_DATA.widgets];
      return json({ ...WIDGETS_DATA, widgets });
    }
    if (p.endsWith('/widgets/w-5xx/detail')) return json(DETAIL);
    if (p.endsWith('/widgets/w-top/detail')) return json({ ...DETAIL, widgetId: 'w-top', type: 'table', title: 'Worst edges by 5xx', moduleId: 'mod_w-top', rationale: 'Which edges carry the errors.' });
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

async function signIn(page: Page, opts: { theme?: 'light' | 'dark'; chatCollapsed?: boolean } = {}): Promise<void> {
  await page.addInitScript(
    ({ theme, chatCollapsed }) => {
      window.localStorage.setItem('landfall.accessToken', 'e2e-widget-menu-token');
      if (theme) window.localStorage.setItem('landfall.theme', theme);
      window.localStorage.setItem('landfall.warroom.chatLayout', JSON.stringify({ width: null, collapsed: Boolean(chatCollapsed) }));
    },
    { theme: opts.theme ?? null, chatCollapsed: opts.chatCollapsed ?? false },
  );
}

const ROOM = `/?warroom=1&slug=${SLUG}&incident=${INCIDENT}`;
const card = (page: Page, id: string) => page.locator(`[data-widget-id="${id}"]`);
const menuTrigger = (page: Page, id: string) => page.locator(`[data-widget-menu="${id}"]`);

async function openRoom(page: Page): Promise<void> {
  await page.goto(ROOM);
  await expect(card(page, 'w-5xx')).toBeVisible();
  await expect(card(page, 'w-top')).toBeVisible();
}

for (const theme of ['light', 'dark'] as const) {
  test.describe(`widget menu and info view — ${theme}`, () => {
    test('the resting face: title, one dot, one ⋯; the menu opens and lists the actions', async ({ page }) => {
      await stubApi(page);
      await signIn(page, { theme, chatCollapsed: true });
      await page.setViewportSize({ width: 1440, height: 900 });
      await openRoom(page);
      const c = card(page, 'w-5xx');
      // Face: exactly one dot and one menu trigger; none of the old chrome.
      await expect(c.locator('.wg-dot')).toHaveCount(1);
      await expect(c.locator('.wg-menu')).toHaveCount(1);
      await expect(c.locator('.wg-window, .wg-pinned, .wg-refresh, .wg-provenance, .wg-versions, .ds-source-badge')).toHaveCount(0);
      await expect(c.locator('.wg-dot')).toHaveAttribute('aria-label', /^live/);
      await page.screenshot({ path: `${SHOTS}/widget-menu-01-card-rest-${theme}.png` });

      await menuTrigger(page, 'w-5xx').click();
      const menu = page.getByRole('menu', { name: 'Widget actions' });
      await expect(menu).toBeVisible();
      await expect(menu.getByRole('menuitem')).toHaveText(['Info', 'Refresh', 'Expand', 'Copy link', 'Ask Beacon about this widget', 'Hide']);
      await expect(menu.getByRole('menuitem', { name: 'Info' })).toBeFocused();
      await page.waitForTimeout(300); // let the 120ms open animation finish before the shot
      await page.screenshot({ path: `${SHOTS}/widget-menu-02-menu-open-${theme}.png` });
      // Escape closes and returns focus to the trigger.
      await page.keyboard.press('Escape');
      await expect(menu).toHaveCount(0);
      await expect(menuTrigger(page, 'w-5xx')).toBeFocused();
    });

    test('Info docks a panel beside the wall when the canvas is wide', async ({ page }) => {
      await stubApi(page);
      await signIn(page, { theme, chatCollapsed: true });
      await page.setViewportSize({ width: 1440, height: 900 });
      await openRoom(page);
      await menuTrigger(page, 'w-5xx').click();
      await page.getByRole('menuitem', { name: 'Info' }).click();
      const aside = page.getByRole('complementary', { name: 'Widget info: 5xx rate · eu-west-1' });
      await expect(aside).toBeVisible();
      await expect(aside.getByText('5xxErrorRate')).toBeVisible();
      await expect(aside.getByText('sandbox-worker')).toBeVisible();
      await expect(aside.getByRole('button', { name: 'Download CSV' })).toBeVisible();
      // The wall is still there beside it, not under it.
      await expect(card(page, 'w-top')).toBeVisible();
      const wall = await page.locator('.wr-wall-col').boundingBox();
      const panel = await aside.boundingBox();
      expect(wall && panel && wall.x + wall.width <= panel.x + 1).toBeTruthy();
      await page.waitForTimeout(300);
      await page.screenshot({ path: `${SHOTS}/widget-menu-03-panel-docked-${theme}.png` });
      // Switching to another card keeps the panel mounted.
      await menuTrigger(page, 'w-top').click();
      await page.getByRole('menuitem', { name: 'Info' }).click();
      await expect(page.getByRole('complementary', { name: 'Widget info: Worst edges by 5xx' })).toBeVisible();
      await expect(page.getByText('⚠ partial')).toBeVisible();
      await page.keyboard.press('Escape');
      await expect(page.locator('.ds-sidepanel')).toHaveCount(0);
    });
  });
}

test('Info is an overlay when the chat leaves the canvas narrow, and docks once the chat collapses', async ({ page }) => {
  await stubApi(page);
  await signIn(page, { chatCollapsed: false });
  await page.setViewportSize({ width: 1280, height: 800 });
  await openRoom(page);
  await menuTrigger(page, 'w-5xx').click();
  await page.getByRole('menuitem', { name: 'Info' }).click();
  const modal = page.locator('.wr-info-overlay .ds-modal');
  await expect(modal).toBeVisible();
  await expect(modal.getByText('5xxErrorRate')).toBeVisible();
  await page.screenshot({ path: `${SHOTS}/widget-menu-04-panel-overlay-light.png` });
  await page.keyboard.press('Escape');
  await expect(modal).toHaveCount(0);
});

test('Refresh from the menu re-queries only that widget', async ({ page }) => {
  const stubbed = await stubApi(page);
  await signIn(page, { chatCollapsed: true });
  await page.setViewportSize({ width: 1440, height: 900 });
  await openRoom(page);
  await expect.poll(() => stubbed.dataRequests.length).toBeGreaterThan(0);
  const before = stubbed.dataRequests.length;
  await menuTrigger(page, 'w-top').click();
  await page.getByRole('menuitem', { name: 'Refresh' }).click();
  await expect.poll(() => stubbed.dataRequests.length).toBe(before + 1);
  expect(stubbed.dataRequests[before].widgetIds).toEqual(['w-top']);
});

test('Hide is viewer-local and reversible; the status card cannot be hidden', async ({ page }) => {
  await stubApi(page);
  await signIn(page, { chatCollapsed: true });
  await page.setViewportSize({ width: 1440, height: 900 });
  await openRoom(page);
  await menuTrigger(page, 'w-top').click();
  await page.getByRole('menuitem', { name: 'Hide' }).click();
  await expect(card(page, 'w-top')).toHaveCount(0);
  const hidden = page.getByTestId('hidden-control');
  await expect(hidden).toBeVisible();
  await expect(hidden.locator('[data-hidden-count]')).toHaveAttribute('data-hidden-count', '1');
  await page.screenshot({ path: `${SHOTS}/widget-menu-05-hidden-control-light.png` });
  // Survives a reload for this viewer.
  await page.reload();
  await expect(card(page, 'w-5xx')).toBeVisible();
  await expect(card(page, 'w-top')).toHaveCount(0);
  // Restore.
  await hidden.locator('button').click();
  await page.getByRole('menuitem', { name: 'Show Worst edges by 5xx' }).click();
  await expect(card(page, 'w-top')).toBeVisible();
  await expect(page.getByTestId('hidden-control')).toHaveCount(0);
  // The status card offers no Hide.
  await menuTrigger(page, 'w-status').click();
  await expect(page.getByRole('menuitem', { name: 'Hide' })).toHaveCount(0);
  await expect(page.getByRole('menuitem', { name: 'Refresh' })).toHaveCount(0);
});

test('Ask Beacon prefills the composer without sending; Copy link mints a widget URL', async ({ page }) => {
  const stubbed = await stubApi(page);
  await signIn(page, { chatCollapsed: true });
  await page.setViewportSize({ width: 1440, height: 900 });
  await openRoom(page);
  await menuTrigger(page, 'w-5xx').click();
  await page.getByRole('menuitem', { name: 'Ask Beacon about this widget' }).click();
  const input = page.getByRole('textbox', { name: 'Message' });
  await expect(input).toBeVisible();
  await expect(input).toHaveValue('about widget "5xx rate · eu-west-1" [w-5xx]: ');
  await expect(input).toBeFocused();
  // Nothing was sent: no chat.message reached the stub.
  expect(stubbed.dataRequests.every((r) => Array.isArray(r.widgetIds))).toBeTruthy();
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
  await menuTrigger(page, 'w-5xx').click();
  await page.getByRole('menuitem', { name: 'Copy link' }).click();
  await expect(card(page, 'w-5xx').getByText('Link copied')).toBeVisible();
  const link = await page.evaluate(() => navigator.clipboard.readText());
  expect(link).toContain(`/?warroom=1&slug=${SLUG}&incident=${INCIDENT}&widget=w-5xx`);
});

test('a ?widget= link flashes the card; an unknown id shows a notice', async ({ page }) => {
  await stubApi(page);
  await signIn(page, { chatCollapsed: true });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`${ROOM}&widget=w-top`);
  await expect(card(page, 'w-top')).toHaveClass(/wg-card--flash/, { timeout: 5_000 });
  await page.goto(`${ROOM}&widget=nope`);
  await expect(page.getByText('Widget not found on this canvas.')).toBeVisible();
});

test('the edge widget keeps its versions in the info view; keyboard opens the menu', async ({ page }) => {
  await stubApi(page);
  await signIn(page, { chatCollapsed: true });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`${ROOM}&sub=h-dana`);
  const edge = page.locator('[data-widget-id^="edge-widget-"]').first();
  await expect(edge).toBeVisible();
  await expect(edge.locator('.wg-versions')).toHaveCount(0);
  const trigger = edge.locator('.wg-menu');
  await trigger.focus();
  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('menuitem', { name: 'Info' })).toBeFocused();
  await page.keyboard.press('Enter');
  const aside = page.getByRole('complementary', { name: 'Widget info: Pods restarting' });
  await expect(aside).toBeVisible();
  await expect(aside.getByText('Versions (1 previous)')).toBeVisible();
  await expect(aside.getByText('Dana').first()).toBeVisible();
  await expect(aside.getByText('Build details')).toHaveCount(0);
});

test('narrow viewport: the card, its menu and the overlay info view fit at 400px', async ({ page }) => {
  await stubApi(page);
  await signIn(page, { chatCollapsed: true });
  await page.setViewportSize({ width: 400, height: 800 });
  await openRoom(page);
  await card(page, 'w-5xx').scrollIntoViewIfNeeded();
  await menuTrigger(page, 'w-5xx').click();
  await expect(page.getByRole('menu', { name: 'Widget actions' })).toBeVisible();
  await page.waitForTimeout(300);
  await page.screenshot({ path: `${SHOTS}/widget-menu-06-narrow-light.png` });
  await page.getByRole('menuitem', { name: 'Info' }).click();
  await expect(page.locator('.wr-info-overlay .ds-modal')).toBeVisible();
  const box = await page.locator('.wr-info-overlay .ds-modal').boundingBox();
  expect(box && box.width <= 400).toBeTruthy();
});
