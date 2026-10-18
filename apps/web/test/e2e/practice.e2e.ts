// practice.e2e.ts: the Demo sandbox, end to end in a real browser
// (specs/20261002-124029-practice-rooms, tasks W5). Stubbed API at the network
// boundary (as governance.e2e.ts), real `vite preview` bundle. The stub keeps
// a little state, shaped exactly as `contracts/rest.md` in that directory: a
// start answers `preparing`, the second read of the run answers `running`.
//
// What it walks: the Incidents tab shows Demo (and the side menu does not);
// the catalog opens with the explanation and the scenarios by level; a
// coming-soon card cannot be started; an available one starts, is followed to
// ready, and hands over the three things an investigator copies; "Open the
// room" lands in the demo room, where the guide card is.
//
// Run:  E2E_PORT=4321 pnpm exec playwright test --config apps/web/playwright.config.ts practice
//
// Screenshots for the spec directory (1280 px and 400 px wide) are taken by the
// last block, only when PRACTICE_SCREENS=1:
//   PRACTICE_SCREENS=1 E2E_PORT=4321 pnpm exec playwright test --config apps/web/playwright.config.ts practice -g screens
import path from 'node:path';
import { test, expect, type Page } from '@playwright/test';
import { view } from '../../../../libs/warroom-ui/src/governance/fixtures';

const SLUG = 'acme';
const INCIDENT = '019fb74a-f5a3-7f40-92ca-d30af26ff766';
const RUN_ID = '019fb74b-11aa-7c20-a1f0-5d2c3e4f5a6b';
const ME = { displayName: 'Dana Ops', email: 'dana@acme.com', kind: 'member', sessionOrganization: { slug: SLUG, name: 'Acme' } };
const ROOM_URL = `https://app.landfalls.test/?warroom=1&slug=${SLUG}&incident=${INCIDENT}`;
const AGENT_LINK = 'https://app.landfalls.test/j/k3Xq9TzP';
const ENV_BLOCK = [
  'export AWS_ENDPOINT_URL=https://sandbox.landfalls.test',
  'export AWS_ACCESS_KEY_ID=418204776193',
  'export AWS_SECRET_ACCESS_KEY=test',
  'export AWS_DEFAULT_REGION=us-east-1',
].join('\n');

const EXPLANATION = [
  'A demo is a simulated production incident on a sandbox that belongs to your team. Pick a scenario and start it: the sandbox is built, the incident is loaded into it, and the alert fires.',
  'A real room opens, marked as a demo, and Beacon starts investigating. You get the link to the room, a join link for your own coding agent and the way to reach the sandbox from your terminal. Send the room link to colleagues and investigate together.',
  'The system reacts truthfully to whatever you change. Nothing real can break, nobody is paged and nothing leaves Landfall.',
];

type Level = 'easy' | 'medium' | 'hard';
function card(key: string, title: string, level: Level, kind: string, alertSource: string, minutes: number, people: string, premise: string, available = false) {
  return {
    key,
    title,
    premise,
    level,
    kind,
    alertSource,
    minutes,
    people,
    needs: level === 'hard' ? 'A terminal with the AWS CLI.' : 'A browser. A terminal is optional.',
    exercises: available
      ? ['Finding the change that matters among two', 'Reading the first error after a deploy', 'Sharing a finding and having it reviewed', 'Applying a fix and watching recovery']
      : [],
    guided: level === 'easy',
    available,
  };
}

const SCENARIOS = [
  card('one-bad-value', 'One bad value', 'easy', 'Deploy and config', 'CloudWatch alarm', 15, '1 to 2', 'Checkout started failing in one region right after a release, then everywhere. Two things were deployed in the same minute.', true),
  card('queue-stopped', 'The queue that stopped moving', 'easy', 'Queue', 'Datadog monitor', 15, '1 to 2', 'Orders are being paid for and not confirmed. Nothing is erroring. A queue is getting older by the minute.'),
  card('who-turned-that-on', 'Who turned that on?', 'easy', 'Feature flag', 'Sentry issue', 10, '1 to 2', 'A new error appeared for some customers and not others. No deploy happened today.'),
  card('expired-overnight', 'Expired overnight', 'easy', 'Expiry', 'PagerDuty page', 10, '1', 'The site is unreachable for some clients since midnight. Every dashboard is green.'),
  card('slow-not-down', 'Slow, not down', 'medium', 'Dependency', 'PagerDuty page', 25, '2', 'Payments take twelve seconds. Your own release went out an hour ago and everyone is looking at it.'),
  card('after-the-cache-flush', 'After the cache flush', 'medium', 'Capacity', 'Alertmanager', 25, '2', 'A routine cache flush finished cleanly. Ten minutes later the database is on its knees and it is not getting better.'),
  card('pool-ran-dry', 'The pool that ran dry', 'medium', 'Deploy and config', 'Sentry issue', 25, '2', 'Errors climb slowly for two hours after a release, then everything stops at once.'),
  card('everything-is-red', 'Everything is red at once', 'hard', 'Network', 'CloudWatch alarm', 45, '2 or more', 'Checkout and the catalog are failing in every region, the database log is full of refusals, and hosts keep dropping out of the load balancer.', true),
  card('loudest-alarm', 'The loudest alarm is lying', 'hard', 'Misleading signals', 'Coralogix alert', 35, '2', 'One alarm is screaming and has an obvious fix. Applying it changes nothing.'),
  card('quiet-exfiltration', 'Quiet exfiltration', 'hard', 'Security', 'Security finding', 40, '2 or more', 'Nothing is down. A security tool says a key that should be idle is very busy.'),
];

const HINTS = [
  'Which region failed first, and what was deployed there in that minute?',
  'Two things changed in the same minute. Which one touches the hosts that are failing?',
  'Read the checkout log for the first error after the deploy. What does the process say when it exits?',
];

function runView(state: 'preparing' | 'running' | 'ended', hintsOpened: number, startedAt: string) {
  const live = state !== 'preparing';
  return {
    id: RUN_ID,
    scenario: SCENARIOS[0],
    state,
    failure: null,
    startedBy: { id: 'u-dana', name: 'Dana Ops' },
    startedAt,
    solvedAt: null,
    endedAt: state === 'ended' ? new Date().toISOString() : null,
    incidentId: live ? INCIDENT : null,
    incidentDisplayId: live ? 'Acme 172' : null,
    roomUrl: live ? ROOM_URL : null,
    sandbox:
      state === 'running'
        ? { endpoint: 'https://sandbox.landfalls.test', region: 'us-east-1', accessKeyId: '418204776193', secretAccessKey: 'test', envBlock: ENV_BLOCK }
        : null,
    briefing: [
      'Checkout started failing for customers in eu-west-1 a few minutes ago and is now failing in every region. The alarm on 5xx responses through the edge has fired.',
      'You are the responders. Find out what is wrong, share what you find so a colleague can review it, and put it right. The sandbox is yours to change.',
    ],
    guidedSteps: [
      { title: 'Size it', do: 'Ask where it is failing and since when. Put the error rate by region on the wall.', why: 'A responder knows how big the problem is before looking for its cause.', prompt: '@Beacon where is checkout failing, and since when? Put 5xx by region on the canvas' },
      { title: 'Find what changed', do: 'Ask Beacon, or your own agent, what was deployed around the time the errors began.', why: 'Most incidents follow a change. Look for the change before reading a single log line.', notice: 'Two things changed in the same minute. Only one of them touches the hosts that are failing.', prompt: '@Beacon what changed around the time 5xx started? Put deploys on the canvas' },
      { title: 'Read the first error after the change', do: 'Open the checkout log and read what the process says when it exits.', why: 'The first error after a change is usually the most honest one.' },
      { title: 'Share what you found, and have it reviewed', do: 'Share your finding with the room and ask a colleague to review it.', why: 'A finding reaches everyone only once a second person has looked at it.' },
      { title: 'Fix it, and watch the wall', do: 'Apply the fix from your terminal and watch the error rate.', why: 'A fix is done when the system says so.' },
    ],
    hints: { opened: HINTS.slice(0, hintsOpened), total: HINTS.length },
    vitals: [
      { label: 'Healthy hosts', value: '2 of 6', tone: 'bad' },
      { label: 'Checkout 5xx', value: '12.4%', tone: 'bad' },
      { label: 'Cache hit rate', value: '71%', tone: 'warn' },
      { label: 'Database', value: 'Healthy', tone: 'good' },
    ],
    debrief: null,
  };
}

const at = (m: number) => `2026-10-02T10:${String(m).padStart(2, '0')}:00.000Z`;

function roomTimeline() {
  const ev = (seq: number, type: string, payload: Record<string, unknown>, actorType = 'system') => ({ seq, type, actorType, occurredAt: at(30 + seq), payload });
  return [
    ev(0, 'incident.triggered', { source: 'cloudwatch', title: 'Checkout 5xx through CloudFront, eu-west-1 worst', entity: { kind: 'service', id: 'checkout' }, rawSummary: '5xx above 5% for 3 minutes', ingest: 'practice' }),
    ev(1, 'demo.marked', { practice: { runId: RUN_ID, scenario: 'one-bad-value' } }),
    ev(2, 'severity.proposed', { severity: 'sev2', basis: 'alarm priority' }),
  ];
}

interface Stub {
  /** What the organization's run is now; `null` before a start and after an end. */
  state: 'none' | 'preparing' | 'running' | 'ended';
  runReads: number;
  hintsOpened: number;
  startedAt: string;
  practiceRequests: string[];
  shareLinks: number;
}

async function stubApi(page: Page, opts: { enabled?: boolean; initial?: Stub['state']; incidents?: boolean } = {}): Promise<Stub> {
  const stub: Stub = {
    state: opts.initial ?? 'none',
    runReads: 0,
    hintsOpened: 1,
    startedAt: new Date(Date.now() - 6 * 60_000).toISOString(),
    practiceRequests: [],
    shareLinks: 0,
  };
  const enabled = opts.enabled ?? true;
  const current = () => (stub.state === 'preparing' || stub.state === 'running' ? runView(stub.state, stub.hintsOpened, stub.startedAt) : null);
  const demoRow = () => ({ id: INCIDENT, createdAt: stub.startedAt, number: 172, displayId: 'Acme 172', title: 'Checkout 5xx through CloudFront, eu-west-1 worst', status: 'open', severity: 'sev2', category: null, categoryConfirmed: false, alertSource: 'cloudwatch', alertContext: '5xx above 5% for 3 minutes', alertEntity: { kind: 'service', id: 'checkout' }, synthetic: true });
  const realRow = { id: '019fb700-0000-7000-8000-000000000171', createdAt: '2026-09-30T08:10:00.000Z', number: 171, displayId: 'Acme 171', title: 'Search latency above 2s', status: 'resolved', severity: 'sev3', category: null, categoryConfirmed: false, alertSource: 'datadog', alertContext: 'p99 crossed 2s', alertEntity: { kind: 'service', id: 'search' } };

  await page.route('**/localhost:3001/**', async (route) => {
    const req = route.request();
    const p = new URL(req.url()).pathname;
    const method = req.method();
    const json = (body: unknown, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
    if (p === '/me') return json(ME);
    if (p === '/me/organizations') return json([{ slug: SLUG, name: 'Acme', role: 'owner' }]);

    // ---- the Demo sandbox, per contracts/rest.md ----
    if (p.includes('/practice/')) {
      stub.practiceRequests.push(`${method} ${p.slice(p.indexOf('/practice/'))}`);
      if (p.endsWith('/practice/status')) return json(enabled ? { enabled: true, current: current() } : { enabled: false });
      if (!enabled) return json({ error: 'not_found' }, 404);
      if (p.endsWith('/practice/catalog')) return json({ explanation: EXPLANATION, scenarios: SCENARIOS });
      if (p.endsWith('/practice/runs') && method === 'POST') {
        if (stub.state === 'preparing' || stub.state === 'running') return json({ code: 'already-running', current: current() }, 409);
        stub.state = 'preparing';
        stub.runReads = 0;
        stub.startedAt = new Date().toISOString();
        return json(runView('preparing', stub.hintsOpened, stub.startedAt), 201);
      }
      if (p.endsWith(`/practice/runs/by-incident/${INCIDENT}`)) {
        if (stub.state === 'none' || stub.state === 'preparing') return json({ error: 'not_found' }, 404);
        return json(runView(stub.state, stub.hintsOpened, stub.startedAt));
      }
      if (p.endsWith(`/practice/runs/${RUN_ID}/hints/next`) && method === 'POST') {
        stub.hintsOpened = Math.min(HINTS.length, stub.hintsOpened + 1);
        return json(runView('running', stub.hintsOpened, stub.startedAt));
      }
      if (p.endsWith(`/practice/runs/${RUN_ID}/end`) && method === 'POST') {
        stub.state = 'ended';
        return route.fulfill({ status: 204, body: '' });
      }
      if (p.endsWith(`/practice/runs/${RUN_ID}`)) {
        // The first read still finds it being prepared; the second finds the room open.
        stub.runReads += 1;
        if (stub.state === 'preparing' && stub.runReads >= 2) stub.state = 'running';
        return json(runView(stub.state === 'none' ? 'ended' : stub.state, stub.hintsOpened, stub.startedAt));
      }
      return json({ error: 'not_found' }, 404);
    }

    // ---- the room's own agent link (existing route) ----
    if (p.endsWith(`/incidents/${INCIDENT}/edge/share-link`) && method === 'POST') {
      stub.shareLinks += 1;
      return json({ shareUrl: AGENT_LINK, instructions: '', expiresAt: new Date(Date.now() + 15 * 60_000).toISOString() });
    }

    // ---- the org dashboard ----
    if (p.endsWith('/metrics')) return json({ openIncidents: 0, resolvedIncidents: 0, totalIncidents: 0, bySeverity: {}, byStatus: {} });
    // The Overview home reads its stats and panels from one request.
    if (p.endsWith('/overview')) return json({ metrics: { openIncidents: 0, resolvedIncidents: 0, totalIncidents: 0, bySeverity: {}, byStatus: {} }, incidents: [], improvements: [], memory: [], unavailable: [] });
    if (p.endsWith('/self-monitoring/coverage')) return json({ ingestEnabled: false, reconcileEnabled: false, topicArnConfigured: false, lastSweepAt: null, sweepStale: false, lastGapDetectedAt: null, gapsLast24h: 0, allowlistedAlarms: [] });
    if (p.endsWith('/maintenance-windows/active')) return json({ windows: [] });
    if (p.endsWith('/incidents')) {
      const items = [...(stub.state === 'running' ? [demoRow()] : []), ...(opts.incidents === false ? [] : [realRow])];
      return json({ items, nextCursor: null });
    }

    // ---- the room ----
    if (p.endsWith(`/incidents/${INCIDENT}/state`)) return json({ incidentId: INCIDENT, state: { number: 172, displayId: 'Acme 172', title: 'Checkout 5xx through CloudFront, eu-west-1 worst', severity: 'sev2', status: 'open', selfMonitoring: false } });
    if (p.endsWith('/events')) return json(roomTimeline());
    if (p.endsWith('/governance')) return json(view);
    if (p.endsWith('/vetting/attention')) return json({ participant: { displayName: 'Dana Ops', kind: 'member' }, votesAwaited: [], flaggedOwnContext: [], expiringClaims: [], counts: { votesAwaited: 0, flaggedOwnContext: 0, expiringClaims: 0, total: 0 }, incidentOpen: true });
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
  return stub;
}

async function signIn(page: Page): Promise<void> {
  await page.addInitScript(() => {
    window.localStorage.setItem('landfall.accessToken', 'e2e-practice-token');
  });
}

const INCIDENTS = `/?org=1&slug=${SLUG}&tab=incidents`;

test.describe('Demo sandbox: from the Incidents tab to a demo room', () => {
  test.beforeEach(async ({ page }) => {
    page.on('pageerror', (e) => {
      throw e;
    });
  });

  test('Demo on the Incidents tab opens the catalog; a scenario starts, becomes ready with the three things to copy, and opens a room with the guide', async ({ page }) => {
    const stub = await stubApi(page);
    await signIn(page);
    await page.goto(INCIDENTS);

    // The entry is on the Incidents tab, and the side menu has no Demo destination.
    const demo = page.getByTestId('practice-demo-button');
    await expect(demo).toBeVisible();
    await expect(demo).toHaveText('Demo');
    await expect(page.getByRole('button', { name: /Declare incident/ })).toBeVisible();
    await expect(page.getByRole('navigation', { name: 'Landfall' }).getByText(/demo/i)).toHaveCount(0);

    // The catalog: a labelled dialog, linkable, opening with what will happen.
    await demo.click();
    const sheet = page.getByRole('dialog', { name: 'Demo' });
    await expect(sheet).toBeVisible();
    await expect(page).toHaveURL(/[?&]demo=1/);
    await expect(sheet.getByRole('heading', { name: 'What will happen' })).toBeVisible();
    await expect(sheet.getByTestId('practice-explanation')).toContainText('Nothing real can break');

    // Grouped by level, each level with its line.
    for (const level of ['easy', 'medium', 'hard']) await expect(sheet.getByTestId(`practice-level-${level}`)).toBeVisible();
    await expect(sheet.getByTestId('practice-level-easy')).toContainText('Guided step by step');
    await expect(sheet.locator('[data-testid^="practice-card-"]')).toHaveCount(SCENARIOS.length);

    // Filters narrow the list, and clearing restores it.
    await sheet.getByRole('group', { name: 'Level' }).getByRole('button', { name: 'Hard' }).click();
    await expect(sheet.locator('[data-testid^="practice-card-"]')).toHaveCount(3);
    await sheet.getByRole('group', { name: 'Alert source' }).getByRole('button', { name: 'CloudWatch alarm' }).click();
    await expect(sheet.locator('[data-testid^="practice-card-"]')).toHaveCount(1);
    await sheet.getByRole('button', { name: 'Clear filters' }).click();
    await expect(sheet.locator('[data-testid^="practice-card-"]')).toHaveCount(SCENARIOS.length);

    // A coming-soon scenario is shown and is not a control.
    const soon = sheet.getByTestId('practice-card-expired-overnight');
    await expect(soon).toContainText('Coming soon');
    expect(await soon.evaluate((el) => el.tagName)).not.toBe('BUTTON');

    // An available one opens its detail and starts.
    await sheet.getByTestId('practice-card-one-bad-value').click();
    await expect(sheet.getByRole('heading', { name: 'One bad value' })).toBeVisible();
    await expect(sheet.getByText('What you will learn')).toBeVisible();
    await sheet.getByRole('button', { name: 'Start this scenario' }).click();

    // Progress while the server prepares it.
    const preparing = sheet.getByTestId('practice-preparing');
    await expect(preparing).toBeVisible();
    for (const step of ["Building your team's sandbox", "Loading the incident's resources", 'Raising the alert and opening the room', 'Starting the investigation']) {
      await expect(preparing.getByText(step)).toBeVisible();
    }

    // Ready: everything an investigator needs, each with a Copy button.
    const ready = sheet.getByTestId('practice-ready');
    await expect(ready).toBeVisible({ timeout: 15_000 });
    await expect(ready.getByRole('heading', { name: 'Your demo is ready' })).toBeVisible();
    expect(stub.runReads).toBeGreaterThanOrEqual(2);
    // 1. the room link
    await expect(ready.getByTestId('practice-room-link').locator('input')).toHaveValue(ROOM_URL);
    await expect(ready.getByRole('button', { name: 'Copy room link' })).toBeVisible();
    await expect(ready.getByText(/Send the room link to colleagues in your organization/)).toBeVisible();
    // 2. the agent link, made on request
    await expect(ready.getByRole('heading', { name: 'Join link for your coding agent' })).toBeVisible();
    expect(stub.shareLinks).toBe(0);
    await ready.getByRole('button', { name: 'Create my link' }).click();
    await expect(ready.getByTestId('practice-agent-link-value').locator('input')).toHaveValue(AGENT_LINK);
    await expect(ready.getByTestId('practice-agent-link-expiry')).toContainText('Expires at');
    await expect(ready.getByRole('button', { name: 'Copy your agent link' })).toBeVisible();
    expect(stub.shareLinks).toBe(1);
    // 3. the sandbox access block
    await expect(ready.getByRole('heading', { name: 'From your terminal' })).toBeVisible();
    await expect(ready.getByTestId('practice-env').locator('pre')).toHaveText(ENV_BLOCK);
    await expect(ready.getByRole('button', { name: 'Copy sandbox access' })).toBeVisible();
    // The button behind the sheet now says a demo is running.
    await expect(page.getByTestId('practice-demo-button')).toContainText('Demo in progress');

    // Into the room: the guide card is there.
    await ready.getByRole('link', { name: 'Open the room' }).click();
    await expect(page).toHaveURL(new RegExp(`warroom=1.*incident=${INCIDENT}`));
    const guide = page.getByTestId('practice-guide');
    await expect(guide).toBeVisible();
    await expect(guide.getByRole('heading', { name: 'One bad value' })).toBeVisible();
    await expect(guide.getByTestId('practice-briefing')).toContainText('You are the responders');
    await expect(guide.getByTestId('practice-steps').locator('li')).toHaveCount(5);
    await expect(guide.getByTestId('practice-vitals')).toContainText('2 of 6');
    await expect(guide.getByTestId('practice-guide-env').locator('pre')).toHaveText(ENV_BLOCK);

    // A hint is opened for everyone.
    await guide.getByRole('button', { name: 'Show the next hint (2 of 3)' }).click();
    await expect(guide.getByTestId('practice-hints-opened').locator('li')).toHaveCount(2);

    // A step can be ticked, and the tick survives a reload.
    await guide.getByTestId('practice-step-tick-0').check();
    await expect(guide.getByTestId('practice-steps')).toContainText('1 of 5 done');
    await page.reload();
    await expect(page.getByTestId('practice-step-tick-0')).toBeChecked();

    // End, behind an inline confirmation.
    await page.getByTestId('practice-end').click();
    await expect(page.getByTestId('practice-end-confirm')).toContainText('End this demo for everyone?');
    await page.getByTestId('practice-end-yes').click();
    await expect(page.getByTestId('practice-guide-ended')).toContainText('This demo has ended.');
    expect(stub.practiceRequests).toContain(`POST /practice/runs/${RUN_ID}/end`);
  });

  test('the catalog is linkable with &demo=1, and Back closes it', async ({ page }) => {
    await stubApi(page);
    await signIn(page);
    await page.goto(INCIDENTS);
    await page.getByTestId('practice-demo-button').click();
    await expect(page.getByRole('dialog', { name: 'Demo' })).toBeVisible();
    await page.goBack();
    await expect(page.getByRole('dialog', { name: 'Demo' })).toHaveCount(0);
    await expect(page).not.toHaveURL(/demo=1/);
    await expect(page.getByTestId('practice-demo-button')).toBeVisible();

    await page.goto(`${INCIDENTS}&demo=1`);
    await expect(page.getByRole('dialog', { name: 'Demo' })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog', { name: 'Demo' })).toHaveCount(0);
    await expect(page).not.toHaveURL(/demo=1/);
  });

  test('the catalog holds the keyboard: focus moves in, Tab stays in, and closing gives focus back', async ({ page }) => {
    await stubApi(page);
    await signIn(page);
    await page.goto(INCIDENTS);
    await page.getByTestId('practice-demo-button').focus();
    await page.keyboard.press('Enter');
    const sheet = page.getByRole('dialog', { name: 'Demo' });
    await expect(sheet.getByTestId('practice-level-hard')).toBeVisible();
    const focusInside = () => page.evaluate(() => document.querySelector('[role="dialog"]')?.contains(document.activeElement) ?? false);
    expect(await focusInside()).toBe(true);
    // More presses than there are controls, forwards and then backwards: focus never leaves the sheet.
    for (let i = 0; i < 40; i++) {
      await page.keyboard.press('Tab');
      expect(await focusInside()).toBe(true);
    }
    for (let i = 0; i < 6; i++) {
      await page.keyboard.press('Shift+Tab');
      expect(await focusInside()).toBe(true);
    }
    await page.keyboard.press('Escape');
    await expect(sheet).toHaveCount(0);
    await expect(page.getByTestId('practice-demo-button')).toBeFocused();
  });

  test('a demo in progress: the button says so, the catalog shows who started it, and its row carries a Demo pill', async ({ page }) => {
    await stubApi(page, { initial: 'running' });
    await signIn(page);
    await page.goto(INCIDENTS);
    await expect(page.getByTestId('practice-demo-button')).toHaveText('Demo in progress');

    const demoRow = page.locator('tr.ds-table-row', { hasText: 'Checkout 5xx through CloudFront' });
    await expect(demoRow.getByText('Demo', { exact: true })).toBeVisible();
    const realRow = page.locator('tr.ds-table-row', { hasText: 'Search latency above 2s' });
    await expect(realRow.getByText('Demo', { exact: true })).toHaveCount(0);

    await page.getByTestId('practice-demo-button').click();
    const banner = page.getByTestId('practice-in-progress');
    await expect(banner).toContainText('One bad value');
    await expect(banner).toContainText('started by Dana Ops 6 minutes ago');
    await expect(banner.getByRole('link', { name: 'Open the room' })).toHaveAttribute('href', new RegExp(`incident=${INCIDENT}`));
    await expect(banner.getByRole('button', { name: 'End demo' })).toBeVisible();

    // A second start is not offered.
    await page.getByTestId('practice-card-everything-is-red').click();
    await expect(page.getByRole('button', { name: 'Start this scenario' })).toBeDisabled();
  });

  test('with no incidents, the empty state points at the demo', async ({ page }) => {
    await stubApi(page, { incidents: false });
    await signIn(page);
    await page.goto(INCIDENTS);
    await expect(page.getByTestId('incidents-empty')).toContainText('No open incidents');
    await page.getByTestId('practice-empty-prompt').getByRole('button', { name: 'See the demo scenarios' }).click();
    await expect(page.getByRole('dialog', { name: 'Demo' })).toHaveCount(1);
  });

  test('with the feature off, the Incidents tab shows no trace of it and asks only for status', async ({ page }) => {
    const stub = await stubApi(page, { enabled: false, incidents: false });
    await signIn(page);
    await page.goto(INCIDENTS);
    await expect(page.getByTestId('incidents-empty')).toContainText('No open incidents');
    await expect(page.getByRole('button', { name: /Declare incident/ })).toBeVisible();
    await expect(page.getByTestId('practice-demo-button')).toHaveCount(0);
    await expect(page.getByTestId('practice-empty-prompt')).toHaveCount(0);
    expect(stub.practiceRequests).toEqual(['GET /practice/status']);
  });
});

// ---- screenshots for the spec directory -------------------------------------

// PRACTICE_SCREENS_DIR and PRACTICE_SCREENS_SCHEME=dark are for a look at the dark theme without
// touching the committed set.
const SCREENS_DIR = process.env.PRACTICE_SCREENS_DIR ?? path.resolve(__dirname, '../../../../specs/20261002-124029-practice-rooms/screens');
const SCHEME: 'dark' | 'light' = process.env.PRACTICE_SCREENS_SCHEME === 'dark' ? 'dark' : 'light';

test.describe('Demo sandbox screens', () => {
  test.skip(process.env.PRACTICE_SCREENS !== '1', 'set PRACTICE_SCREENS=1 to write the screenshots');

  for (const width of [1280, 400]) {
    const height = width === 400 ? 860 : 900;
    /** Let hover and press transitions finish, so a shot is of a settled page. */
    const shooter = (page: Page) => async (name: string): Promise<void> => {
      await page.mouse.move(2, 2);
      await page.waitForTimeout(300);
      await page.screenshot({ path: path.join(SCREENS_DIR, `${name}-${width}.png`) });
    };

    test(`screens at ${width}px: from the Incidents tab to the room`, async ({ page }) => {
      test.setTimeout(60_000);
      await page.setViewportSize({ width, height });
      await page.emulateMedia({ reducedMotion: 'reduce', colorScheme: SCHEME });
      const shot = shooter(page);
      await stubApi(page);
      await signIn(page);

      await page.goto(INCIDENTS);
      await expect(page.getByTestId('practice-demo-button')).toBeVisible();
      await expect(page.locator('tr.ds-table-row')).toHaveCount(1);
      await shot('01-incidents-demo-button');

      await page.getByTestId('practice-demo-button').click();
      const sheet = page.getByRole('dialog', { name: 'Demo' });
      await expect(sheet.getByTestId('practice-level-hard')).toBeVisible();
      await shot('02-catalog');

      await sheet.getByTestId('practice-card-one-bad-value').click();
      await expect(sheet.getByRole('button', { name: 'Start this scenario' })).toBeVisible();
      await shot('03-scenario');

      await sheet.getByRole('button', { name: 'Start this scenario' }).click();
      await expect(sheet.getByTestId('practice-preparing')).toBeVisible();
      await shot('04-preparing');

      const ready = sheet.getByTestId('practice-ready');
      await expect(ready).toBeVisible({ timeout: 15_000 });
      await ready.getByRole('button', { name: 'Create my link' }).click();
      await expect(ready.getByTestId('practice-agent-link-value')).toBeVisible();
      await shot('05-ready');
      // No sideways scroll at this width, on the page or in the sheet.
      const sheetOverflow = await sheet.evaluate((el) => {
        const body = el.querySelector('.pr-sheet-body')!;
        return Math.max(body.scrollWidth - body.clientWidth, document.documentElement.scrollWidth - document.documentElement.clientWidth);
      });
      expect(sheetOverflow).toBeLessThanOrEqual(0);

      await ready.getByRole('link', { name: 'Open the room' }).click();
      const guide = page.getByTestId('practice-guide');
      await expect(guide.getByTestId('practice-steps')).toBeVisible();
      await guide.getByTestId('practice-step-tick-0').check();
      await guide.evaluate((el) => el.scrollIntoView({ block: 'start' }));
      await shot('06-room-guide');

      // The whole card, on a viewport tall enough to hold it.
      await page.setViewportSize({ width, height: 3400 });
      await guide.evaluate((el) => el.scrollIntoView({ block: 'start' }));
      await page.mouse.move(2, 2);
      await page.waitForTimeout(300);
      await guide.screenshot({ path: path.join(SCREENS_DIR, `07-guide-card-${width}.png`) });
      // On a phone the room's canvas is a short scrolling pane, so the lower half is a second shot.
      await guide.getByTestId('practice-hints').evaluate((el) => el.scrollIntoView({ block: 'start' }));
      await page.waitForTimeout(200);
      await guide.screenshot({ path: path.join(SCREENS_DIR, `07b-guide-card-lower-${width}.png`) });
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      expect(overflow).toBeLessThanOrEqual(0);
    });

    test(`screens at ${width}px: a demo in progress`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      await page.emulateMedia({ reducedMotion: 'reduce', colorScheme: SCHEME });
      const shot = shooter(page);
      await stubApi(page, { initial: 'running' });
      await signIn(page);
      await page.goto(INCIDENTS);
      await expect(page.getByTestId('practice-demo-button')).toHaveText('Demo in progress');
      await expect(page.locator('tr.ds-table-row')).toHaveCount(2);
      await shot('08-incidents-demo-in-progress');
      await page.getByTestId('practice-demo-button').click();
      await expect(page.getByTestId('practice-in-progress')).toBeVisible();
      await shot('09-catalog-demo-in-progress');
      await page.getByTestId('practice-end').click();
      await expect(page.getByTestId('practice-end-confirm')).toBeVisible();
      await shot('10-catalog-end-confirm');
    });

    test(`screens at ${width}px: no incidents yet`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      await page.emulateMedia({ colorScheme: SCHEME });
      const shot = shooter(page);
      await stubApi(page, { incidents: false });
      await signIn(page);
      await page.goto(INCIDENTS);
      await expect(page.getByTestId('practice-empty-prompt')).toBeVisible();
      await shot('11-incidents-empty');
    });
  }
});
