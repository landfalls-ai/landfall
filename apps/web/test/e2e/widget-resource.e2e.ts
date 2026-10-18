// widget-resource.e2e.ts — feature 20260921-112107 (FR-012, T019): the entity
// chip in a widget's Info view, the cross-highlight it drives, and the
// organisation's resource page it links to. Stubbed at the network boundary
// like the other widget walkthroughs.
//
//   pnpm exec playwright test --config apps/web/playwright.config.ts widget-resource
import path from 'node:path';
import { test, expect, type Page } from '@playwright/test';

const SLUG = 'acme';
const INCIDENT = '019fb74a-f5a3-7f40-92ca-d30af26ff766';
const SHOTS = path.join(__dirname, '__screenshots__');
const NOW_MS = Date.now() - 60_000;
const T0 = new Date(NOW_MS - 3 * 3600_000).toISOString();
const NOW = new Date(NOW_MS).toISOString();

const DIST = { kind: 'cloudfront_distribution', id: 'E123ABC' };
const LOGS = { kind: 'log_group', id: '/landfall/cloudfront/E123ABC' };
const DIST_KEY = 'cloudfront_distribution:E123ABC';

const ME = { displayName: 'Jonathan Pick', email: 'jonathan@acme.com', kind: 'member', sessionOrganization: { slug: SLUG, name: 'Acme' } };
const BAR = { corroborators: 1, requireHumanInChain: true, requireMemberCorroborator: false, verificationSubstitutesOneCorroborator: true };
const BARS = { observation: BAR, correlation: BAR, causal: BAR, directive: BAR };
const POLICY = { kind: 'incident', bars: BARS, freshnessMs: 1_800_000, demoteOnStale: false, autoAdmitVerifiedObservations: true };
const CLAIMS = { claims: [], admittedSeqs: [], staleSeqs: [], pendingStagedCount: 0, engagementOpen: true, gateEnabled: false, policy: POLICY };
const VETTING = { items: [], quarantinedSeqs: [], incidentOpen: true };
const VETTING_FEED = { feed: [], underReview: [], quarantinedSeqs: [] };

const series = (label: string) => ({
  series: [{ label, unit: '%', points: Array.from({ length: 12 }, (_, i) => ({ t: new Date(Date.parse(T0) + i * 900_000).toISOString(), v: 1 + (i % 4) * 0.4 })) }],
  window: { from: T0, to: NOW },
});

const SCOPE = (resource: string) => ({ tenantId: 'tenant-acme', sources: ['cloudwatch'], operations: ['getMetricStatistics'], resources: [resource], query: { window: { lookback: '3h' } } });
function lifecycle(seq: number, id: string, title: string, resource: string, entity: { kind: string; id: string } | null) {
  const moduleId = `mod_${id}`;
  return [
    { seq, type: 'agent.widget.requested', occurredAt: T0, payload: { widgetId: id, widgetType: 'chart', title, source: 'cloudwatch', resource, rationale: 'r' } },
    { seq: seq + 1, type: 'agent.widget.validated', occurredAt: T0, payload: { widgetId: id, moduleId, sha256: 's', type: 'chart', title, descriptor: { sourceId: 0, operationId: 0, resourceId: 0, tenantId: 0 }, build: { intent: { type: 'chart', title, question: 'r', name: id }, scope: SCOPE(resource), transform: 'identity' }, ...(entity ? { entity, entityKey: `${entity.kind}:${entity.id}` } : {}) } },
    { seq: seq + 2, type: 'agent.widget.executed', occurredAt: T0, payload: { widgetId: id, moduleId, type: 'chart', status: 'rendered', data: series(title), provenance: { source: 'cloudwatch', operation: 'getMetricStatistics', resource, moduleId, sha256: 's', ...(entity ? { entity } : {}) }, fetchedAt: T0, window: { from: T0, to: NOW } } },
  ];
}
const EVENTS = [
  { seq: 0, type: 'incident.opened', occurredAt: T0, payload: { title: 'CloudFront 5xx spike on checkout', severity: 'sev2' } },
  ...lifecycle(1, 'w-5xx', '5xx rate', 'cloudfront/5xxErrorRate', DIST),
  ...lifecycle(4, 'w-edge', 'Edge requests', 'cloudfront/requests', DIST),
  ...lifecycle(7, 'w-logs', 'Origin errors', 'cloudfront/errorlogs', LOGS),
];

const incidentRef = (n: number, id: string, title: string) => ({ id, number: n, displayId: `Acme ${n}`, title, status: 'investigating', severity: 'sev2', createdAt: T0 });
const RESOURCE_PAGE = {
  entity: DIST,
  key: DIST_KEY,
  architecture: { id: 'el1', elementType: 'external_dependency', title: 'CloudFront (checkout)', summary: 'The checkout CDN distribution.', confidence: 'established' },
  triggered: [incidentRef(42, INCIDENT, 'CloudFront 5xx spike on checkout')],
  widgets: [{ incident: incidentRef(41, '019fb74a-0000-7f40-92ca-d30af26ff700', 'Earlier 5xx investigation'), widgets: [{ widgetId: 'w-5xx', title: '5xx rate', type: 'chart', builtAt: T0 }] }],
  totals: { triggered: 1, widgets: 2 },
};

async function stubApi(page: Page): Promise<{ resourceRequests: string[] }> {
  const state = { resourceRequests: [] as string[] };
  await page.route('**/localhost:3001/**', async (route) => {
    const url = new URL(route.request().url());
    const p = url.pathname;
    const json = (body: unknown) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
    if (p === '/me') return json(ME);
    if (p === '/me/organizations') return json([{ slug: SLUG, name: 'Acme' }]);
    if (p.endsWith('/resources')) {
      state.resourceRequests.push(url.searchParams.get('key') ?? '');
      return json(RESOURCE_PAGE);
    }
    if (p.endsWith(`/incidents/${INCIDENT}/state`)) {
      return json({ incidentId: INCIDENT, state: { number: 42, displayId: 'Acme 42', title: 'CloudFront 5xx spike on checkout', severity: 'sev2', status: 'investigating', selfMonitoring: false, openedAt: T0 } });
    }
    if (p.endsWith('/events')) return json(url.searchParams.get('sinceSeq') ? [] : EVENTS);
    if (p.endsWith('/widgets/data') && route.request().method() === 'POST') {
      const body = route.request().postDataJSON() as { widgetIds: string[] };
      const widgets: Record<string, unknown> = {};
      for (const id of body.widgetIds) widgets[id] = { widgetId: id, status: 'rendered', data: series(id), provenance: { moduleId: `mod_${id}`, hash: 'h', pluginCalls: [] }, window: { from: T0, to: NOW }, fetchedAt: NOW };
      return json({ window: { from: T0, to: NOW, label: 'incident window' }, fetchedAt: NOW, widgets });
    }
    if (/\/widgets\/[^/]+\/detail$/.test(p)) {
      const id = p.split('/').slice(-2)[0];
      const entity = id === 'w-logs' ? LOGS : DIST;
      return json({ widgetId: id, type: 'chart', title: id, executor: { kind: 'inprocess' }, seqs: {}, entity, query: { source: 'cloudwatch', operation: 'getMetricStatistics', resource: 'cloudfront/5xxErrorRate' } });
    }
    if (p.endsWith('/metrics')) return json({ totalIncidents: 2, openIncidents: 1, resolvedIncidents: 1, mttaMs: 1000, mttrMs: 2000, bySeverity: {}, byStatus: {} });
    // The Overview home reads its stats and panels from one request.
    if (p.endsWith('/overview')) return json({ metrics: { totalIncidents: 2, openIncidents: 1, resolvedIncidents: 1, mttaMs: 1000, mttrMs: 2000, bySeverity: {}, byStatus: {} }, incidents: [], improvements: [], memory: [], unavailable: [] });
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
  return state;
}

async function signIn(page: Page, theme?: 'light' | 'dark'): Promise<void> {
  await page.addInitScript(
    ({ theme }) => {
      window.localStorage.setItem('landfall.accessToken', 'e2e-resource-token');
      if (theme) window.localStorage.setItem('landfall.theme', theme);
      window.localStorage.setItem('landfall.warroom.chatLayout', JSON.stringify({ width: null, collapsed: true }));
    },
    { theme: theme ?? null },
  );
}

const ROOM = `/?warroom=1&slug=${SLUG}&incident=${INCIDENT}`;
const card = (page: Page, id: string) => page.locator(`[data-widget-id="${id}"]`);

for (const theme of ['light', 'dark'] as const) {
  test(`the info view shows the entity and hovering it dims other entities — ${theme}`, async ({ page }) => {
    await stubApi(page);
    await signIn(page, theme);
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(ROOM);
    await expect(card(page, 'w-5xx')).toBeVisible();

    // Every card carries its entity; two share the distribution, one is a log group.
    await expect(card(page, 'w-5xx')).toHaveAttribute('data-entity', DIST_KEY);
    await expect(card(page, 'w-edge')).toHaveAttribute('data-entity', DIST_KEY);
    await expect(card(page, 'w-logs')).toHaveAttribute('data-entity', 'log_group:/landfall/cloudfront/E123ABC');

    await page.locator('[data-widget-menu="w-5xx"]').click();
    await page.getByRole('menuitem', { name: 'Info' }).click();
    const aside = page.getByRole('complementary', { name: /Widget info/ });
    await expect(aside).toBeVisible();
    const chip = aside.locator(`[data-entity-key="${DIST_KEY}"]`);
    await expect(chip).toBeVisible();
    await expect(chip).toContainText('distribution');
    await expect(chip).toContainText('E123ABC');
    await page.waitForTimeout(250);
    await page.screenshot({ path: `${SHOTS}/widget-resource-01-chip-${theme}.png` });

    // Hover: the log-group card dims, the two distribution cards do not.
    await chip.hover();
    await expect(card(page, 'w-logs')).toHaveClass(/wg-card--dimmed/);
    await expect(card(page, 'w-edge')).not.toHaveClass(/wg-card--dimmed/);
    await expect(card(page, 'w-5xx')).not.toHaveClass(/wg-card--dimmed/);
    await page.waitForTimeout(250);
    await page.screenshot({ path: `${SHOTS}/widget-resource-02-dimmed-${theme}.png` });

    // Leaving restores every card.
    await page.mouse.move(10, 10);
    await expect(card(page, 'w-logs')).not.toHaveClass(/wg-card--dimmed/);
  });
}

test('the chip links to the resource page, which lists the architecture element, both incident sections and the widget link', async ({ page }) => {
  const state = await stubApi(page);
  await signIn(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(ROOM);
  await page.locator('[data-widget-menu="w-5xx"]').click();
  await page.getByRole('menuitem', { name: 'Info' }).click();
  await page.getByRole('complementary', { name: /Widget info/ }).locator(`[data-entity-key="${DIST_KEY}"]`).click();

  await expect(page.locator('[data-resource-key]')).toBeVisible();
  await expect.poll(() => state.resourceRequests).toContain(DIST_KEY);
  expect(page.url()).toContain('tab=resources');
  await expect(page.locator('[data-rp-section="architecture"]')).toContainText('CloudFront (checkout)');
  await expect(page.locator('[data-rp-section="triggered"]')).toContainText('Acme 42');
  const widgets = page.locator('[data-rp-section="widgets"]');
  await expect(widgets).toContainText('Acme 41');
  await expect(widgets.locator('[data-widget="w-5xx"]')).toBeVisible();
  await expect(widgets).toContainText('and 1 more');
  await page.waitForTimeout(250);
  await page.screenshot({ path: `${SHOTS}/widget-resource-03-page-light.png`, fullPage: true });

  // The widget row returns to the war room AT that card: the link carries
  // `&widget=`, which the page consumes (flashing the card) and then strips
  // from the address, exactly as a copied widget link does.
  await expect(widgets.locator('[data-widget="w-5xx"]')).toHaveAttribute('href', /&widget=w-5xx$/);
  await widgets.locator('[data-widget="w-5xx"]').click();
  await expect(page).toHaveURL(/warroom=1/);
  await expect(card(page, 'w-5xx')).toHaveClass(/wg-card--flash/, { timeout: 5_000 });
});

test('a resource page opened without a key explains itself', async ({ page }) => {
  await stubApi(page);
  await signIn(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`/?org=1&slug=${SLUG}&tab=resources`);
  await expect(page.getByText(/Open one from an entity chip/)).toBeVisible();
});
