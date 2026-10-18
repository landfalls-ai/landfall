// org-memory.e2e.ts: the company second brain, end to end in the real
// production bundle. Began as feature 054 Story 6 (an admin browses, edits and
// deletes an entry); extended for feature 20261002-second-brain-learning-cycle:
// a lesson explains itself in its why panel, the Architecture view shows what
// the brain pieced together and why, Improvements are tracked, and an
// incident's postmortem carries its learning review.
//
// Extended again for feature 20261002-second-brain-vault: the brain read as a
// wiki (a lesson, a link from it to the quoted finding on its incident's page,
// the quick switcher), Download for Obsidian, and the Connect dialog.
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
// and the ones under specs/20261002-second-brain-vault/screens/ from the block after it:
//   VAULT_SCREENS=1 E2E_PORT=4323 pnpm exec playwright test --config apps/web/playwright.config.ts org-memory.e2e
//
// The two pictures on the docs site (apps/docs/public/images/second-brain/)
// show the connector address a reader will really use, so they are taken from
// a build that calls the public API address, served on its own port:
//   (cd apps/web && VITE_API_BASE=https://api.landfalls.ai pnpm exec vite build --outDir /tmp/landfall-web-docs \
//     && pnpm exec vite preview --outDir /tmp/landfall-web-docs --port 4325 --strictPort --host 127.0.0.1 &)
//   DOCS_SCREENS=1 E2E_API_ROUTES='https://api.landfalls.ai/**' E2E_BASE_URL=http://127.0.0.1:4325 \
//     pnpm exec playwright test --config apps/web/playwright.config.ts org-memory.e2e -g 'pictures for the docs'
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
import {
  NOT_FOUND_BODY,
  P_CHECKOUT,
  P_DB,
  P_INC_41,
  P_INC_47,
  P_POOL,
  P_START,
  POOL_OLD_PATH,
  POOL_REDIRECTED,
  VAULT_TREE,
  fixturePage,
} from '../../../../libs/org-ui/src/features/grandbo/wiki/vault.fixtures';

const SLUG = 'acme';
const INCIDENT = INC_47.incidentId;
const REPO = path.join(__dirname, '..', '..', '..', '..');
const SCREENS = path.join(REPO, 'specs', '20261002-second-brain-learning-cycle', 'screens');
const VAULT_SCREENS = path.join(REPO, 'specs', '20261002-second-brain-vault', 'screens');
const DOCS_IMAGES = path.join(REPO, 'apps', 'docs', 'public', 'images', 'second-brain');
/** The API calls the stub answers. The default build calls localhost:3001; nothing ever reaches a server. */
const API_ROUTES = process.env.E2E_API_ROUTES ?? '**/localhost:3001/**';
/** The name the stubbed server gives the archive. Not today's date, so the test shows it came from the header. */
const ARCHIVE_NAME = 'acme-second-brain-2026-09-30.zip';
/** The smallest valid zip: an empty archive. */
const EMPTY_ZIP = Buffer.from([0x50, 0x4b, 0x05, 0x06, ...new Array<number>(18).fill(0)]);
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
  /** Vault pages asked for, by path. */
  pageReads: string[];
  archiveReads: number;
  /** What `GET /me/assistants` answers: 404 is a deployment with the connector switched off. */
  assistantsStatus: number;
}

async function stubApi(page: Page): Promise<Stub> {
  const stub: Stub = { patchBodies: [], deletedIds: [], retired: [], improvementPatches: [], detailReads: [], whyReads: [], pageReads: [], archiveReads: 0, assistantsStatus: 200 };
  const memory = `/o/${SLUG}/memory`;
  const map = `/o/${SLUG}/architecture-map`;

  await page.route(API_ROUTES, async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    const p = url.pathname;
    const method = req.method();
    const json = (body: unknown) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
    const none = () => route.fulfill({ status: 404, body: '' });

    if (p === '/me') return json(ME);
    if (p === '/me/organizations') return json([{ slug: SLUG, name: 'Acme' }]);
    // The shell reminds a member with no contact details, in a banner fixed at the foot of the window
    // (specs/20261017-oncall-contact-details). This person has saved theirs, so nothing covers the page's own toasts.
    if (p === `/o/${SLUG}/me/contact`) {
      return json({ configured: true, skipped: false, phone: null, timeZone: 'UTC', order: ['email'], secondEmail: null, updatedAt: '2026-10-01T00:00:00.000Z' });
    }

    // ── the second brain as a vault (contracts/vault.md section 3) ──
    if (p === '/me/assistants') {
      if (stub.assistantsStatus !== 200) return route.fulfill({ status: stub.assistantsStatus, contentType: 'application/json', body: JSON.stringify({ statusCode: 404, message: 'Cannot GET /me/assistants' }) });
      return json({ assistants: [] });
    }
    if (p === `${memory}/vault/tree`) return json(VAULT_TREE);
    if (p === `${memory}/vault/page`) {
      const asked = url.searchParams.get('path') ?? '';
      stub.pageReads.push(asked);
      if (asked === POOL_OLD_PATH) return json(POOL_REDIRECTED);
      const found = fixturePage(asked);
      return found ? json(found) : route.fulfill({ status: 404, contentType: 'application/json', body: JSON.stringify(NOT_FOUND_BODY) });
    }
    if (p === `${memory}/vault/archive`) {
      stub.archiveReads += 1;
      return route.fulfill({
        status: 200,
        contentType: 'application/zip',
        headers: { 'content-disposition': `attachment; filename="${ARCHIVE_NAME}"`, 'access-control-expose-headers': 'Content-Disposition' },
        body: EMPTY_ZIP,
      });
    }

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
    // The one Architecture page (specs/20261018-ui-overhaul) also reads the map and its sources.
    if (p === map) return json({ elements: [], relationships: [], conflicts: [] });
    if (p === `${map}/sources`) return json([]);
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
    // The Overview home reads its stats and panels from one request.
    if (p.endsWith('/overview')) return json({ metrics: {}, incidents: [], improvements: [], memory: [], unavailable: [] });
    if (p.endsWith('/demo')) return none();
    // The postmortem sits in the room, whose follow-ups section (Jira follow-ups, #2373) reads the list
    // and the organization's members; an empty object crashes it to a white page.
    if (p === `/o/${SLUG}/members`) return json({ items: [] });
    if (p.endsWith('/follow-ups')) return json({ followUps: [], candidates: [], jira: { connected: false, writeEnabled: false }, pushAllowed: false });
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
    // The views are tabs in the page's one toolbar row; they are links, so each can be opened in a new tab.
    await page.getByRole('navigation', { name: 'How to show the second brain' }).getByRole('link', { name: 'List', exact: true }).click();
    await expect(page.getByRole('group', { name: /Mind map/ })).toHaveCount(0);

    const rows = page.getByTestId('thought-row');
    await expect(rows).toHaveCount(6);
    const pool = rows.filter({ hasText: POOL.title });
    await expect(pool.getByText('Established', { exact: true })).toBeVisible();
    await expect(pool.getByText('3 incidents')).toBeVisible();
    await expect(rows.filter({ hasText: CANARY.title }).getByText('contested', { exact: true })).toBeVisible();
    await expect(rows.filter({ hasText: NAT.title }).getByText('added by hand')).toBeVisible();

    // Retired thoughts are hidden until asked for: "Show retired" is in the Filter popover.
    await expect(page.getByText(OLD_CANARY.title, { exact: true })).toHaveCount(0);
    await page.getByRole('button', { name: /^Filter/ }).click();
    await page.getByRole('button', { name: /^Show retired/ }).click();
    await page.keyboard.press('Escape');
    await expect(rows).toHaveCount(7);
    await expect(rows.filter({ hasText: OLD_CANARY.title }).getByText('Retired', { exact: true })).toBeVisible();

    // A thought filed under its incident is headed by that incident's name; no
    // heading prints the machine key or a raw id.
    await expect(page.locator('.sb-group-label', { hasText: /^ACME-44$/ })).toBeVisible();
    await expect(rows.filter({ hasText: FROM_INCIDENT.title })).toHaveCount(1);
    for (const heading of await page.locator('.sb-group-label').allTextContents()) {
      expect(heading).not.toMatch(/[0-9a-f]{8}-[0-9a-f]{4}-/i);
    }

    // A row opens its why panel underneath; a hand-added thought says where it came from.
    await rows.filter({ hasText: NAT.title }).getByRole('button', { name: new RegExp(NAT.title) }).click();
    await expect(page.getByText('This thought predates self-learning or was added by hand')).toBeVisible();

    await page.getByRole('navigation', { name: 'How to show the second brain' }).getByRole('link', { name: 'Map', exact: true }).click();
    await expect(page.getByRole('group', { name: /Mind map/ })).toBeVisible();
  });

  test('the architecture picture lives on the Architecture page, which shows what the brain pieced together, and why', async ({ page }) => {
    const stub = await stubApi(page);
    await signIn(page);

    // The second brain has four views and no Architecture tab.
    await page.goto(brain());
    const views = page.getByRole('navigation', { name: 'How to show the second brain' });
    await expect(views.getByRole('link')).toHaveText(['Map', 'List', 'Wiki', 'Improvements']);

    // An old `view=architecture` address follows to the Architecture page, on its Graph view.
    await page.goto(brain('&view=architecture'));
    await expect.poll(() => new URL(page.url()).searchParams.get('tab')).toBe('architecture');
    await expect(page.getByRole('tab', { name: 'Graph' })).toHaveAttribute('aria-selected', 'true');
    // The hop replaced the old address, so Back leaves it behind instead of looping through it.
    await page.goBack();
    await expect(page).toHaveURL(/tab=grandbo/);
    expect(new URL(page.url()).searchParams.get('view')).not.toBe('architecture');
    await page.goForward();
    await expect.poll(() => new URL(page.url()).searchParams.get('tab')).toBe('architecture');

    await expect(page.getByRole('group', { name: 'Architecture graph: 9 resources and 7 dependencies.' })).toBeVisible();
    // The key is a popover now.
    await page.getByRole('button', { name: 'Legend' }).click();
    const legend = page.getByRole('dialog', { name: 'How to read the graph' });
    await expect(legend.getByText('Dashed: assumed from incidents.')).toBeVisible();
    await expect(legend.getByText('Solid: known from a cloud account or a document.')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(legend).toHaveCount(0);
    // A name is drawn in full, in a box sized to it.
    await expect(page.locator('.sb-arch-node-text', { hasText: 'Orders Archive Database' })).toHaveText('Orders Archive Database');

    // A resource: click it. Its details open in the page's one side panel, docked beside the graph.
    await page.getByRole('button', { name: /^payments-db, data store\. Known\./ }).click();
    const details = page.getByRole('complementary', { name: 'Details' });
    await expect(details.getByRole('heading', { name: 'payments-db' })).toBeVisible();
    await expect(details.getByRole('region', { name: 'Sources' }).getByText('Cloud account (AWS)')).toBeVisible();

    // A dependency: reach it with the keyboard and press Enter.
    const edge = page.getByRole('button', { name: /^checkout-api depends on payments-db\. Assumed from incidents\./ });
    await edge.focus();
    await page.keyboard.press('Enter');
    await expect(edge).toHaveAttribute('aria-pressed', 'true');
    await expect(details.getByRole('heading', { name: 'checkout-api depends on payments-db' })).toBeVisible();
    const panel = details.getByTestId('architecture-panel');
    // The why card inside repeats this pill under a header the panel hides, so the first one is the panel's own.
    await expect(panel.getByText('Assumed from incidents', { exact: true }).first()).toBeVisible();
    const why = panel.getByRole('region', { name: 'Why the brain believes this' });
    await expect(why.getByText(/Order writes from checkout-api time out against payments-db/)).toBeVisible();
    // Two quotes from ACME-47 carry the same reasoning: it is printed once (a
    // second copy would make this locator ambiguous), with both quotes under it.
    await expect(why.getByText('Order writes go straight from checkout-api to payments-db.')).toBeVisible();
    await expect(why.getByText(/payments-db shows no connections from checkout-api/)).toBeVisible();
    await expect(why.getByTestId('evidence-group')).toHaveCount(2);
    await expect(why.getByRole('link', { name: /^ACME-47/ })).toBeVisible();
    expect(stub.whyReads.some((p) => p.endsWith(`/relationships/${EDGE_CHECKOUT_DB}/why`))).toBe(true);

    // The Types filter narrows the picture to what was assumed.
    await page.getByRole('button', { name: /^Types/ }).click();
    await page.getByRole('checkbox', { name: 'Assumed from incidents only' }).check();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('group', { name: 'Architecture graph: 6 resources and 4 dependencies, filtered.' })).toBeVisible();
  });

  test('Improvements are tracked here, never applied, and link back to their lesson', async ({ page }) => {
    const stub = await stubApi(page);
    await signIn(page);
    // A view can be linked to as well.
    await page.goto(brain('&view=improvements'));
    await expect(page.getByText(/Landfall tracks these and never applies a change/)).toBeVisible();
    // A table by priority: every row has a done check named for its improvement.
    await expect(page.getByRole('checkbox', { name: /^Mark done:/ })).toHaveCount(4);

    const firstTitle = 'Refuse to start checkout-api with a pool size of zero';
    // A click, not check(): the list is read again from the server, which still says open.
    await page.getByRole('checkbox', { name: `Mark done: ${firstTitle}` }).click();
    await expect.poll(() => stub.improvementPatches.length).toBe(1);
    expect(stub.improvementPatches[0]).toEqual({ id: 'imp-1', body: { status: 'done' } });

    // Owner and tracker link are edited inline: a row opens a side panel, and Edit turns it into the form.
    await page.getByRole('button', { name: 'Make the canary gate read per-region error rates', exact: true }).click();
    const panel = page.getByRole('dialog', { name: 'Make the canary gate read per-region error rates' });
    await panel.getByRole('button', { name: /^Edit owner, link and priority/ }).click();
    await panel.getByLabel('Owner').fill('Platform team');
    await panel.getByLabel('Link to your tracker').fill('not a link');
    await expect(panel.getByText('A link has to start with http:// or https://.')).toBeVisible();
    await panel.getByLabel('Link to your tracker').fill('https://tracker.example.com/PLAT-9');
    await panel.getByRole('button', { name: 'Save' }).click();
    await expect.poll(() => stub.improvementPatches.length).toBe(2);
    expect(stub.improvementPatches[1]).toEqual({ id: 'imp-2', body: { ownerName: 'Platform team', linkUrl: 'https://tracker.example.com/PLAT-9', priority: 'p1' } });

    // The source lesson opens in place, from the panel's "From" line.
    await page.getByRole('button', { name: firstTitle, exact: true }).click();
    await page.getByRole('dialog', { name: firstTitle }).getByRole('link', { name: POOL.title }).click();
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

const wiki = (pagePath?: string): string => brain(`&view=wiki${pagePath ? `&page=${encodeURIComponent(pagePath)}` : ''}`);
/** The address bar's `page` parameter, decoded. */
const addressPage = (page: Page): string | null => new URL(page.url()).searchParams.get('page');

/** A row of the List is one line; opening it (its head is the row's first button) shows the rest, and the link to its wiki page. */
const openRow = (page: Page, title: string) => page.getByTestId('thought-row').filter({ hasText: title }).getByRole('button', { expanded: false }).first().click();

/**
 * "Download for Obsidian" and "Connect" are items of the toolbar's "Use elsewhere" menu; in a row as
 * narrow as a phone that menu is "More actions". Only one of the two is on the page.
 */
async function chooseElsewhere(page: Page, item: 'Download for Obsidian' | 'Connect'): Promise<void> {
  await page.getByRole('button', { name: /^(Use elsewhere|More actions)$/ }).click();
  await page.getByRole('menuitem', { name: item, exact: true }).click();
}

test.describe('the company second brain as a wiki', () => {
  test('the Wiki view opens at Start here, with the pages on the left and the links on request', async ({ page }) => {
    await stubApi(page);
    await signIn(page);
    await page.goto(brain());
    await page.getByRole('navigation', { name: 'How to show the second brain' }).getByRole('link', { name: 'Wiki', exact: true }).click();
    expect(new URL(page.url()).searchParams.get('view')).toBe('wiki');

    const article = page.getByTestId('wiki-page');
    await expect(article.getByRole('heading', { name: 'Start here', level: 2 })).toBeVisible();

    // The tree: top-level pages, folders with counts, Lessons open, a mark on each lesson.
    const tree = page.getByRole('navigation', { name: 'Pages of the wiki' });
    await expect(tree.getByRole('link', { name: 'Start here' })).toHaveAttribute('aria-current', 'page');
    await expect(tree.getByRole('button', { name: /^Lessons/ })).toHaveAttribute('aria-expanded', 'true');
    await expect(tree.getByRole('button', { name: /^Resources/ })).toHaveAttribute('aria-expanded', 'false');
    await expect(tree.getByRole('link', { name: new RegExp(`^${POOL.title}`) }).getByRole('img', { name: 'Established' })).toBeVisible();

    // A folder opens and closes.
    await tree.getByRole('button', { name: /^Resources/ }).click();
    await expect(tree.getByRole('link', { name: 'payments-db', exact: true })).toBeVisible();
    await tree.getByRole('button', { name: /^Resources/ }).click();
    await expect(tree.getByRole('link', { name: 'payments-db', exact: true })).toHaveCount(0);

    // The tree has no filter box of its own: the toolbar's "Find a page" is the wiki's one search.
    await expect(tree.getByRole('searchbox')).toHaveCount(0);
    await expect(page.getByRole('button', { name: /^Find a page/ })).toBeVisible();

    // What links to and from a page, and its graph, are folded behind "Links".
    const links = page.getByRole('button', { name: 'Links', exact: true });
    await expect(links).toHaveAttribute('aria-pressed', 'false');
    await expect(page.getByRole('complementary', { name: 'Links of this page' })).toHaveCount(0);
    await links.click();
    await expect(links).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByRole('complementary', { name: 'Links of this page' })).toBeVisible();
    await links.click();
    await expect(page.getByRole('complementary', { name: 'Links of this page' })).toHaveCount(0);

    // Start here links to the index by a bare name; the link opens in the view.
    await article.getByRole('link', { name: 'index' }).click();
    await expect(article.getByRole('heading', { name: 'index', level: 2 })).toBeVisible();
    expect(addressPage(page)).toBe('index.md');
  });

  test('from a lesson, a wiki link opens the quoted finding on its incident page, and Back returns', async ({ page }) => {
    const stub = await stubApi(page);
    await signIn(page);
    // A wiki page has an address: opening it shows that page.
    await page.goto(wiki(P_POOL));
    const article = page.getByTestId('wiki-page');
    await expect(article.getByRole('heading', { name: POOL.title, level: 2 })).toBeVisible();
    // The title is drawn once.
    await expect(article.getByRole('heading', { name: POOL.title })).toHaveCount(1);

    // Properties: a link, chips, yes or no, a readable date.
    const props = article.getByTestId('wiki-properties');
    await expect(props.getByRole('row', { name: /^Resource/ }).getByRole('link', { name: 'checkout-api' })).toBeVisible();
    await expect(props.getByRole('row', { name: /^Contested/ })).toContainText('No');
    await expect(props.getByRole('row', { name: /^Incidents/ }).getByRole('link')).toHaveCount(2);
    await expect(props.getByRole('row', { name: /^Tags/ })).toContainText('lesson/stability');
    await expect(props.getByRole('row', { name: /^Last confirmed/ }).locator('time')).toHaveAttribute('datetime', '2026-09-28');

    // The body: an external link opens in a new tab; a callout reads as a quote.
    const body = article.getByTestId('wiki-body');
    await expect(body.getByRole('link', { name: 'reliability handbook' })).toHaveAttribute('target', '_blank');
    await expect(body.locator('blockquote.wk-callout').first()).toContainText('pool exhausted, size=0');
    await expect(body.getByText('[!quote]')).toHaveCount(0);

    // The rail, opened with the toolbar's "Links": what links here with its line, what this links to, the local graph.
    await page.getByRole('button', { name: 'Links', exact: true }).click();
    const rail = page.getByRole('complementary', { name: 'Links of this page' });
    await expect(rail.getByRole('region', { name: 'Linked from' }).getByRole('listitem')).toHaveCount(7);
    await expect(rail.getByRole('region', { name: 'Linked from' }).getByText(`Refined ${POOL.title}`)).toBeVisible();
    await expect(rail.getByRole('region', { name: 'Links to' }).getByRole('listitem')).toHaveCount(5);
    const graph = rail.getByRole('group', { name: `Local graph: ${POOL.title} and 8 linked pages` });
    await expect(graph).toBeVisible();
    await expect(graph.getByRole('link')).toHaveCount(8);
    await expect(rail.getByRole('list', { name: 'What the colours mean' })).toContainText('Incident');

    // Follow the first quote to the exact finding on the incident's page.
    await body.getByRole('link', { name: 'Read this finding on ACME-41' }).first().click();
    await expect(article.getByRole('heading', { name: 'ACME-41 Checkout 5xx after a config change', level: 2 })).toBeVisible();
    expect(addressPage(page)).toBe(`${P_INC_41}#^ev-18`);
    const finding = page.locator('#wk-b-ev-18');
    await expect(finding).toHaveAttribute('data-target', 'true');
    await expect(finding).toContainText('pool exhausted, size=0');
    await expect(finding).toBeInViewport();
    // The block id names the quote and is never shown as text.
    await expect(article.getByText('^ev-18')).toHaveCount(0);
    await expect(page.locator('#wk-b-ev-23')).not.toHaveAttribute('data-target', 'true');
    expect(stub.pageReads).toEqual([P_POOL, P_INC_41]);

    // Back goes to the page it came from.
    await page.getByRole('button', { name: 'Back', exact: true }).click();
    await expect(article.getByRole('heading', { name: POOL.title, level: 2 })).toBeVisible();
    expect(addressPage(page)).toBe(P_POOL);

    // A neighbour in the graph is a link too, reachable with the keyboard.
    const node = graph.getByRole('link', { name: /^checkout-api\. Resource\./ });
    await node.focus();
    await page.keyboard.press('Enter');
    await expect(article.getByRole('heading', { name: 'checkout-api', level: 2 })).toBeVisible();
    expect(addressPage(page)).toBe(P_CHECKOUT);
  });

  test('an address with a block lands on it; an earlier title and a missing page are handled', async ({ page }) => {
    await stubApi(page);
    await signIn(page);
    await page.goto(brain(`&view=wiki&page=${encodeURIComponent(`${P_INC_41}#^ev-23`)}`));
    await expect(page.locator('#wk-b-ev-23')).toHaveAttribute('data-target', 'true');
    await expect(page.locator('#wk-b-ev-23')).toBeInViewport();
    await expect(page.getByTestId('wiki-page').getByRole('link', { name: 'Open the incident' })).toBeVisible();

    // An earlier title opens the page it became, says so quietly, and the address follows.
    await page.goto(wiki(POOL_OLD_PATH));
    await expect(page.getByTestId('wiki-redirect')).toHaveText('Opened from an earlier title: A pool of zero crash-loops checkout');
    await expect.poll(() => addressPage(page)).toBe(P_POOL);

    // A page that is not there: "No such page" with the nearest matches as links.
    await page.goto(wiki('lessons/A pool.md'));
    const article = page.getByTestId('wiki-page');
    await expect(article.getByRole('heading', { name: 'No such page' })).toBeVisible();
    await article.getByRole('link', { name: POOL.title }).click();
    await expect(article.getByRole('heading', { name: POOL.title, level: 2 })).toBeVisible();

    // A file that is not Markdown says what it is for and shows its text.
    await page.goto(wiki('views/Lessons.base'));
    await expect(article.getByText('This file is a table view for Obsidian.')).toBeVisible();
    await expect(article.locator('pre')).toContainText('name: Lessons by maturity');
  });

  test('the quick switcher finds a page by name with the keyboard', async ({ page }) => {
    await stubApi(page);
    await signIn(page);
    await page.goto(wiki(P_POOL));
    const article = page.getByTestId('wiki-page');
    await expect(article.getByRole('heading', { name: POOL.title, level: 2 })).toBeVisible();

    // Ctrl K opens it; with nothing typed it offers where to start and recent lessons.
    await page.keyboard.press('Control+k');
    const palette = page.getByRole('dialog', { name: 'Find a page' });
    await expect(palette).toBeVisible();
    const input = palette.getByRole('combobox', { name: 'Find a page' });
    await expect(input).toBeFocused();
    const options = palette.getByRole('option');
    await expect(options.first()).toContainText('Start here');
    await expect(options.nth(3)).toContainText(POOL.title);

    // Escape closes it and the page is unchanged.
    await page.keyboard.press('Escape');
    await expect(palette).toHaveCount(0);
    await expect(article.getByRole('heading', { name: POOL.title, level: 2 })).toBeVisible();

    // The button opens it too. Type, move with the arrows, Enter opens.
    await page.getByRole('button', { name: /^Find a page/ }).click();
    await input.fill('payments');
    await expect(options).toHaveCount(2);
    await expect(options.first()).toHaveAttribute('aria-selected', 'true');
    await expect(options.first()).toContainText('payments-db');
    await page.keyboard.press('ArrowDown');
    await expect(options.nth(1)).toHaveAttribute('aria-selected', 'true');
    await page.keyboard.press('ArrowDown');
    await expect(options.first()).toHaveAttribute('aria-selected', 'true');
    // Tab does not leave the palette.
    await page.keyboard.press('Tab');
    await expect(input).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(palette).toHaveCount(0);
    await expect(article.getByRole('heading', { name: 'payments-db', level: 2 })).toBeVisible();
    expect(addressPage(page)).toBe(P_DB);
    // The tree follows: the folder is open and the page is marked.
    await expect(page.getByRole('navigation', { name: 'Pages of the wiki' }).getByRole('link', { name: 'payments-db', exact: true })).toHaveAttribute('aria-current', 'page');
  });

  test('a lesson and its thought link to each other: wiki page, why panel, and back', async ({ page }) => {
    await stubApi(page);
    await signIn(page);

    // From the list, an open row offers the thought's wiki page.
    await page.goto(brain('&view=list'));
    await openRow(page, POOL.title);
    await page.getByRole('link', { name: `Open wiki page: ${POOL.title}` }).click();
    const article = page.getByTestId('wiki-page');
    await expect(article.getByRole('heading', { name: POOL.title, level: 2 })).toBeVisible();
    await expect.poll(() => addressPage(page)).toBe(P_POOL);
    // The row asked for the lesson by its entry id; once found, the address is the page's own.
    expect(new URL(page.url()).searchParams.get('entry')).toBeNull();

    // From the wiki page, "Why panel" opens the thought's why panel in the list.
    await article.getByRole('button', { name: 'Why panel' }).click();
    expect(new URL(page.url()).searchParams.get('view')).toBe('list');
    expect(new URL(page.url()).searchParams.get('thought')).toBe(POOL.id);
    expect(addressPage(page)).toBeNull();
    const row = page.getByTestId('thought-row').filter({ hasText: POOL.title });
    await expect(row.getByRole('region', { name: 'Why the brain believes this' })).toBeVisible();

    // Beside the map, the why panel carries the same link.
    await page.goto(brain(`&thought=${POOL.id}`));
    await page.getByRole('complementary', { name: 'The selected thought' }).getByRole('link', { name: 'Open wiki page' }).click();
    await expect(article.getByRole('heading', { name: POOL.title, level: 2 })).toBeVisible();

    // A thought with no page of its own opens the wiki, which says so and opens no other page in its place.
    await page.goto(brain('&view=list'));
    await openRow(page, NAT.title);
    await page.getByRole('link', { name: `Open wiki page: ${NAT.title}` }).click();
    await expect(article.getByRole('heading', { name: 'This lesson is not in the wiki', level: 2 })).toBeVisible();
    expect(new URL(page.url()).searchParams.get('entry')).toBe(NAT.id);
    expect(addressPage(page)).toBeNull();
  });

  test('a postmortem links to the incident page in the wiki', async ({ page }) => {
    await stubApi(page);
    await signIn(page);
    await page.goto(postmortem);
    const review = page.getByTestId('learning-review');
    await review.getByRole('link', { name: 'Open in the wiki' }).click();
    await expect(page.getByTestId('wiki-page').getByRole('heading', { name: 'ACME-47 Checkout errors after a canary deploy', level: 2 })).toBeVisible();
    // The link named the incident by its id; the Wiki view found its page and the address is now that page's.
    await expect.poll(() => addressPage(page)).toBe(P_INC_47);
    expect(new URL(page.url()).searchParams.get('incident')).toBeNull();
  });

  test('Download for Obsidian saves the archive and says what to do next', async ({ page }) => {
    const stub = await stubApi(page);
    await signIn(page);
    await page.goto(brain());
    // "Download for Obsidian" is an item of the "Use elsewhere" menu.
    const [download] = await Promise.all([page.waitForEvent('download'), chooseElsewhere(page, 'Download for Obsidian')]);
    expect(download.suggestedFilename()).toBe(ARCHIVE_NAME);
    expect(stub.archiveReads).toBe(1);
    // A saved archive is a short "Saved <file>" line (a toast); what to do next is behind its "Steps".
    const note = page.getByTestId('vault-download-note');
    await expect(note).toHaveText(new RegExp(`^Saved ${ARCHIVE_NAME}`));
    await expect(note.getByRole('heading', { name: 'What to do next' })).toHaveCount(0);
    await note.getByRole('button', { name: 'Steps' }).click();
    const steps = page.getByRole('dialog', { name: 'What to do with the archive' });
    await expect(steps.getByRole('listitem')).toHaveText(['Unpack the archive by opening it in Finder or File Explorer.', 'In Obsidian, choose "Open folder as vault" and pick the unpacked folder.', 'Start at the page called "Start here".']);
    await page.keyboard.press('Escape');
    await expect(steps).toHaveCount(0);
    await note.getByRole('button', { name: 'Dismiss' }).click();
    await expect(note).toHaveCount(0);
  });

  test('a download that fails says so plainly and offers to try again', async ({ page }) => {
    await stubApi(page);
    await signIn(page);
    await page.route('**/localhost:3001/o/acme/memory/vault/archive', (route) => route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ message: 'boom' }) }));
    await page.goto(brain());
    await chooseElsewhere(page, 'Download for Obsidian');
    const note = page.getByRole('alert').filter({ hasText: 'The download did not work' });
    await expect(note).toContainText('The server did not send the archive (500). Nothing was saved.');
    await expect(note.getByRole('button', { name: 'Try again' })).toBeVisible();
  });

  test('Connect explains remote connection, keeps the keyboard inside, and closes on Escape', async ({ page }) => {
    const stub = await stubApi(page);
    await signIn(page);
    await page.goto(wiki(P_START));
    // "Connect" is an item of the "Use elsewhere" menu; the dialog gives the focus back to the menu's button.
    const menu = page.getByRole('button', { name: 'Use elsewhere', exact: true });
    await chooseElsewhere(page, 'Connect');
    const dialog = page.getByRole('dialog', { name: 'Connect to the Company second brain' });
    await expect(dialog).toBeVisible();
    await expect(dialog.getByText('The connection reads the Company second brain and cannot change it.')).toBeVisible();
    // What a connected client can do is an InfoTip, not a list on the dialog. A click pins it open and a second one closes it.
    const canDo = dialog.getByRole('button', { name: 'What a connected client can do' });
    await canDo.click();
    await expect(dialog.getByText('Read-only: index, search, pages, recent changes.')).toBeVisible();
    await canDo.click();
    await expect(dialog.getByText('Read-only: index, search, pages, recent changes.')).toHaveCount(0);

    // The dialog opens on the address, which can be copied. It is the API base plus the organization.
    await expect(dialog.getByTestId('connector-address')).toHaveText('http://localhost:3001/o/acme/mcp');
    await expect(dialog.getByRole('button', { name: 'Copy the connector address' })).toBeVisible();

    // Under it, three tabs: the Claude app, Claude Code, and any other agent.
    await expect(dialog.getByRole('tab')).toHaveText(['Claude app', 'Claude Code', 'Other']);
    await expect(dialog.getByRole('tab', { name: 'Claude app' })).toHaveAttribute('aria-selected', 'true');
    await expect(dialog.getByRole('tabpanel').getByRole('listitem')).toHaveCount(3);
    await dialog.getByRole('tab', { name: 'Claude Code' }).click();
    await expect(dialog.getByTestId('connector-command')).toHaveText('claude mcp add --transport http landfall http://localhost:3001/o/acme/mcp');
    await expect(dialog.getByRole('button', { name: 'Copy the command' })).toBeVisible();
    await dialog.getByRole('tab', { name: 'Other' }).click();
    await expect(dialog.getByText('Other agents that support remote MCP servers take the same address.')).toBeVisible();
    await expect(dialog.getByRole('link', { name: 'Connected assistants' })).toHaveAttribute('href', /me=1.*tab=assistants/);
    await expect(dialog.getByRole('link', { name: 'the connector guide' })).toHaveAttribute('href', /\/integrations\/manager-connector#second-brain$/);
    // The connector answers on this deployment, so nothing says it is off.
    await expect(dialog.getByText(/switched off/)).toHaveCount(0);

    // Focus starts inside and Tab never leaves the dialog.
    for (let i = 0; i < 12; i++) {
      await page.keyboard.press('Tab');
      expect(await dialog.evaluate((el) => el.contains(document.activeElement))).toBe(true);
    }
    await page.keyboard.press('Shift+Tab');
    expect(await dialog.evaluate((el) => el.contains(document.activeElement))).toBe(true);

    // Escape closes it and the focus returns to the button that opened the menu.
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
    await expect(menu).toBeFocused();

    // A deployment with the connector switched off says so.
    stub.assistantsStatus = 404;
    await page.reload();
    await chooseElsewhere(page, 'Connect');
    await expect(page.getByRole('dialog', { name: 'Connect to the Company second brain' }).getByText(/The connector is switched off for this deployment/)).toBeVisible();
  });

  test('on a phone the pages are a drawer and nothing scrolls sideways', async ({ page }) => {
    await page.setViewportSize({ width: 400, height: 900 });
    await stubApi(page);
    await signIn(page);
    await page.goto(wiki(P_POOL));
    const article = page.getByTestId('wiki-page');
    await expect(article.getByRole('heading', { name: POOL.title, level: 2 })).toBeVisible();
    const tree = page.getByTestId('wiki-tree');
    await expect(tree).toBeHidden();
    const toggle = page.getByRole('button', { name: /^Pages/ });
    await toggle.click();
    await expect(toggle).toHaveAttribute('aria-expanded', 'true');
    await expect(tree).toBeVisible();
    await tree.getByRole('link', { name: 'Start here' }).click();
    await expect(article.getByRole('heading', { name: 'Start here', level: 2 })).toBeVisible();
    await expect(tree).toBeHidden();
    // The rail, once "Links" is on, sits under the page.
    await page.getByRole('button', { name: 'Links', exact: true }).click();
    const railTop = (await page.getByTestId('wiki-rail').boundingBox())?.y ?? 0;
    const pageBottom = await article.evaluate((el) => el.getBoundingClientRect().bottom);
    expect(railTop).toBeGreaterThanOrEqual(pageBottom);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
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

      // A phone opens the list, so the map is asked for by name.
      await page.goto(brain('&view=map'));
      await expect(page.getByRole('group', { name: 'Mind map centred on Second brain' })).toBeVisible();
      await shot('map');

      // Beside the map, the thought's panel; a phone would open the list, where the panel is inside the row.
      await page.goto(brain(`&view=map&thought=${POOL.id}`));
      await expect(page.getByRole('complementary', { name: 'The selected thought' }).getByText('Used in')).toBeVisible();
      await shot('why-panel');

      await page.goto(brain('&view=list'));
      await expect(page.getByTestId('thought-row').first()).toBeVisible();
      await shot('list');

      // The graph moved to the Architecture page (specs/20261018-ui-overhaul, T075); its side panel is
      // docked from 1280 px and a drawer below that, and carries the same why content.
      await page.goto(`/?org=1&slug=${SLUG}&tab=architecture&view=graph`);
      const edge = page.getByRole('button', { name: /^checkout-api depends on payments-db\./ });
      await edge.focus();
      await page.keyboard.press('Enter');
      await expect(page.getByTestId('architecture-panel').getByText('How it changed')).toBeVisible();
      await page.mouse.move(0, 0);
      await shot('architecture-edge');

      await page.goto(brain('&view=improvements'));
      await expect(page.getByRole('checkbox', { name: /^Mark done:/ }).first()).toBeVisible();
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

// The pictures in specs/20261002-second-brain-vault/screens/. Off by default,
// like the block above.
test.describe('screenshots of the wiki (VAULT_SCREENS=1)', () => {
  test.skip(!process.env.VAULT_SCREENS, 'set VAULT_SCREENS=1 to retake the screenshots');

  for (const width of [1280, 400]) {
    test(`the wiki at ${width} px, with no sideways page scroll`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      await stubApi(page);
      await signIn(page);
      const noSidewaysScroll = async (name: string): Promise<void> => {
        const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
        expect(overflow, `${name} at ${width} px scrolls sideways`).toBeLessThanOrEqual(0);
      };
      /** The whole page: the window is made as tall as the page first. */
      const whole = async (name: string): Promise<void> => {
        await noSidewaysScroll(name);
        const height = await page.evaluate(() => document.documentElement.scrollHeight);
        await page.setViewportSize({ width, height: Math.max(900, height) });
        await page.screenshot({ path: path.join(VAULT_SCREENS, `${name}-${width}.png`) });
        await page.setViewportSize({ width, height: 900 });
      };
      /** What the window shows right now: a scroll position, a dialog. */
      const asSeen = async (name: string): Promise<void> => {
        await noSidewaysScroll(name);
        await page.screenshot({ path: path.join(VAULT_SCREENS, `${name}-${width}.png`) });
      };

      const article = page.getByTestId('wiki-page');
      await page.goto(wiki(P_POOL));
      await expect(article.getByRole('heading', { name: POOL.title, level: 2 })).toBeVisible();
      // The links and the local graph are behind the toolbar's "Links".
      await page.getByRole('button', { name: 'Links', exact: true }).click();
      await expect(page.getByRole('group', { name: /^Local graph/ })).toBeVisible();
      await page.mouse.move(0, 0);
      await whole('wiki-lesson');

      // An incident page, scrolled to the finding the address names.
      await page.goto(brain(`&view=wiki&page=${encodeURIComponent(`${P_INC_41}#^ev-23`)}`));
      await expect(page.locator('#wk-b-ev-23')).toHaveAttribute('data-target', 'true');
      await expect(page.locator('#wk-b-ev-23')).toBeInViewport();
      await page.waitForTimeout(300);
      await asSeen('wiki-incident-evidence');

      await page.goto(wiki(P_POOL));
      await expect(article.getByRole('heading', { name: POOL.title, level: 2 })).toBeVisible();
      await page.keyboard.press('Control+k');
      const palette = page.getByRole('dialog', { name: 'Find a page' });
      await palette.getByRole('combobox').fill('check');
      await expect(palette.getByRole('option').first()).toContainText('checkout-api');
      await page.waitForTimeout(300);
      await asSeen('quick-switcher');
      await page.keyboard.press('Escape');

      await chooseElsewhere(page, 'Connect');
      const connect = page.getByRole('dialog', { name: 'Connect to the Company second brain' });
      // The dialog opens on the address; the picture shows the Claude Code tab, which has the command.
      await expect(connect.getByTestId('connector-address')).toBeVisible();
      await connect.getByRole('tab', { name: 'Claude Code' }).click();
      await expect(connect.getByTestId('connector-command')).toBeVisible();
      await page.waitForTimeout(300);
      await asSeen('connect-dialog');
      await page.keyboard.press('Escape');

      // The two things around the wiki: what the page says after a download,
      // and the link from a thought to its wiki page.
      await page.goto(brain('&view=list'));
      await expect(page.getByTestId('thought-row').first()).toBeVisible();
      await Promise.all([page.waitForEvent('download'), chooseElsewhere(page, 'Download for Obsidian')]);
      await expect(page.getByTestId('vault-download-note')).toBeVisible();
      await page.mouse.move(0, 0);
      await whole('download-note-and-list');
    });
  }
});

// The two pictures the docs site shows (see the header for the build they need).
test.describe('pictures for the docs site (DOCS_SCREENS=1)', () => {
  test.skip(!process.env.DOCS_SCREENS, 'set DOCS_SCREENS=1 to retake the docs pictures');

  test('the Wiki view on a lesson, and the Connect dialog', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 1120 });
    await stubApi(page);
    await signIn(page);
    await page.goto(wiki(P_POOL));
    await expect(page.getByTestId('wiki-page').getByRole('heading', { name: POOL.title, level: 2 })).toBeVisible();
    await page.getByRole('button', { name: 'Links', exact: true }).click();
    await expect(page.getByRole('group', { name: /^Local graph/ })).toBeVisible();
    await page.mouse.move(0, 0);
    await page.screenshot({ path: path.join(DOCS_IMAGES, 'wiki-lesson.jpg'), type: 'jpeg', quality: 86 });

    await page.setViewportSize({ width: 1280, height: 900 });
    await chooseElsewhere(page, 'Connect');
    const dialog = page.getByRole('dialog', { name: 'Connect to the Company second brain' });
    // The picture must show an address a reader can use, never a developer's machine.
    await expect(dialog.getByTestId('connector-address')).not.toContainText('localhost');
    await page.waitForTimeout(300);
    await page.screenshot({ path: path.join(DOCS_IMAGES, 'connect-dialog.jpg'), type: 'jpeg', quality: 86 });
  });
});

