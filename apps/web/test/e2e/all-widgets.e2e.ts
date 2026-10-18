// all-widgets.e2e.ts — every canvas widget type renders on the investigation
// canvas, and the query-backed ones refresh live.
//
// Why this exists: nothing asserted that the seven widget types the catalog
// advertises (stat, chart, table, logView, timeline, geo/world map,
// codeFinding) actually RENDER their body. A live run on app.landfalls.ai found
// the world map missing from a stale client and a "1 failed" widget with no
// coverage catching it, and the WidgetCard body switch silently falls through
// to "Unknown widget type: <type>" for any type it does not handle — a
// regression a typecheck cannot see. This drives the real `vite preview` bundle
// with a stubbed API (same boundary as governance.e2e.ts / alert-recovery.e2e.ts),
// seeds one widget of every type onto the timeline via the agent.widget.*
// lifecycle the diagnosis agent itself uses, and asserts each card renders by
// its own `data-widget-type` — never the fallback.
//
// The live-refresh half proves the polling the product leans on: a query-backed
// widget (one with a moduleId) is refreshed by useLiveWidgets through
// POST /widgets/data on the viewer's interval; the stub returns an incrementing
// value each call, and the test asserts the rendered number changes.
//
// Run:  pnpm exec playwright test --config apps/web/playwright.config.ts all-widgets
import { test, expect, type Page } from '@playwright/test';
import { view as governanceView } from '../../../../libs/warroom-ui/src/governance/fixtures';

const SLUG = 'acme';
const INCIDENT = '019fb74a-f5a3-7f40-92ca-d30af26ff700';
const ME = { displayName: 'Dana Ops', email: 'dana@acme.com', kind: 'member', sessionOrganization: { slug: SLUG, name: 'Acme' } };
const at = (m: number) => `2026-09-04T10:${String(m).padStart(2, '0')}:00.000Z`;

// One widget of every renderable type, seeded through the agent.widget.*
// lifecycle projectWidgets folds. A `moduleId` on the `validated` event is what
// marks a widget query-backed (live-refreshed); stat + chart carry one so the
// refresh half has something in the cycle, the rest are data-only snapshots.
const WIDGETS: Array<{ id: string; type: string; title: string; moduleId?: string; data: Record<string, unknown> }> = [
  { id: 'w-stat', type: 'stat', title: 'ORIGIN 5XX RATE NOW', moduleId: 'mod-stat', data: { value: 7.71, unit: '%', decimals: 2, delta: 2.9, trend: 'up', tone: 'critical' } },
  { id: 'w-chart', type: 'chart', title: 'CLOUDFRONT 5XX % VS CACHE HIT', moduleId: 'mod-chart', data: { series: [
    { label: '5xx %', unit: '%', points: [{ t: at(30), v: 2.1 }, { t: at(40), v: 5.4 }, { t: at(50), v: 8.2 }] },
    { label: 'cache hit %', unit: '%', points: [{ t: at(30), v: 90 }, { t: at(40), v: 82 }, { t: at(50), v: 74 }] },
  ] } },
  { id: 'w-table', type: 'table', title: 'TOP ERROR ENDPOINTS', data: {
    columns: [{ key: 'path', label: 'Endpoint', type: 'string' }, { key: 'code', label: 'Status', type: 'status' }, { key: 'count', label: 'Errors', type: 'number' }],
    rows: [{ path: '/api/cart/checkout', code: '502', count: 1841 }, { path: '/api/payment/confirm', code: '503', count: 644 }],
  } },
  { id: 'w-log', type: 'logView', title: 'CHECKOUT ERROR STREAM', data: {
    lines: [{ t: at(50), level: 'error', message: 'FATAL: db pool exhausted (DB_POOL_MAX=0)' }, { t: at(51), level: 'warn', message: 'checkout desiredCount scaled 3 -> 1' }], truncated: true,
  } },
  { id: 'w-timeline', type: 'timeline', title: 'DEPLOYS AND CONFIG CHANGES', data: {
    events: [{ t: at(18), label: 'web-edge deploy', kind: 'deploy' }, { t: at(21), label: 'production.env updated', kind: 'config', correlated: true }],
  } },
  { id: 'w-geo', type: 'geo', title: 'ERROR RATE BY REGION', data: {
    unit: '%', points: [{ place: 'eu-west-1', value: 14.2, tone: 'critical', pulse: true }, { place: 'us-east-1', value: 9.8, tone: 'serious' }, { place: 'ap-southeast-1', value: 0.2, tone: 'good' }],
  } },
  { id: 'w-code', type: 'codeFinding', title: 'SUSPICIOUS CONFIG: DB_POOL_MAX=0', data: {
    codeRef: { owner: 'landfalls-ai', repo: 'landfall', ref: 'dev', path: 'web-edge/production.env', lineStart: 12, lineEnd: 14, permalink: 'https://github.com/landfalls-ai/landfall' },
    snippet: { startLine: 12, lines: ['DB_POOL_MIN=2', 'DB_POOL_MAX=0   # <- exhausts the pool', 'DB_POOL_IDLE_MS=30000'] },
  } },
];

function timeline() {
  const ev = (seq: number, type: string, payload: Record<string, unknown>, actorType = 'system') => ({ seq, type, actorType, occurredAt: at(seq), payload });
  const events: ReturnType<typeof ev>[] = [
    ev(0, 'incident.triggered', { source: 'datadog', title: 'Platform-wide elevated 5xx', entity: { kind: 'service', id: 'web-edge' }, rawSummary: '5xx over threshold', ingest: 'token' }),
    ev(1, 'severity.proposed', { severity: 'sev1', basis: 'datadog priority=P1' }),
  ];
  let seq = 2;
  for (const w of WIDGETS) {
    events.push(ev(seq++, 'agent.widget.requested', { widgetId: w.id, title: w.title, widgetType: w.type, resource: 'demo-aws-cloudwatch' }));
    if (w.moduleId) events.push(ev(seq++, 'agent.widget.validated', { widgetId: w.id, moduleId: w.moduleId, type: w.type }));
    events.push(ev(seq++, 'agent.widget.executed', { widgetId: w.id, type: w.type, status: 'rendered', data: w.data, provenance: { source: 'aws', operation: 'e2e-all-widgets', resource: 'demo-aws-cloudwatch' } }));
  }
  return events;
}

// A monotonically-rising live value per refresh call, so the test can prove the
// rendered stat actually moves between polls rather than sitting frozen.
function makeLiveHandler() {
  let call = 0;
  return () => {
    call += 1;
    const value = 7.71 + call; // 8.71, 9.71, … — visibly different each poll
    const now = new Date().toISOString();
    const widgets: Record<string, unknown> = {
      'w-stat': { widgetId: 'w-stat', type: 'stat', status: 'rendered', fetchedAt: now, data: { value, unit: '%', decimals: 2, delta: value - 4.8, trend: 'up', tone: 'critical' } },
      'w-chart': { widgetId: 'w-chart', type: 'chart', status: 'rendered', fetchedAt: now, data: WIDGETS[1].data },
    };
    return { window: { from: at(0), to: now, label: 'Incident window' }, fetchedAt: now, widgets };
  };
}

async function stubApi(page: Page): Promise<void> {
  const events = timeline();
  const live = makeLiveHandler();
  await page.route('**/localhost:3001/**', async (route) => {
    const req = route.request();
    const p = new URL(req.url()).pathname;
    const json = (body: unknown, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
    if (p === '/me') return json(ME);
    if (p === '/me/organizations') return json([{ slug: SLUG, name: 'Acme', role: 'owner' }]);
    if (p.endsWith(`/incidents/${INCIDENT}/state`)) return json({ incidentId: INCIDENT, state: { number: 7, displayId: 'Acme 7', title: 'Platform-wide elevated 5xx', severity: 'sev1', status: 'open', selfMonitoring: false } });
    if (p.endsWith(`/incidents/${INCIDENT}/events`)) return json(events);
    if (p.endsWith('/widgets/data')) return json(live()); // batched live refresh (POST)
    if (p.endsWith('/incidents')) return json({ items: [], nextCursor: null });
    if (p.endsWith('/widgets')) return json([]);
    if (p.endsWith('/presence')) return json([]);
    if (p.endsWith('/summary')) return json({ items: [] });
    if (p.endsWith('/vetting/attention')) return json({ participant: { displayName: 'Dana Ops', kind: 'member' }, votesAwaited: [], flaggedOwnContext: [], expiringClaims: [], counts: { votesAwaited: 0, flaggedOwnContext: 0, expiringClaims: 0, total: 0 }, incidentOpen: true });
    if (p.endsWith('/claims')) return json({ claims: [], admittedSeqs: [], staleSeqs: [], pendingStagedCount: 0, engagementOpen: true, gateEnabled: true });
    if (p.endsWith('/vetting')) return json({ items: [], quarantinedSeqs: [], incidentOpen: true });
    if (p.endsWith('/vetting/feed')) return json({ feed: [], underReview: [], quarantinedSeqs: [] });
    if (p.endsWith('/vetting/paths')) return json([]);
    if (p.endsWith('/comms')) return json({ drafts: [], sent: [] });
    if (p.endsWith('/governance')) return json(governanceView);
    if (p.endsWith('/demo')) return route.fulfill({ status: 404, body: '' });
    if (p.includes('/oncall/')) return route.fulfill({ status: 404, body: '' });
    // Business impact is off for this org: the route does not exist (the panel reads a 404 as "feature off").
    if (p.endsWith('/business-impact')) return route.fulfill({ status: 404, body: '' });
    if (p.includes('/postmortem')) return route.fulfill({ status: 404, body: '' });
    return json({});
  });
}

async function signIn(page: Page): Promise<void> {
  await page.addInitScript(() => {
    window.localStorage.setItem('landfall.accessToken', 'e2e-all-widgets-token');
  });
}

test.describe('Every canvas widget type renders, and query-backed ones refresh live', () => {
  test.beforeEach(async ({ page }) => {
    page.on('pageerror', (e) => {
      throw e;
    });
  });

  test('all seven widget types render their own body — never the "Unknown widget type" fallback', async ({ page }) => {
    await stubApi(page);
    await signIn(page);
    await page.goto(`/?warroom=1&slug=${SLUG}&incident=${INCIDENT}`);
    await expect(page.getByText('Acme 7')).toBeVisible();

    // Each card carries data-widget-type=<type>; assert one of each renders.
    for (const w of WIDGETS) {
      await expect(page.locator(`[data-widget-type="${w.type}"]`).first()).toBeVisible();
    }
    // The geo body is a real world map, not a text fallback. Its label names the places in trouble
    // (2026-09-21 canvas polish), no longer "world map with N placed points".
    await expect(page.locator('[data-widget-type="geo"] svg[role="img"]').first()).toBeVisible();
    await expect(page.locator('[data-widget-type="geo"] [data-place="eu-west-1"]').first()).toBeVisible();
    // The fallback branch must not appear for any seeded widget.
    await expect(page.getByText(/Unknown widget type:/)).toHaveCount(0);
  });

  test('a query-backed widget updates its value between refresh polls', async ({ page }) => {
    await stubApi(page);
    await signIn(page);
    await page.goto(`/?warroom=1&slug=${SLUG}&incident=${INCIDENT}`);
    const stat = page.locator('[data-widget-type="stat"]').first();
    await expect(stat).toBeVisible();
    // First live poll lands 8.71; a later poll lands a strictly larger value.
    await expect(stat).toContainText('8.71');
    await expect(stat.getByText(/8\.71/)).toHaveCount(0, { timeout: 20_000 });
    await expect(stat).toContainText(/9\.71|10\.71|11\.71/);
  });
});
