// widget-security-types.e2e.ts — feature 20260921-140000 (T030): the audit-trail and
// topology cards on a real canvas, the containment cross-highlight a multi-entity card
// needs, and the Info view's data table for both. Stubbed at the network boundary like
// the other widget walkthroughs.
//
//   pnpm exec playwright test --config apps/web/playwright.config.ts widget-security-types
import path from 'node:path';
import { test, expect, type Page } from '@playwright/test';

const SLUG = 'acme';
const INCIDENT = '019fb74a-f5a3-7f40-92ca-d30af26ff766';
const SHOTS = path.join(__dirname, '__screenshots__');
const NOW_MS = Date.now() - 60_000;
const T0 = new Date(NOW_MS - 3 * 3600_000).toISOString();
const NOW = new Date(NOW_MS).toISOString();

const DIST_KEY = 'cloudfront_distribution:E123ABC';
const CHECKOUT_KEY = 'service:checkout';

const ME = { displayName: 'Jonathan Pick', email: 'jonathan@acme.com', kind: 'member', sessionOrganization: { slug: SLUG, name: 'Acme' } };
const BAR = { corroborators: 1, requireHumanInChain: true, requireMemberCorroborator: false, verificationSubstitutesOneCorroborator: true };
const BARS = { observation: BAR, correlation: BAR, causal: BAR, directive: BAR };
const POLICY = { kind: 'incident', bars: BARS, freshnessMs: 1_800_000, demoteOnStale: false, autoAdmitVerifiedObservations: true };
const CLAIMS = { claims: [], admittedSeqs: [], staleSeqs: [], pendingStagedCount: 0, engagementOpen: true, gateEnabled: false, policy: POLICY };
const VETTING = { items: [], quarantinedSeqs: [], incidentOpen: true };

/** An audit trail whose targets include the distribution a sibling card is also about. */
const EVENTS_DATA = {
  window: { from: T0, to: NOW },
  events: [
    {
      t: new Date(NOW_MS - 600_000).toISOString(),
      actor: { kind: 'role', id: 'deploy-ci', label: 'deploy-ci' },
      action: 'UpdateDistribution',
      target: { kind: 'cloudfront_distribution', id: 'E123ABC' },
      outcome: 'success',
      sourceIp: '203.0.113.42',
    },
    {
      t: new Date(NOW_MS - 900_000).toISOString(),
      actor: { kind: 'role', id: 'deploy-ci', label: 'deploy-ci' },
      action: 'CreateInvalidation',
      target: { kind: 'cloudfront_distribution', id: 'E123ABC' },
      outcome: 'success',
    },
    {
      t: new Date(NOW_MS - 1_500_000).toISOString(),
      actor: { kind: 'user', id: 'AIDAEXAMPLE', label: 'sam' },
      action: 'PutBucketPolicy',
      target: { kind: 'bucket', id: 'checkout-assets' },
      outcome: 'denied',
      errorCode: 'AccessDenied',
    },
  ],
};

/** A topology whose focus is the checkout service, with one inferred link. */
const GRAPH_DATA = {
  focus: 'checkout',
  nodes: [
    { id: 'checkout', label: 'checkout', entity: { kind: 'service', id: 'checkout' }, tone: 'critical', trust: 'confirmed' },
    { id: 'orders', label: 'orders', entity: { kind: 'database', id: 'orders' }, tone: 'warning', trust: 'confirmed' },
    { id: 'pricing', label: 'pricing', entity: { kind: 'service', id: 'pricing' }, trust: 'inferred' },
  ],
  edges: [
    { from: 'checkout', to: 'orders', kind: 'depends_on', trust: 'confirmed', tone: 'critical' },
    { from: 'checkout', to: 'pricing', kind: 'depends_on', trust: 'inferred' },
  ],
  omitted: 4,
  legend: 'Dashed links were inferred from architecture documents and have not been confirmed.',
};

const CHART_DATA = {
  series: [{ label: '5xx', unit: '%', points: Array.from({ length: 12 }, (_, i) => ({ t: new Date(Date.parse(T0) + i * 900_000).toISOString(), v: 1 + (i % 4) * 0.4 })) }],
  window: { from: T0, to: NOW },
};

function lifecycle(seq: number, id: string, type: string, title: string, data: unknown, entity: { kind: string; id: string } | null) {
  const moduleId = `mod_${id}`;
  const provenance = { source: type === 'graph' ? 'landfall' : 'cloudwatch', operation: type === 'graph' ? 'architecture-map' : 'lookupEvents', resource: id, moduleId, sha256: 's', ...(entity ? { entity } : {}) };
  return [
    { seq, type: 'agent.widget.requested', occurredAt: T0, payload: { widgetId: id, widgetType: type, title, source: provenance.source, resource: id, rationale: 'r' } },
    {
      seq: seq + 1,
      type: 'agent.widget.validated',
      occurredAt: T0,
      payload: { widgetId: id, moduleId, sha256: 's', type, title, descriptor: { sourceId: 0, operationId: 0, resourceId: 0, tenantId: 0 }, ...(entity ? { entity, entityKey: `${entity.kind}:${entity.id}` } : {}) },
    },
    { seq: seq + 2, type: 'agent.widget.executed', occurredAt: T0, payload: { widgetId: id, moduleId, type, status: 'rendered', data, provenance, fetchedAt: T0 } },
  ];
}

const EVENTS = [
  { seq: 0, type: 'incident.opened', occurredAt: T0, payload: { title: 'CloudFront 5xx spike on checkout', severity: 'sev2' } },
  ...lifecycle(1, 'w-5xx', 'chart', '5xx rate', CHART_DATA, { kind: 'cloudfront_distribution', id: 'E123ABC' }),
  ...lifecycle(4, 'w-trail', 'events', 'Control-plane changes', EVENTS_DATA, null),
  ...lifecycle(7, 'w-topo', 'graph', 'What checkout depends on', GRAPH_DATA, { kind: 'service', id: 'checkout' }),
];

async function stubApi(page: Page): Promise<void> {
  await page.route('**/localhost:3001/**', async (route) => {
    const url = new URL(route.request().url());
    const p = url.pathname;
    const json = (body: unknown) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
    if (p === '/me') return json(ME);
    if (p === '/me/organizations') return json([{ slug: SLUG, name: 'Acme', role: 'owner' }]);
    if (p.endsWith('/resources')) return json({ entity: { kind: 'service', id: 'checkout' }, key: CHECKOUT_KEY, architecture: null, triggered: [], widgets: [], totals: { triggered: 0, widgets: 0 } });
    if (p.endsWith(`/incidents/${INCIDENT}/state`)) {
      return json({ incidentId: INCIDENT, state: { number: 42, displayId: 'Acme 42', title: 'CloudFront 5xx spike on checkout', severity: 'sev2', status: 'investigating', selfMonitoring: false, openedAt: T0 } });
    }
    if (p.endsWith('/events')) return json(url.searchParams.get('sinceSeq') ? [] : EVENTS);
    if (p.endsWith('/widgets/data') && route.request().method() === 'POST') {
      const body = route.request().postDataJSON() as { widgetIds: string[] };
      const widgets: Record<string, unknown> = {};
      for (const id of body.widgetIds) {
        const data = id === 'w-trail' ? EVENTS_DATA : id === 'w-topo' ? GRAPH_DATA : CHART_DATA;
        widgets[id] = { widgetId: id, status: 'rendered', data, provenance: { moduleId: `mod_${id}`, hash: 'h', pluginCalls: [] }, fetchedAt: NOW };
      }
      return json({ window: { from: T0, to: NOW, label: 'incident window' }, fetchedAt: NOW, widgets });
    }
    if (/\/widgets\/[^/]+\/detail$/.test(p)) {
      const id = p.split('/').slice(-2)[0];
      const type = id === 'w-trail' ? 'events' : id === 'w-topo' ? 'graph' : 'chart';
      return json({ widgetId: id, type, title: id, executor: { kind: 'inprocess' }, seqs: {}, query: { source: 'cloudwatch', operation: 'lookupEvents', resource: id } });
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
    if (p.endsWith('/vetting/feed')) return json({ feed: [], underReview: [], quarantinedSeqs: [] });
    if (p.endsWith('/vetting/paths')) return json([]);
    if (p.endsWith('/demo')) return route.fulfill({ status: 404, body: '' });
    if (p.includes('/oncall/')) return route.fulfill({ status: 404, body: '' });
    // Business impact is off for this org: the route does not exist (the panel reads a 404 as "feature off").
    if (p.endsWith('/business-impact')) return route.fulfill({ status: 404, body: '' });
    if (p.includes('/postmortem')) return route.fulfill({ status: 404, body: '' });
    return json({});
  });
}

async function signIn(page: Page, theme?: 'light' | 'dark'): Promise<void> {
  await page.addInitScript(
    ({ theme }) => {
      window.localStorage.setItem('landfall.accessToken', 'e2e-security-types-token');
      if (theme) window.localStorage.setItem('landfall.theme', theme);
      window.localStorage.setItem('landfall.warroom.chatLayout', JSON.stringify({ width: null, collapsed: true }));
    },
    { theme: theme ?? null },
  );
}

const ROOM = `/?warroom=1&slug=${SLUG}&incident=${INCIDENT}`;
const card = (page: Page, id: string) => page.locator(`[data-widget-id="${id}"]`);
const menuTrigger = (page: Page, id: string) => page.locator(`[data-widget-menu="${id}"]`);

for (const theme of ['light', 'dark'] as const) {
  test(`the audit card names actor, action, target and outcome — ${theme}`, async ({ page }) => {
    await stubApi(page);
    await signIn(page, theme);
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(ROOM);
    const trail = card(page, 'w-trail');
    await expect(trail).toBeVisible();

    await expect(trail.getByText('UpdateDistribution')).toBeVisible();
    await expect(trail.getByText('deploy-ci').first()).toBeVisible();
    await expect(trail.getByText('AccessDenied')).toBeVisible();
    await expect(trail.getByText('203.0.113.42')).toBeVisible();
    // The actor who appears exactly once is marked, and the wording is about THIS
    // window rather than a claim about the actor's history.
    await expect(trail.getByText('only appearance in this window')).toBeVisible();

    await trail.screenshot({ path: path.join(SHOTS, `widget-security-01-events-${theme}.png`) });
  });

  test(`the topology card draws the graph and distinguishes an inferred link — ${theme}`, async ({ page }) => {
    await stubApi(page);
    await signIn(page, theme);
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(ROOM);
    const topo = card(page, 'w-topo');
    await expect(topo).toBeVisible();

    // Three nodes, two links, and the inferred one is visibly different.
    await expect(topo.locator('svg circle')).toHaveCount(3);
    await expect(topo.locator('svg line')).toHaveCount(2);
    await expect(topo.locator('svg line[data-trust="inferred"]')).toHaveCount(1);
    await expect(topo.getByText(/inferred from architecture documents/)).toHaveCount(1);
    // It states what it is not showing rather than truncating silently.
    await expect(topo.getByText(/4 more not shown/)).toBeVisible();

    await topo.screenshot({ path: path.join(SHOTS, `widget-security-02-graph-${theme}.png`) });
  });
}

test('a card holding many entities stays bright when one of them is hovered', async ({ page }) => {
  await stubApi(page);
  await signIn(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(ROOM);
  await expect(card(page, 'w-trail')).toBeVisible();

  // The audit card is about no single entity, but its events TARGET the distribution
  // the chart card is about. Phase 3's rule (this card's one entity equals the hovered
  // one) would have dimmed it; the containment rule keeps it bright.
  await expect(card(page, 'w-trail')).toHaveAttribute('data-entities', new RegExp(DIST_KEY.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));

  const chip = card(page, 'w-5xx').locator('[data-entity-key]').first();
  const chipCount = await chip.count();
  if (chipCount) {
    await chip.hover();
    await expect(card(page, 'w-trail')).not.toHaveClass(/wg-card--dimmed/);
  }

  // The topology card holds checkout, orders and pricing.
  const entities = (await card(page, 'w-topo').getAttribute('data-entities')) ?? '';
  expect(entities).toContain(CHECKOUT_KEY);
  expect(entities).toContain('database:orders');
});

test('the Info view shows both new types as real columns, not one JSON blob', async ({ page }) => {
  await stubApi(page);
  await signIn(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(ROOM);
  await expect(card(page, 'w-trail')).toBeVisible();

  await menuTrigger(page, 'w-trail').click();
  await page.getByRole('menuitem', { name: 'Info' }).click();
  const aside = page.getByRole('complementary', { name: /Widget info/ });
  await expect(aside).toBeVisible();
  // Real column headers from the flatten arm. Before it had one, every row of both
  // new types rendered as a single opaque `json` cell here and in the CSV export.
  await expect(aside.getByText('actorKind', { exact: false }).first()).toBeVisible();
  await expect(aside.getByText('outcome', { exact: false }).first()).toBeVisible();
  await expect(aside.getByRole('button', { name: 'Download CSV' })).toBeVisible();
});

test('narrow viewport: both cards fit at 400px', async ({ page }) => {
  await stubApi(page);
  await signIn(page);
  await page.setViewportSize({ width: 400, height: 900 });
  await page.goto(ROOM);
  await expect(card(page, 'w-trail')).toBeVisible();
  await expect(card(page, 'w-topo')).toBeVisible();

  for (const id of ['w-trail', 'w-topo']) {
    const box = await card(page, id).boundingBox();
    expect(box).not.toBeNull();
    if (box) expect(box.width).toBeLessThanOrEqual(400);
  }
  await page.screenshot({ path: path.join(SHOTS, 'widget-security-03-narrow.png'), fullPage: false });
});
