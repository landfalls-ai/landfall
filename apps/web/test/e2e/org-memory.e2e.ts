// org-memory.e2e.ts: the company second brain, end to end in the real
// production bundle. Began as feature 054 Story 6 (an admin browses, edits and
// deletes an entry); extended for feature 20261002-second-brain-learning-cycle:
// a lesson explains itself in its why panel, the Architecture view shows what
// the brain pieced together and why, Improvements are tracked, and an
// incident's postmortem carries its learning review.
//
// Same route-stubbing pattern as tour.e2e.ts (no real backend, no account):
// the point is proving the bundle renders and wires clicks to the right
// requests, not re-testing server behavior. The stub answers with the fixtures
// the unit tests use, which follow contracts/rest.md field for field.
//
// Run: E2E_PORT=4319 pnpm exec playwright test --config apps/web/playwright.config.ts org-memory.e2e
//
// The screenshots under specs/20261002-second-brain-learning-cycle/screens/ come
// from the last block here, which runs only when asked:
//   SECOND_BRAIN_SCREENS=1 E2E_PORT=4319 pnpm exec playwright test --config apps/web/playwright.config.ts org-memory.e2e
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { test, expect, type Page } from '@playwright/test';
import {
  CANARY,
  EDGE_CHECKOUT_DB,
  ENTRIES,
  FROM_INCIDENT,
  IMPROVEMENTS,
  IMPROVEMENT_DONE,
  INC_47,
  NAT,
  NAT_DETAIL,
  OLD_CANARY,
  PICTURE,
  POOL,
  POOL_DETAIL,
  REVIEW,
  WHY_EDGE,
  WHY_ELEMENT,
} from '../../../../libs/org-ui/src/features/grandbo/learning.fixtures';

const SLUG = 'acme';
const INCIDENT = INC_47.incidentId;
const REPO = path.join(__dirname, '..', '..', '..', '..');
const SCREENS = path.join(REPO, 'specs', '20261002-second-brain-learning-cycle', 'screens');
/** A real postmortem draft, the one scribe's own spec checks the fold against. */
const POSTMORTEM = JSON.parse(readFileSync(path.join(REPO, 'libs', 'scribe', 'test', 'fixtures', 'one-name-record.json'), 'utf8')) as unknown;

const ME = {
  displayName: 'Jonathan Pick',
  email: 'jonathan@acme.com',
  kind: 'member',
  sessionOrganization: { slug: SLUG, name: 'Acme' },
};

// The default settings sub-tab ('general') mounts GuestJoinConfig +
// AdmissionPolicyConfig, which need these shapes to avoid crashing the whole
// page to a white screen before the second brain is ever reached. Same
// fixture shapes as tour.e2e.ts's stubApi. The gate is STUBBED OFF here as a
// scenario choice (this test never reaches the feed); the shipped default is
// ON since Main-Context Governance FR-027.
const BAR = { corroborators: 1, requireHumanInChain: true, requireMemberCorroborator: false, verificationSubstitutesOneCorroborator: true };
const BARS = { observation: BAR, correlation: BAR, causal: BAR, directive: BAR };
const POLICY = { kind: 'incident', bars: BARS, freshnessMs: 1_800_000, demoteOnStale: false, autoAdmitVerifiedObservations: true };
const CLAIMS = { claims: [], admittedSeqs: [], staleSeqs: [], pendingStagedCount: 0, engagementOpen: true, gateEnabled: false, policy: POLICY };
const ADMISSION_POLICY = {
  enabled: false,
  kinds: {},
  defaults: { incident: POLICY, feature: POLICY, security: POLICY, 'network-op': POLICY, change: POLICY },
  floor: { bars: BARS, maxAgentOnlyClass: 'correlation', autoAdmitOnlyClass: 'observation' },
  productEnabled: false,
};

interface Stub {
  patchBodies: unknown[];
  deletedIds: string[];
  retired: Array<{ id: string; body: unknown }>;
  improvementPatches: Array<{ id: string; body: unknown }>;
  detailReads: string[];
  whyReads: string[];
}

async function stubApi(page: Page): Promise<Stub> {
  const stub: Stub = { patchBodies: [], deletedIds: [], retired: [], improvementPatches: [], detailReads: [], whyReads: [] };
  const memory = `/o/${SLUG}/memory`;
  const map = `/o/${SLUG}/architecture-map`;

  await page.route('**/localhost:3001/**', async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    const p = url.pathname;
    const method = req.method();
    const json = (body: unknown) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
    const none = () => route.fulfill({ status: 404, body: '' });

    if (p === '/me') return json(ME);
    if (p === '/me/organizations') return json([{ slug: SLUG, name: 'Acme' }]);

    // ── the second brain (contracts/rest.md sections 1, 3 and 4) ──
    if (p === `${memory}/entries` && method === 'GET') return json({ entries: ENTRIES, canAdminister: true });
    if (p.startsWith(`${memory}/entries/`) && method === 'GET') {
      const id = decodeURIComponent(p.slice(`${memory}/entries/`.length));
      stub.detailReads.push(id);
      if (id === POOL.id) return json(POOL_DETAIL);
      if (id === NAT.id) return json(NAT_DETAIL);
      const entry = ENTRIES.find((e) => e.id === id);
      if (!entry) return route.fulfill({ status: 404, contentType: 'application/json', body: JSON.stringify({ error: 'not_found' }) });
      return json({ entry, reasoning: null, evidence: [], history: [], links: [], citations: [] });
    }
    if (p === memory && method === 'GET') return json({ entries: [] });
    const retire = p.match(new RegExp(`^${memory}/([^/]+)/retire$`));
    if (retire && method === 'POST') {
      stub.retired.push({ id: retire[1], body: req.postDataJSON() });
      return json({ entry: { ...POOL, status: 'downgraded', maturity: 'retired' } });
    }
    if (p === `${memory}/${POOL.id}` && method === 'PATCH') {
      stub.patchBodies.push(req.postDataJSON());
      return json({ ...POOL, ...(req.postDataJSON() as object) });
    }
    if (p === `${memory}/${POOL.id}` && method === 'DELETE') {
      stub.deletedIds.push(POOL.id);
      return route.fulfill({ status: 204, body: '' });
    }
    if (p === `${map}/picture`) return json(PICTURE);
    if (p.startsWith(`${map}/relationships/`) && p.endsWith('/why')) {
      stub.whyReads.push(p);
      return json(WHY_EDGE);
    }
    if (p.startsWith(`${map}/elements/`) && p.endsWith('/why')) {
      stub.whyReads.push(p);
      return json(WHY_ELEMENT);
    }
    if (p === `/o/${SLUG}/improvements` && method === 'GET') {
      const status = url.searchParams.get('status') ?? 'open';
      return json({ improvements: status === 'open' ? IMPROVEMENTS : status === 'done' ? [IMPROVEMENT_DONE] : [] });
    }
    const improvement = p.match(new RegExp(`^/o/${SLUG}/improvements/([^/]+)$`));
    if (improvement && method === 'PATCH') {
      const body = req.postDataJSON() as object;
      stub.improvementPatches.push({ id: improvement[1], body });
      return json({ improvement: { ...IMPROVEMENTS.find((i) => i.id === improvement[1]), ...body } });
    }

    // ── one incident: its learning review, and enough of the room to render the postmortem ──
    if (p.endsWith(`/incidents/${INCIDENT}/learning`)) return json(REVIEW);
    if (p.endsWith(`/incidents/${INCIDENT}/state`)) {
      return json({ incidentId: INCIDENT, state: { number: 47, displayId: 'ACME-47', title: 'Checkout errors after a canary deploy', severity: 'sev2', status: 'resolved', selfMonitoring: false } });
    }
    if (p.endsWith(`/incidents/${INCIDENT}/postmortem`)) return json(POSTMORTEM);
    if (p.endsWith('/events')) return json([]);
    if (p.endsWith('/incidents')) return json({ items: [], nextCursor: null });
    if (p.endsWith('/metrics')) return json({});
    if (p.endsWith('/demo')) return none();
    if (p.endsWith('/claims')) return json(CLAIMS);
    if (p.endsWith('/admission-policy')) return json(ADMISSION_POLICY);
    if (p.endsWith('/widgets') || p.endsWith('/presence') || p.endsWith('/vetting/paths')) return json([]);
    if (p.endsWith('/vetting')) return json({ items: [], quarantinedSeqs: [], incidentOpen: false });
    // The room's attention strip reads these lists; an empty object crashes it.
    if (p.endsWith('/vetting/attention')) {
      return json({ participant: { displayName: 'Jonathan Pick', kind: 'member' }, votesAwaited: [], flaggedOwnContext: [], expiringClaims: [], counts: { votesAwaited: 0, flaggedOwnContext: 0, expiringClaims: 0, total: 0 }, incidentOpen: false });
    }
    if (p.endsWith('/vetting/feed')) return json({ feed: [], underReview: [], quarantinedSeqs: [] });
    if (p.includes('/oncall/')) return none();
    if (process.env.STUB_DEBUG) console.log('[stub-miss]', method, p);
    return json({});
  });
  if (process.env.STUB_DEBUG) page.on('pageerror', (err) => console.log('[pageerror]', err.message, err.stack?.split('\n').slice(0, 6).join(' | ')));

  return stub;
}

async function signIn(page: Page): Promise<void> {
  await page.addInitScript(() => {
    window.localStorage.setItem('landfall.accessToken', 'e2e-org-memory-token');
  });
}

const brain = (query = ''): string => `/?org=1&slug=${SLUG}&tab=grandbo${query}`;
const postmortem = `/?postmortem=1&slug=${SLUG}&incident=${INCIDENT}`;

/** A thought's node on the map: its title leads the accessible name. */
const thoughtNode = (page: Page, title: string) => page.getByRole('button', { name: new RegExp(`^${title.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\.`) });

// The map moves nodes with a transition when a person drills. With reduced motion
// the page turns that off, so a click never races a node that is still travelling.
test.use({ contextOptions: { reducedMotion: 'reduce' } });

test.describe('the company second brain', () => {
  test('a lesson explains itself: why the brain believes it, how it changed, where it was used', async ({ page }) => {
    const stub = await stubApi(page);
    await signIn(page);

    // The second brain is its own top-level destination (`tab=grandbo`) and
    // opens as a mind map a person drills into.
    await page.goto(brain());
    await expect(page.getByRole('heading', { name: 'Company second brain' }).first()).toBeVisible();
    await expect(page.getByRole('group', { name: 'Mind map centred on Second brain' })).toBeVisible();

    // Drill: kinds of things, then the thought. The retired thought is not on the map.
    await page.getByRole('button', { name: /^Services: 2 thoughts/ }).click();
    await expect(page.getByRole('group', { name: 'Mind map centred on Services' })).toBeVisible();
    await thoughtNode(page, POOL.title).click();

    const why = page.getByRole('complementary', { name: 'The selected thought' });
    await expect(why).toBeVisible();
    await expect(why.getByRole('heading', { name: POOL.title })).toBeVisible();
    await expect(why.getByText('Established', { exact: true })).toBeVisible();
    await expect(why.getByText('Stability', { exact: true })).toBeVisible();

    // Why: the reasoning, each finding quoted with its incident, withdrawn evidence marked.
    const reasons = why.getByRole('region', { name: 'Why the brain believes this' });
    await expect(reasons.getByText(POOL_DETAIL.reasoning as string)).toBeVisible();
    await expect(reasons.getByText(/DB_POOL_SIZE from 20 to 0/)).toBeVisible();
    await expect(reasons.getByRole('link', { name: 'ACME-41: Checkout 5xx after a config change' }).first()).toBeVisible();
    await expect(reasons.getByText('withdrawn', { exact: true })).toBeVisible();
    await expect(reasons.getByText('Rests on 3 incidents, used 3 times, helped 2, wrong 0.')).toBeVisible();

    // Connected to, how it changed, used in.
    await expect(why.getByRole('region', { name: 'Connected to' }).getByText('refined by')).toBeVisible();
    const history = why.getByRole('region', { name: 'How it changed' });
    await expect(history.getByText('Before this change it read')).toBeVisible();
    await expect(history.getByText('Evidence withdrawn')).toBeVisible();
    await expect(why.getByRole('region', { name: 'Used in' }).getByText('offered when the room opened').first()).toBeVisible();
    expect(stub.detailReads).toContain(POOL.id);

    // A connected thought opens in place.
    await why.getByRole('button', { name: CANARY.title }).click();
    await expect(why.getByRole('heading', { name: CANARY.title })).toBeVisible();
    await expect(why.getByText('contested', { exact: true })).toBeVisible();
  });

  test('an admin corrects, retires with a reason, and deletes a thought', async ({ page }) => {
    const stub = await stubApi(page);
    await signIn(page);
    // A thought can be linked to: the address names it and the page opens it.
    await page.goto(brain(`&thought=${POOL.id}`));
    const why = page.getByRole('complementary', { name: 'The selected thought' });
    await expect(why.getByRole('heading', { name: POOL.title })).toBeVisible();

    // Correct
    await why.getByRole('button', { name: 'Correct' }).click();
    await why.getByLabel('Title').fill('checkout-api cannot start with an empty connection pool');
    await why.getByRole('button', { name: 'Save' }).click();
    await expect.poll(() => stub.patchBodies.length).toBeGreaterThan(0);
    expect(stub.patchBodies[0]).toMatchObject({ title: 'checkout-api cannot start with an empty connection pool' });

    // Retire: an inline form, and it needs a reason.
    await why.getByRole('button', { name: 'Retire', exact: true }).click();
    const retire = why.getByRole('button', { name: 'Retire thought' });
    await expect(retire).toBeDisabled();
    await why.getByLabel('Why are you retiring this thought?').fill('The service now refuses to start without a pool size.');
    await retire.click();
    await expect.poll(() => stub.retired.length).toBe(1);
    expect(stub.retired[0]).toEqual({ id: POOL.id, body: { reason: 'The service now refuses to start without a pool size.' } });

    // Delete (two-step confirm)
    await why.getByRole('button', { name: 'Delete' }).click();
    await why.getByRole('button', { name: 'Confirm delete' }).click();
    await expect.poll(() => stub.deletedIds.length).toBeGreaterThan(0);
  });

  test('the list is one click away, says how far to trust each thought, and can show retired ones', async ({ page }) => {
    await stubApi(page);
    await signIn(page);
    await page.goto(brain());
    await page.getByRole('button', { name: 'List', exact: true }).click();
    await expect(page.getByRole('group', { name: /Mind map/ })).toHaveCount(0);

    const rows = page.getByTestId('thought-row');
    await expect(rows).toHaveCount(6);
    const pool = rows.filter({ hasText: POOL.title });
    await expect(pool.getByText('Established', { exact: true })).toBeVisible();
    await expect(pool.getByText('3 incidents')).toBeVisible();
    await expect(rows.filter({ hasText: CANARY.title }).getByText('contested', { exact: true })).toBeVisible();
    await expect(rows.filter({ hasText: NAT.title }).getByText('added by hand')).toBeVisible();

    // Retired thoughts are hidden until asked for.
    await expect(page.getByText(OLD_CANARY.title, { exact: true })).toHaveCount(0);
    await page.getByRole('button', { name: /^Show retired/ }).click();
    await expect(rows).toHaveCount(7);
    await expect(rows.filter({ hasText: OLD_CANARY.title }).getByText('Retired', { exact: true })).toBeVisible();

    // A thought filed under its incident is headed by that incident's name; no
    // heading prints the machine key or a raw id.
    await expect(page.getByText('From an incident: ACME-44', { exact: true })).toBeVisible();
    await expect(rows.filter({ hasText: FROM_INCIDENT.title })).toHaveCount(1);
    for (const heading of await page.locator('.sb-group-label').allTextContents()) {
      expect(heading).not.toMatch(/[0-9a-f]{8}-[0-9a-f]{4}-/i);
    }

    // A row opens its why panel underneath; a hand-added thought says where it came from.
    await rows.filter({ hasText: NAT.title }).getByRole('button', { name: new RegExp(NAT.title) }).click();
    await expect(page.getByText('This thought predates self-learning or was added by hand')).toBeVisible();

    await page.getByRole('button', { name: 'Map', exact: true }).click();
    await expect(page.getByRole('group', { name: /Mind map/ })).toBeVisible();
  });

  test('the Architecture view shows what the brain pieced together, and why', async ({ page }) => {
    const stub = await stubApi(page);
    await signIn(page);
    await page.goto(brain());
    await page.getByRole('button', { name: 'Architecture', exact: true }).click();

    await expect(page.getByRole('group', { name: 'Architecture picture: 9 resources and 7 dependencies.' })).toBeVisible();
    await expect(page.getByText('Dashed: assumed from incidents only')).toBeVisible();
    // A name is drawn in full, in a box sized to it.
    await expect(page.locator('.sb-arch-node-text', { hasText: 'Orders Archive Database' })).toHaveText('Orders Archive Database');
    await expect(page.getByText('Solid: known from a cloud account or a document')).toBeVisible();

    // A resource: click it.
    await page.getByRole('button', { name: /^payments-db, data store\. Known\./ }).click();
    const why = page.getByRole('complementary', { name: 'Why the brain believes this' });
    await expect(why.getByRole('heading', { name: 'payments-db' })).toBeVisible();
    await expect(why.getByRole('region', { name: 'Known from' }).getByText('AWS account acme-prod')).toBeVisible();

    // A dependency: reach it with the keyboard and press Enter.
    const edge = page.getByRole('button', { name: /^checkout-api depends on payments-db\. Assumed from incidents\./ });
    await edge.focus();
    await page.keyboard.press('Enter');
    await expect(edge).toHaveAttribute('aria-pressed', 'true');
    await expect(why.getByRole('heading', { name: 'checkout-api depends on payments-db' })).toBeVisible();
    await expect(why.getByText('Assumed from incidents', { exact: true })).toBeVisible();
    await expect(why.getByText(/Order writes from checkout-api time out against payments-db/)).toBeVisible();
    // Two quotes from ACME-47 carry the same reasoning: it is printed once (a
    // second copy would make this locator ambiguous), with both quotes under it.
    await expect(why.getByText('Order writes go straight from checkout-api to payments-db.')).toBeVisible();
    await expect(why.getByText(/payments-db shows no connections from checkout-api/)).toBeVisible();
    await expect(why.getByTestId('evidence-group')).toHaveCount(2);
    await expect(why.getByRole('link', { name: /^ACME-47/ })).toBeVisible();
    expect(stub.whyReads.some((p) => p.endsWith(`/relationships/${EDGE_CHECKOUT_DB}/why`))).toBe(true);

    // The filter narrows the picture to what was assumed.
    await page.getByRole('button', { name: 'Assumed only' }).click();
    await expect(page.getByRole('group', { name: 'Architecture picture: 6 resources and 4 dependencies, filtered.' })).toBeVisible();
  });

  test('Improvements are tracked here, never applied, and link back to their lesson', async ({ page }) => {
    const stub = await stubApi(page);
    await signIn(page);
    // A view can be linked to as well.
    await page.goto(brain('&view=improvements'));
    await expect(page.getByText(/Landfall tracks these here and never applies a change to your systems/)).toBeVisible();
    const items = page.getByTestId('improvement');
    await expect(items).toHaveCount(4);

    const first = items.filter({ hasText: 'Refuse to start checkout-api with a pool size of zero' });
    await first.getByRole('button', { name: 'Mark done' }).click();
    await expect.poll(() => stub.improvementPatches.length).toBe(1);
    expect(stub.improvementPatches[0]).toEqual({ id: 'imp-1', body: { status: 'done' } });

    // Owner and tracker link are edited inline.
    const second = items.filter({ hasText: 'Make the canary gate read per-region error rates' });
    await second.getByRole('button', { name: /^Edit owner, link and priority/ }).click();
    await second.getByLabel('Owner').fill('Platform team');
    await second.getByLabel('Link to your tracker').fill('not a link');
    await expect(second.getByText('A link has to start with http:// or https://.')).toBeVisible();
    await second.getByLabel('Link to your tracker').fill('https://tracker.example.com/PLAT-9');
    await second.getByRole('button', { name: 'Save' }).click();
    await expect.poll(() => stub.improvementPatches.length).toBe(2);
    expect(stub.improvementPatches[1]).toEqual({ id: 'imp-2', body: { ownerName: 'Platform team', linkUrl: 'https://tracker.example.com/PLAT-9', priority: 'p1' } });

    // The source lesson opens in place.
    await first.getByRole('link', { name: POOL.title }).click();
    await expect(page.getByRole('complementary', { name: 'The selected thought' }).getByRole('heading', { name: POOL.title })).toBeVisible();
  });

  test('a postmortem carries the learning review, and a lesson there opens its thought', async ({ page }) => {
    await stubApi(page);
    await signIn(page);
    await page.goto(postmortem);
    const review = page.getByTestId('learning-review');
    await expect(review).toBeVisible();
    await expect(review.getByRole('heading', { name: 'How we got here' })).toBeVisible();
    await expect(review.getByRole('heading', { name: 'Contributing factors' })).toBeVisible();
    await expect(review.getByText('27 min')).toBeVisible();
    await expect(review.getByText('1 drafted item was dropped because no admitted finding supported it.')).toBeVisible();
    await expect(review.getByText(/root cause/i)).toHaveCount(0);
    // The one stage with no figure shows a plain hyphen, said aloud as "not recorded".
    await expect(review.getByLabel('not recorded')).toHaveText('-');

    // Two clicks from a lesson to why the brain holds it (SC-005): this is the first.
    await review.getByRole('link', { name: POOL.title }).click();
    await expect(page.getByRole('complementary', { name: 'The selected thought' }).getByRole('heading', { name: POOL.title })).toBeVisible();
  });

  test('a non-admin sees a friendly message, not a raw error code', async ({ page }) => {
    await signIn(page);
    await page.route('**/localhost:3001/**', async (route) => {
      const url = new URL(route.request().url());
      const json = (body: unknown) =>
        route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
      if (url.pathname === '/me') return json(ME);
      if (url.pathname === '/me/organizations') return json([{ slug: SLUG, name: 'Acme' }]);
      if (url.pathname.endsWith('/claims')) return json(CLAIMS);
      if (url.pathname.endsWith('/admission-policy')) return json(ADMISSION_POLICY);
      if (url.pathname.endsWith('/demo')) return route.fulfill({ status: 404, body: '' });
      if (url.pathname === `/o/${SLUG}/memory` || url.pathname === `/o/${SLUG}/memory/entries`) {
        return route.fulfill({ status: 403, contentType: 'application/json', body: JSON.stringify({ error: 'forbidden' }) });
      }
      return json({});
    });

    await page.goto(brain());
    await expect(page.getByRole('heading', { name: 'Company second brain' }).first()).toBeVisible();

    await expect(page.getByText('You do not have access to this.')).toBeVisible();
    await expect(page.getByText('forbidden', { exact: true })).not.toBeVisible();
  });
});

// The pictures in specs/20261002-second-brain-learning-cycle/screens/. Off by
// default: a normal run should leave the repository as it found it.
test.describe('screenshots of the second brain (SECOND_BRAIN_SCREENS=1)', () => {
  test.skip(!process.env.SECOND_BRAIN_SCREENS, 'set SECOND_BRAIN_SCREENS=1 to retake the screenshots');

  for (const width of [1280, 400]) {
    test(`the views at ${width} px, with no sideways page scroll`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      await stubApi(page);
      await signIn(page);
      const shot = async (name: string): Promise<void> => {
        // The page itself never scrolls sideways; wide pictures scroll inside their own box.
        const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
        expect(overflow, `${name} at ${width} px scrolls sideways`).toBeLessThanOrEqual(0);
        // Make the window as tall as the page, so the picture shows the whole page
        // with the app's fixed bar where it really sits, at the bottom.
        const height = await page.evaluate(() => document.documentElement.scrollHeight);
        await page.setViewportSize({ width, height: Math.max(900, height) });
        await page.screenshot({ path: path.join(SCREENS, `${name}-${width}.png`) });
        await page.setViewportSize({ width, height: 900 });
      };

      await page.goto(brain());
      await expect(page.getByRole('group', { name: 'Mind map centred on Second brain' })).toBeVisible();
      await shot('map');

      await page.goto(brain(`&thought=${POOL.id}`));
      await expect(page.getByRole('complementary', { name: 'The selected thought' }).getByText('Used in')).toBeVisible();
      await shot('why-panel');

      await page.goto(brain('&view=list'));
      await expect(page.getByTestId('thought-row').first()).toBeVisible();
      await shot('list');

      await page.goto(brain('&view=architecture'));
      const edge = page.getByRole('button', { name: /^checkout-api depends on payments-db\./ });
      await edge.focus();
      await page.keyboard.press('Enter');
      await expect(page.getByRole('complementary', { name: 'Why the brain believes this' }).getByText('How it changed')).toBeVisible();
      await page.mouse.move(0, 0);
      await shot('architecture-edge');

      await page.goto(brain('&view=improvements'));
      await expect(page.getByTestId('improvement').first()).toBeVisible();
      await shot('improvements');

      // The record scrolls inside the room's own column, so the window is made
      // tall enough for the whole section before it is photographed. On a narrow
      // screen the room stacks the chat above the record and gives the record
      // about two fifths of the height, hence the taller window there.
      await page.setViewportSize({ width, height: width < 900 ? 7600 : 4200 });
      await page.goto(postmortem);
      const review = page.getByTestId('learning-review');
      await expect(review.getByRole('heading', { name: 'Recommendations' })).toBeVisible();
      await review.screenshot({ path: path.join(SCREENS, `learning-review-${width}.png`) });
    });
  }
});
