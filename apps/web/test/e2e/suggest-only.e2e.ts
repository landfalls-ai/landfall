// suggest-only.e2e.ts — suggest-only remediation and the quiet widget indicator
// (feature 20260903-223324, task T029, SC-001/SC-002).
//
// Follows governance.e2e.ts: the API is stubbed at the network boundary, so it
// needs no database, no account and no password — the real production bundle
// (`vite preview`), real routing, real components, real CSS. What it asserts:
//
//   - the chat carries ONE widget-build line, never a per-widget row
//   - each remediation suggestion is ONE line; no Approve / Not yet / Run now / dry-run
//   - the Remediation widget's footer lists both lanes with the only control
//   - marking one applied externally POSTs the human-only record, the chat
//     gains the "recorded that suggestion #N was applied externally" line, the
//     footer shows who did it and drops that lane's control
//
// Run:  pnpm exec playwright test --config apps/web/playwright.config.ts suggest-only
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

interface Ev { seq: number; type: string; actorType?: string; actorId?: string; occurredAt: string; payload: Record<string, unknown> }

const at = (seq: number) => `2026-09-03T12:${String(10 + seq).padStart(2, '0')}:00.000Z`;
const AGENT = 'diagnosis-agent';
const lines = (...messages: string[]) => ({ lines: messages.map((message) => ({ message })) });

/** A concluded investigation: three widgets, one hypothesis, two track suggestions. */
function timeline(): Ev[] {
  const ev = (seq: number, type: string, payload: Record<string, unknown>, actorType = 'system'): Ev => ({ seq, type, actorType, occurredAt: at(seq), payload });
  return [
    ev(0, 'agent.run.started', { agentInstanceId: AGENT }),
    ev(1, 'agent.finding', { text: '5xx spiked after deploy d-991', resource: 'cloudfront/5xxErrorRate', provenance: { source: 'cloudwatch' } }),
    ev(2, 'agent.widget.requested', { widgetId: 'w-status', widgetType: 'logView', title: 'Investigation status' }),
    ev(3, 'agent.widget.executed', { widgetId: 'w-status', type: 'logView', status: 'rendered', data: lines('Phase: fix suggested', 'Findings so far: 1') }),
    ev(4, 'agent.widget.requested', { widgetId: 'w-errors', widgetType: 'logView', title: 'Origin errors' }),
    ev(5, 'agent.widget.executed', { widgetId: 'w-errors', type: 'logView', status: 'rendered', data: lines('12:07 502 origin-b', '12:08 502 origin-b') }),
    ev(6, 'agent.hypothesis.raised', { statement: 'The 12:05 deploy regressed the origin', confidence: 0.78, evidence: ['cloudfront/5xxErrorRate'] }),
    ev(7, 'remediation.proposed', { remediationId: 'rem-fast', version: 'v7', track: 'fast-stabilization', kind: 'action', actionType: 'rollback-origin', description: 'Roll the origin back to the last known-good release to stop the bleed now.', dryRunPreview: 'origin traffic', blastRadius: 'All origin traffic; ~30s of elevated 5xx during the switchover.', undo: 'Re-deploy the current release once the durable mitigation is ready.', agentInstanceId: AGENT }),
    ev(8, 'remediation.proposed', { remediationId: 'rem-mit', version: 'v8', track: 'production-mitigation', kind: 'action', actionType: 'production-mitigation', description: 'Durably address the root cause: add a pipeline guard so the regression cannot recur.', dryRunPreview: 'ci pipeline', agentInstanceId: AGENT }),
    ev(9, 'agent.widget.requested', { widgetId: 'w-remediation', widgetType: 'logView', title: 'Remediation — fast fix + durable mitigation' }),
    ev(10, 'agent.widget.executed', { widgetId: 'w-remediation', type: 'logView', status: 'rendered', data: lines('## Fast fix', 'Roll the origin back', '## Durable mitigation', 'Add a pipeline guard') }),
    ev(11, 'agent.run.concluded', { agentInstanceId: AGENT }),
  ];
}

interface Stub {
  appended: Array<{ type: string; payload: Record<string, unknown> }>;
}

async function stubApi(page: Page): Promise<Stub> {
  const stub: Stub = { appended: [] };
  const events = timeline();
  await page.route('**/localhost:3001/**', async (route) => {
    const url = new URL(route.request().url());
    const p = url.pathname;
    const method = route.request().method();
    const json = (body: unknown, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });

    if (p === '/me') return json(ME);
    if (p === '/me/organizations') return json([{ slug: SLUG, name: 'Acme' }]);
    if (p.endsWith(`/incidents/${INCIDENT}/state`)) {
      return json({
        incidentId: INCIDENT,
        state: { number: 42, displayId: 'Acme 42', title: 'CloudFront 5xx spike on checkout', severity: 'sev2', status: 'investigating', selfMonitoring: false },
      });
    }
    if (p.endsWith('/events') && method === 'POST') {
      const body = route.request().postDataJSON() as { type: string; payload: Record<string, unknown> };
      const seq = events.length;
      const appended: Ev = { seq, type: body.type, actorType: 'human', actorId: 'h-dana', occurredAt: at(seq), payload: { ...body.payload, displayName: 'Dana Ops' } };
      events.push(appended);
      stub.appended.push({ type: body.type, payload: body.payload });
      return json(appended, 201);
    }
    if (p.endsWith('/events')) {
      const since = Number(url.searchParams.get('sinceSeq') ?? '-1');
      return json(events.filter((e) => e.seq > since));
    }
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
    if (p.endsWith('/demo')) return route.fulfill({ status: 404, body: '' });
    if (p.includes('/oncall/')) return route.fulfill({ status: 404, body: '' });
    if (p.includes('/postmortem')) return route.fulfill({ status: 404, body: '' });
    if (p.includes('/remediation/proposals/') && method === 'POST') {
      // The retired lane: an installed CLI still gets a reason, never a write.
      return json({ error: 'remediation_not_executable', message: 'Landfall suggests remediations but does not approve or run them.' }, 410);
    }
    if (process.env.STUB_DEBUG) console.log('[stub-miss]', method, p);
    return json({});
  });
  return stub;
}

async function signIn(page: Page): Promise<void> {
  await page.addInitScript(() => {
    window.localStorage.setItem('landfall.accessToken', 'e2e-suggest-only-token');
  });
}

const warroomUrl = `/?warroom=1&slug=${SLUG}&incident=${INCIDENT}`;

test.describe('Suggest-only remediation and the quiet widget indicator', () => {
  test.beforeEach(async ({ page }) => {
    page.on('pageerror', (e) => {
      throw e;
    });
  });

  test('the chat has one widget line and one line per suggestion, with no approve or run control', async ({ page }) => {
    await stubApi(page);
    await signIn(page);
    await page.goto(warroomUrl);
    await expect(page.getByText('Acme 42')).toBeVisible();

    // One widget-build indicator; no "building …" or "✦ Added …" rows.
    const indicator = page.getByTestId('widget-build-indicator');
    await expect(indicator).toHaveCount(1);
    await expect(indicator).toContainText('3 widgets added to the canvas');
    await expect(page.locator('.wr-stream').getByText(/Added logView/)).toHaveCount(0);
    await expect(page.locator('.wr-stream').getByText(/^building/)).toHaveCount(0);

    // One suggestion line per lane, pointing at the widget.
    const suggestions = page.locator('.wr-suggestion-line');
    await expect(suggestions).toHaveCount(2);
    await expect(suggestions.nth(0)).toContainText('Beacon');
    await expect(suggestions.nth(0)).toContainText('suggests (fast fix): Roll the origin back');
    await expect(suggestions.nth(1)).toContainText('suggests (durable fix)');

    // Nothing approves or runs, anywhere on the page.
    await expect(page.getByRole('button', { name: /^Approve$|^Not yet$|Run now/ })).toHaveCount(0);
    await expect(page.getByText(/dry-run/)).toHaveCount(0);
    await expect(page.getByText(/needs (human )?approval/)).toHaveCount(0);

    // The Remediation widget's footer lists both lanes with the only control.
    const card = page.locator('[data-widget-id="w-remediation"]');
    await expect(card).toBeVisible();
    const footer = card.getByTestId('remediation-footer');
    await expect(footer).toContainText('fast fix');
    await expect(footer).toContainText('durable fix');
    await expect(footer).toContainText('Blast radius: All origin traffic');
    await expect(footer.getByRole('button', { name: 'Mark applied externally' })).toHaveCount(2);
    await page.screenshot({ path: `${SHOTS}/12-suggest-only-room.png` });
  });

  test('the indicator\'s show button flashes the newest card', async ({ page }) => {
    await stubApi(page);
    await signIn(page);
    await page.goto(warroomUrl);
    await page.getByTestId('widget-build-indicator').getByRole('button', { name: 'show' }).click();
    await expect(page.locator('[data-widget-id="w-remediation"].wg-card--flash')).toBeVisible();
  });

  test('marking a suggestion applied externally records it, updates the chat and the footer', async ({ page }) => {
    const stub = await stubApi(page);
    await signIn(page);
    page.on('dialog', (d) => d.accept('rolled back from the deploy console'));
    await page.goto(warroomUrl);
    const footer = page.locator('[data-widget-id="w-remediation"]').getByTestId('remediation-footer');
    await footer.getByRole('button', { name: 'Mark applied externally' }).first().click();

    await expect.poll(() => stub.appended.length).toBe(1);
    expect(stub.appended[0]).toMatchObject({
      type: 'remediation.applied-externally',
      payload: { sourceSeq: 7, remediationId: 'rem-fast', note: 'rolled back from the deploy console' },
    });

    // The refetched timeline: the record is a chat line, the footer names who
    // applied it and offers the control only for the remaining lane.
    await expect(page.locator('.wr-stream').getByText(/recorded that suggestion #7 was applied externally/)).toBeVisible();
    await expect(footer).toContainText('applied externally by Dana Ops');
    await expect(footer.getByRole('button', { name: 'Mark applied externally' })).toHaveCount(1);
    await expect(page.locator('.wr-suggestion-line').nth(0)).toContainText('applied externally by Dana Ops');
    await page.screenshot({ path: `${SHOTS}/13-suggest-applied.png` });
  });
});
