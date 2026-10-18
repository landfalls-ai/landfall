// suggest-only.e2e.ts — suggest-only remediation and the quiet widget indicator
// (feature 20260903-223324, task T029, SC-001/SC-002).
//
// Follows governance.e2e.ts: the API is stubbed at the network boundary, so it
// needs no database, no account and no password — the real production bundle
// (`vite preview`), real routing, real components, real CSS. What it asserts:
//
//   - the chat carries ONE widget-build line, never a per-widget row
//   - each remediation suggestion is ONE line; no Approve / Not yet / Run now / dry-run
//   - the canvas Suggestions section lists both lanes, each with "Record as applied"
//     (2026-09-28: it replaced the Remediation widget's footer, the only place
//     that control used to exist)
//   - recording one through the inline form (what was done, an optional note)
//     POSTs the human-only record, the chat gains the "Dana recorded “…” as
//     applied outside Landfall" line, the section shows who recorded it and
//     drops that lane's control
//   - a room where only a responder's coding agent suggested something (no
//     Beacon run, no Remediation widget) can record it from the chat row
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

/** No Beacon run at all: one responder's coding agent suggested a fix. */
function agentOnlyTimeline(): Ev[] {
  return [
    { seq: 0, type: 'incident.opened', actorType: 'human', actorId: 'h-dana', occurredAt: at(0), payload: { title: 'CloudFront 5xx spike on checkout' } },
    {
      seq: 1,
      type: 'edge.action.proposed',
      actorType: 'human',
      actorId: 'h-ravi',
      occurredAt: at(1),
      payload: { description: 'Drain the origin-b connection pool', humanActorId: 'h-ravi', agentInstanceId: 'claude-code-1', edgeAgentLabel: 'Claude Code', displayName: 'Ravi IC', kind: 'member' },
    },
  ];
}

async function stubApi(page: Page, events: Ev[] = timeline()): Promise<Stub> {
  const stub: Stub = { appended: [] };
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
    // Business impact is off for this org: the route does not exist (the panel reads a 404 as "feature off").
    if (p.endsWith('/business-impact')) return route.fulfill({ status: 404, body: '' });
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

    // The canvas Suggestions section lists both lanes, each recordable; Beacon's
    // Remediation widget carries no control of its own any more.
    await expect(page.locator('[data-widget-id="w-remediation"]')).toBeVisible();
    await expect(page.locator('[data-widget-id="w-remediation"]').getByRole('button', { name: 'Record as applied' })).toHaveCount(0);
    const section = page.getByTestId('suggestions-card');
    await expect(section).toContainText('fast fix');
    await expect(section).toContainText('durable fix');
    await expect(section).toContainText('Blast radius: All origin traffic');
    await expect(section.getByRole('button', { name: 'Record as applied' })).toHaveCount(2);
    await page.screenshot({ path: `${SHOTS}/12-suggest-only-room.png` });
  });

  test('the indicator\'s show button flashes the newest card', async ({ page }) => {
    await stubApi(page);
    await signIn(page);
    await page.goto(warroomUrl);
    await page.getByTestId('widget-build-indicator').getByRole('button', { name: 'show' }).click();
    await expect(page.locator('[data-widget-id="w-remediation"].wg-card--flash')).toBeVisible();
  });

  test('a chat row\'s "Suggestions" link glows the canvas section', async ({ page }) => {
    await stubApi(page);
    await signIn(page);
    await page.goto(warroomUrl);
    await page.locator('.wr-suggestion-line').first().getByRole('button', { name: 'Suggestions' }).click();
    await expect(page.locator('[data-widget-id="suggestions"].wr-suggestions--flash')).toBeVisible();
  });

  test('recording a suggestion as applied uses the inline form, updates the chat and the section', async ({ page }) => {
    const stub = await stubApi(page);
    await signIn(page);
    // No native dialog is ever raised any more; one would fail this test.
    page.on('dialog', (d) => {
      throw new Error(`unexpected native dialog: ${d.message()}`);
    });
    await page.goto(warroomUrl);
    const section = page.getByTestId('suggestions-card');
    await section.getByRole('button', { name: 'Record as applied' }).first().click();
    const form = section.getByTestId('apply-externally-form');
    // "What was done" is required: an empty submit says why and sends nothing.
    await form.getByRole('button', { name: 'Record' }).click();
    expect(stub.appended).toHaveLength(0);
    await expect(form.getByRole('alert')).toContainText('Say what was done');
    await form.getByLabel('What was done').fill('rolled back from the deploy console');
    await form.getByLabel(/Note/).fill('OPS-1234');
    await form.scrollIntoViewIfNeeded();
    await page.screenshot({ path: `${SHOTS}/13a-apply-form.png` });
    await form.getByRole('button', { name: 'Record' }).click();

    await expect.poll(() => stub.appended.length).toBe(1);
    expect(stub.appended[0]).toMatchObject({
      type: 'remediation.applied-externally',
      payload: { sourceSeq: 7, remediationId: 'rem-fast', action: 'rolled back from the deploy console', note: 'OPS-1234' },
    });

    // The refetched timeline: the record is a chat line naming the suggestion,
    // the section names who recorded it and keeps the control only for the
    // remaining lane, and the form is gone.
    await expect(page.locator('.wr-stream').getByText(/Dana Ops recorded “Roll the origin back to the last known-good release to stop the bleed now\.” as applied/)).toBeVisible();
    await expect(section).toContainText('Applied outside Landfall, recorded by Dana Ops: rolled back from the deploy console (OPS-1234)');
    await expect(section.getByRole('button', { name: 'Record as applied' })).toHaveCount(1);
    await expect(section.getByTestId('apply-externally-form')).toHaveCount(0);
    await expect(page.locator('.wr-suggestion-line').nth(0)).toContainText('Applied outside Landfall, recorded by Dana Ops');
    await page.screenshot({ path: `${SHOTS}/13-suggest-applied.png` });
  });

  test("an agent's suggestion, in a room Beacon never ran in, is recorded from its chat row", async ({ page }) => {
    const stub = await stubApi(page, agentOnlyTimeline());
    await signIn(page);
    await page.goto(warroomUrl);
    await expect(page.locator('[data-widget-id="w-remediation"]')).toHaveCount(0);
    await expect(page.getByTestId('suggestions-card')).toContainText('Drain the origin-b connection pool');
    // The wall has no widgets, but the room is not empty.
    await expect(page.getByText('No widgets yet.')).toBeVisible();
    await expect(page.getByText('Nothing here yet.')).toHaveCount(0);

    const row = page.locator('.wr-suggestion-line').first();
    await expect(row).toContainText('suggests: Drain the origin-b connection pool');
    const control = row.getByRole('button', { name: 'Record as applied' });
    await control.click();
    const form = page.locator('.wr-stream').getByTestId('apply-externally-form');
    // Escape closes the form without recording and hands focus back.
    await expect(form.getByLabel('What was done')).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(form).toHaveCount(0);
    await expect(control).toBeFocused();
    expect(stub.appended).toHaveLength(0);
    await control.click();
    await form.getByLabel('What was done').fill('drained the pool by hand');
    await form.getByRole('button', { name: 'Record' }).click();

    await expect.poll(() => stub.appended.length).toBe(1);
    expect(stub.appended[0]).toMatchObject({
      type: 'remediation.applied-externally',
      payload: { sourceSeq: 1, action: 'drained the pool by hand' },
    });
    expect(stub.appended[0].payload).not.toHaveProperty('remediationId');
    await expect(page.getByTestId('suggestions-card')).toContainText('Applied outside Landfall, recorded by Dana Ops: drained the pool by hand');
    await page.screenshot({ path: `${SHOTS}/14-agent-suggestion-applied.png` });
  });
});
