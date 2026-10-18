// alert-recovery.e2e.ts — alert dedup and recovery (feature 20260904-090804,
// task T014). Stubbed API at the network boundary (as governance.e2e.ts), real
// `vite preview` bundle. A room whose timeline holds a trigger, two provider
// repeats and a recovery shows the three system lines in chat, and the Status
// page shows the recovery line under the status plus the recovery in the feed.
//
// Run:  pnpm exec playwright test --config apps/web/playwright.config.ts alert-recovery
import { test, expect, type Page } from '@playwright/test';
import { view } from '../../../../libs/warroom-ui/src/governance/fixtures';

const SLUG = 'acme';
const INCIDENT = '019fb74a-f5a3-7f40-92ca-d30af26ff766';
const ME = { displayName: 'Dana Ops', email: 'dana@acme.com', kind: 'member', sessionOrganization: { slug: SLUG, name: 'Acme' } };
const REF = { system: 'datadog', id: 'datadog:alert:42', deliveryId: 'evt-1', url: 'https://app.datadoghq.com/monitors/42' };
const at = (m: number) => `2026-09-04T09:${String(m).padStart(2, '0')}:00.000Z`;

function timeline() {
  const ev = (seq: number, type: string, payload: Record<string, unknown>, actorType = 'system') => ({ seq, type, actorType, occurredAt: at(40 + seq), payload });
  return [
    ev(0, 'incident.triggered', { source: 'datadog', title: '[checkout] p99 latency above 2s', entity: { kind: 'service', id: 'checkout' }, rawSummary: 'p99 crossed 2s', ingest: 'token', externalRef: REF }),
    ev(1, 'severity.proposed', { severity: 'sev2', basis: 'datadog priority=P2' }),
    ev(2, 'trigger.repeated', { source: 'datadog', externalRef: { ...REF, deliveryId: 'evt-2' }, occurredAt: at(46), message: 'p99 still above 2s', kind: 'repeat', state: 'error' }),
    ev(3, 'trigger.repeated', { source: 'datadog', externalRef: { ...REF, deliveryId: 'evt-3' }, occurredAt: at(51), message: 'p99 still above 2s', kind: 'repeat', state: 'error' }),
    ev(4, 'trigger.recovered', { source: 'datadog', externalRef: { ...REF, deliveryId: 'evt-4' }, occurredAt: at(55), message: 'p99 back under 2s', state: 'success' }),
  ];
}

async function stubApi(page: Page): Promise<void> {
  const events = timeline();
  await page.route('**/localhost:3001/**', async (route) => {
    const p = new URL(route.request().url()).pathname;
    const json = (body: unknown, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
    if (p === '/me') return json(ME);
    if (p === '/me/organizations') return json([{ slug: SLUG, name: 'Acme', role: 'owner' }]);
    if (p.endsWith(`/incidents/${INCIDENT}/state`)) return json({ incidentId: INCIDENT, state: { number: 42, displayId: 'Acme 42', title: '[checkout] p99 latency above 2s', severity: 'sev2', status: 'open', selfMonitoring: false } });
    if (p.endsWith('/events')) return json(events);
    if (p.endsWith('/governance')) return json(view);
    if (p.endsWith('/vetting/attention')) return json({ participant: { displayName: 'Dana Ops', kind: 'member' }, votesAwaited: [], flaggedOwnContext: [], expiringClaims: [], counts: { votesAwaited: 0, flaggedOwnContext: 0, expiringClaims: 0, total: 0 }, incidentOpen: true });
    if (p.endsWith('/incidents')) return json({ items: [], nextCursor: null });
    if (p.endsWith('/claims')) return json({ claims: [], admittedSeqs: [], staleSeqs: [], pendingStagedCount: 0, engagementOpen: true, gateEnabled: true });
    if (p.endsWith('/widgets')) return json([]);
    if (p.endsWith('/presence')) return json([]);
    if (p.endsWith('/summary')) return json({ items: [] });
    if (p.endsWith('/vetting')) return json({ items: [], quarantinedSeqs: [], incidentOpen: true });
    if (p.endsWith('/vetting/feed')) return json({ feed: [], underReview: [], quarantinedSeqs: [] });
    if (p.endsWith('/vetting/paths')) return json([]);
    if (p.endsWith('/comms')) return json({ drafts: [], sent: [] });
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
    window.localStorage.setItem('landfall.accessToken', 'e2e-alert-recovery-token');
  });
}

test.describe('Alert dedup and recovery — repeats and a recovery on one room', () => {
  test.beforeEach(async ({ page }) => {
    page.on('pageerror', (e) => {
      throw e;
    });
  });

  test('the chat shows two repeat lines and one recovery line, and no second incident', async ({ page }) => {
    await stubApi(page);
    await signIn(page);
    await page.goto(`/?warroom=1&slug=${SLUG}&incident=${INCIDENT}`);
    await expect(page.getByText('Acme 42')).toBeVisible();
    const stream = page.locator('.wr-stream');
    await expect(stream.getByText(/Datadog notified again/)).toHaveCount(2);
    await expect(stream.getByText(/Datadog reports the alert recovered/)).toHaveCount(1);
    await expect(stream.getByText(/room still open until a human resolves it/)).toBeVisible();
    await expect(page.getByRole('button', { name: /^Resolve$/ })).toBeVisible(); // still a human decision
  });

  // specs/20261018-ui-overhaul (T043): the Status tab merged into Comms; the recovery line is a notice at
  // the top of the canvas, and an old ?status=1 link lands on Comms' Sent view.
  test('the canvas shows the recovery as a notice at its top, and an old Status link lands on Comms', async ({ page }) => {
    await stubApi(page);
    await signIn(page);
    await page.goto(`/?warroom=1&slug=${SLUG}&incident=${INCIDENT}`);
    await expect(page.getByTestId('alert-recovered-line')).toContainText('Datadog reports the alert recovered');
    await expect(page.getByTestId('alert-recovered-line')).toContainText('The room is still open.');
    await page.goto(`/?status=1&slug=${SLUG}&incident=${INCIDENT}`);
    await expect(page.getByTestId('comms-view-sent')).toBeVisible();
  });
});
