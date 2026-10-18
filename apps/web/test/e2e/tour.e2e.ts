// tour.e2e.ts — a visual tour of every screen feature 048 reworked.
//
// WHY THIS EXISTS: `playwright.config.ts`'s own header records that the 019
// dashboard and 020 voice UI were validated by TYPECHECK ONLY — nothing
// asserted that any of it rendered. Feature 048 moved essentially all of the
// product's chrome (a new persistent rail, a rebuilt incident header, a deleted
// side menu, new Settings sub-sections) across three concurrently-edited
// stylesheets. Typecheck cannot see a layout collision.
//
// It stubs the API at the network boundary rather than running `core-api`, so
// it needs no database, no docker, and — the point — no account and no
// password. Every response below is a fixture, and the app cannot tell the
// difference: it is exercising the real production bundle (`vite preview`),
// real routing, real components, real CSS.
//
// Run:  pnpm exec playwright test --config apps/web/playwright.config.ts tour
// Shots land in `apps/web/test/e2e/__screenshots__/`.
import path from 'node:path';
import { test, expect, type Page } from '@playwright/test';

const SLUG = 'acme';
const INCIDENT = '019fb74a-f5a3-7f40-92ca-d30af26ff766';
// Absolute, not cwd-relative: Playwright runs from the repo root, so a relative
// path would scatter these outside apps/web.
const SHOTS = path.join(__dirname, '__screenshots__');

const ME = {
  displayName: 'Jonathan Pick',
  email: 'jonathan@acme.com',
  kind: 'member',
  sessionOrganization: { slug: SLUG, name: 'Acme' },
};

const METRICS = {
  totalIncidents: 47,
  openIncidents: 2,
  resolvedIncidents: 45,
  mttaMs: 240_000,
  mttrMs: 4_920_000,
  bySeverity: { sev1: 3, sev2: 11, sev3: 33 },
  byStatus: { investigating: 2, resolved: 45 },
};

const INCIDENTS = [
  {
    id: INCIDENT,
    createdAt: '2026-08-03T09:14:00.000Z',
    number: 42,
    displayId: 'Acme 42',
    title: 'CloudFront 5xx spike on checkout',
    status: 'investigating',
    severity: 'sev2',
  },
  {
    id: '019fb74a-0000-7f40-92ca-d30af26ff700',
    createdAt: '2026-08-01T22:03:00.000Z',
    number: 41,
    displayId: 'Acme 41',
    title: 'Elevated p99 on the search cluster',
    status: 'resolved',
    severity: 'sev3',
  },
];

const BAR = {
  corroborators: 1,
  requireHumanInChain: true,
  requireMemberCorroborator: false,
  verificationSubstitutesOneCorroborator: true,
};
const BARS = { observation: BAR, correlation: BAR, causal: BAR, directive: BAR };
const POLICY = {
  kind: 'incident',
  bars: BARS,
  freshnessMs: 1_800_000,
  demoteOnStale: false,
  autoAdmitVerifiedObservations: true,
};

/** `ClaimsView` — the 034 admission gate, STUBBED OFF for this tour. The
 * shipped default is ON (Main-Context Governance FR-027); the tour never
 * stages a claim, so an off gate keeps the stubbed feed free of staging
 * affordances the walkthrough does not visit. A scenario choice, not the
 * product default. */
const CLAIMS = {
  claims: [],
  admittedSeqs: [],
  staleSeqs: [],
  pendingStagedCount: 0,
  engagementOpen: true,
  gateEnabled: false,
  policy: POLICY,
};

/** `AdmissionPolicyView` — the org-settings form reads `defaults[kind]`. */
const ADMISSION_POLICY = {
  enabled: false,
  kinds: {},
  defaults: {
    incident: POLICY,
    feature: POLICY,
    security: POLICY,
    'network-op': POLICY,
    change: POLICY,
  },
  floor: { bars: BARS, maxAgentOnlyClass: 'correlation', autoAdmitOnlyClass: 'observation' },
  productEnabled: false,
};

/** `VettingProjection` / `PathConfidence` / `VettingFeed` (029). */
const VETTING = { items: [], quarantinedSeqs: [], incidentOpen: true };
const VETTING_FEED = { feed: [], underReview: [], quarantinedSeqs: [] };

/**
 * One handler for the whole API. Anything not matched returns an empty object
 * rather than failing the page — the goal is a faithful screenshot, not a
 * behavioural assertion, and an unstubbed call should degrade the way a real
 * empty response would.
 */
async function stubApi(page: Page): Promise<void> {
  await page.route('**/localhost:3001/**', async (route) => {
    const url = new URL(route.request().url());
    const p = url.pathname;
    const json = (body: unknown) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });

    if (p === '/me') return json(ME);
    if (p === '/me/organizations') {
      // The role is load-bearing since settings scoping (20260904-091743):
      // without it `useMyRole` reports a non-admin and the Settings tab renders
      // "managed by admins" instead of its sections.
      return json([
        { slug: SLUG, name: 'Acme', role: 'owner' },
        { slug: 'globex', name: 'Globex', role: 'responder' },
      ]);
    }
    if (p.endsWith('/metrics')) return json(METRICS);
    // The Overview home reads its stats and panels from one request.
    if (p.endsWith('/overview')) return json({ metrics: METRICS, incidents: [], improvements: [], memory: [], unavailable: [] });
    if (p.endsWith(`/incidents/${INCIDENT}/state`)) {
      return json({
        incidentId: INCIDENT,
        state: {
          number: 42,
          displayId: 'Acme 42',
          title: 'CloudFront 5xx spike on checkout',
          severity: 'sev2',
          status: 'investigating',
          selfMonitoring: false,
        },
      });
    }
    if (p.endsWith('/events')) return json([]);
    // Keyset-paginated envelope (main's scale hardening, #122) — NOT a bare
    // array. A POST to the same path still mints one incident.
    if (p.endsWith('/incidents')) {
      return route.request().method() === 'POST'
        ? json(INCIDENTS[0])
        : json({ items: INCIDENTS, nextCursor: null });
    }
    if (p.endsWith('/integrations')) return json({ providers: [] });
    if (p.endsWith('/slo')) return json([]);
    if (p.endsWith('/claims')) return json(CLAIMS);
    if (p.endsWith('/admission-policy')) return json(ADMISSION_POLICY);
    if (p.endsWith('/widgets')) return json([]);
    if (p.endsWith('/presence')) return json([]);
    if (p.endsWith('/vetting')) return json(VETTING);
    // Main-Context Governance (20260903-101046): the tab strip's Context badge
    // reads `status.waiting`, so this must be a projection, not `{}`.
    if (p.endsWith('/governance')) {
      return json({ status: { inContext: 0, waiting: 0, removed: 0, lastChangeSeq: 0, gateMode: 'on' }, items: [], transitions: [], roster: [] });
    }
    // Task #251's per-participant attention projection: the header reads
    // `counts.total`, so an empty object here crashed the whole war room.
    if (p.endsWith('/vetting/attention')) {
      return json({
        participant: { displayName: ME.displayName, kind: 'member' },
        votesAwaited: [],
        flaggedOwnContext: [],
        expiringClaims: [],
        counts: { votesAwaited: 0, flaggedOwnContext: 0, expiringClaims: 0, total: 0 },
        incidentOpen: true,
      });
    }
    if (p.endsWith('/vetting/feed')) return json(VETTING_FEED);
    if (p.endsWith('/vetting/paths')) return json([]);
    // The guided-demo overlay is `position: fixed` and would cover every
    // screenshot, so this org has no demo.
    if (p.endsWith('/demo')) return route.fulfill({ status: 404, body: '' });
    // No on-call schedule and no postmortem draft in this org: both hooks
    // treat a 404 as "nothing yet", whereas an empty object crashes them.
    if (p.includes('/oncall/')) return route.fulfill({ status: 404, body: '' });
    // Business impact is off for this org: the route does not exist (the panel reads a 404 as "feature off").
    if (p.endsWith('/business-impact')) return route.fulfill({ status: 404, body: '' });
    if (p.includes('/postmortem')) return route.fulfill({ status: 404, body: '' });
    // The Settings tab's default section (Members) lists people, invitations and who gave contact details.
    if (p.endsWith('/members/contact-status')) return json({ items: [] });
    if (p.endsWith('/members')) return json({ items: [{ userId: 'u-1', displayName: 'Dana Ops', role: 'owner' }] });
    if (p.endsWith('/invitations')) return json([]);
    // STUB_DEBUG=1 lists what fell through to `{}`, the first place to look when a page goes white.
    if (process.env.STUB_DEBUG) console.log('[stub-miss]', route.request().method(), p);
    return json({});
  });
}

/** A session, without an account: the app only ever reads this key. */
async function signIn(page: Page): Promise<void> {
  await page.addInitScript(() => {
    window.localStorage.setItem('landfall.accessToken', 'e2e-tour-token');
  });
}

test.describe('feature 048 — visual tour', () => {
  test.beforeEach(async ({ page }) => {
    // A page error is a white screen: fail with its cause instead of an assertion about missing text.
    page.on('pageerror', (e) => {
      throw e;
    });
    await stubApi(page);
    await page.setViewportSize({ width: 1440, height: 900 });
  });

  // ── signed OUT: the conversion screens ──────────────────────────────────
  // Sign-in is ONE screen now: email + password. The org-first picker this
  // used to assert is gone — you are put in your own organization rather than
  // asked to name it (the session is pinned to it server-side at login).
  test('01 — sign in (signed out)', async ({ page }) => {
    await page.goto('/');
    await expect(page.getByRole('heading', { name: /sign in to landfall/i })).toBeVisible();
    await expect(page.getByLabel(/email/i)).toBeVisible();
    await expect(page.getByLabel(/password/i)).toBeVisible();
    await page.screenshot({ path: `${SHOTS}/01-signin.png`, fullPage: true });
  });

  test('02 — register, reached via the marketing CTA', async ({ page }) => {
    await page.goto('/?start=create');
    await expect(page.getByRole('heading', { name: /create your account/i })).toBeVisible();
    await page.screenshot({ path: `${SHOTS}/02-register.png`, fullPage: true });
  });

  // ── signed IN: the reworked chrome ──────────────────────────────────────
  test('03 — org dashboard, overview', async ({ page }) => {
    await signIn(page);
    await page.goto(`/?org=1&slug=${SLUG}`);
    await expect(page.getByRole('navigation', { name: 'Landfall' })).toBeVisible();
    await page.screenshot({ path: `${SHOTS}/03-dashboard-overview.png`, fullPage: true });
  });

  test('04 — dashboard, incidents', async ({ page }) => {
    await signIn(page);
    await page.goto(`/?org=1&slug=${SLUG}&tab=incidents`);
    await expect(page.getByText(/CloudFront 5xx spike/)).toBeVisible();
    await page.screenshot({ path: `${SHOTS}/04-dashboard-incidents.png`, fullPage: true });
  });

  test('05 — dashboard, settings', async ({ page }) => {
    await signIn(page);
    await page.goto(`/?org=1&slug=${SLUG}&tab=settings`);
    // Assert real content, not just a 200. The first version of this spec had
    // no assertion here at all and passed green while the page was a WHITE
    // SCREEN — a crash in `AdmissionPolicyConfig` had unmounted the tree.
    await expect(page.getByRole('heading', { name: 'Settings' })).toBeVisible();
    await expect(page.getByRole('navigation', { name: 'Settings sections' }).getByText('Sign-in and SSO')).toBeVisible();
    await page.screenshot({ path: `${SHOTS}/05-dashboard-settings.png`, fullPage: true });
  });

  // NB: no `fullPage` on the war room — `.wr-root` is `position: fixed`, so the
  // document has no scroll height and a full-page capture comes out blank.
  test('06 — war room', async ({ page }) => {
    await signIn(page);
    await page.goto(`/?warroom=1&slug=${SLUG}&incident=${INCIDENT}`);
    await expect(page.getByRole('navigation', { name: 'Landfall' })).toBeVisible();
    // The 048 display-id fix: the header must show the real id, never the bare
    // fallback word "Incident" that a null org name used to produce.
    await expect(page.getByText('Acme 42')).toBeVisible();
    await expect(page.getByRole('link', { name: /incidents/i }).first()).toBeVisible();
    await page.screenshot({ path: `${SHOTS}/06-warroom.png` });
  });

  test('07 — war room, narrow viewport', async ({ page }) => {
    await signIn(page);
    await page.setViewportSize({ width: 700, height: 900 });
    await page.goto(`/?warroom=1&slug=${SLUG}&incident=${INCIDENT}`);
    // Under 720px a room has one pane at a time and the app's bottom bar gives way to the room's own
    // pane switch (specs/20261018-ui-overhaul T034), and the incident's own controls must survive with it.
    await expect(page.getByRole('navigation', { name: 'Room views' })).toBeVisible();
    await expect(page.getByRole('button', { name: /start investigation/i }).first()).toBeVisible();
    await page.screenshot({ path: `${SHOTS}/07-warroom-narrow.png` });
  });

  test('08 — signed out, deep link is guarded', async ({ page }) => {
    // No token: the 048 guard must refuse to render a war room for a stranger.
    await page.goto(`/?warroom=1&slug=${SLUG}&incident=${INCIDENT}`);
    await expect(page.getByRole('heading', { name: /sign in to landfall/i })).toBeVisible();
    await page.screenshot({ path: `${SHOTS}/08-guarded.png`, fullPage: true });
  });

  test('09 — /o/:slug path serves the org dashboard', async ({ page }) => {
    // `Organization.workspaceUrl` and the emails have minted this shape all
    // along; the SPA now parses it instead of dumping it on the sign-in screen.
    await signIn(page);
    await page.goto(`/o/${SLUG}`);
    await expect(page.getByRole('navigation', { name: 'Landfall' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Home' })).toBeVisible();
  });

  test('10 — an emailed share link lands on the join page, not the picker', async ({ page }) => {
    // The exact path `IncidentShareService.mint` emits. The ticket is a fake
    // JWT whose payload decodes (display only) — the page must offer both the
    // "continue as" path and the named-guest path while signed out.
    const payload = Buffer.from(
      JSON.stringify({ email: 'jonathan@acme.com', slug: SLUG, incidentId: INCIDENT }),
    ).toString('base64url');
    await page.goto(`/o/${SLUG}/incidents/${INCIDENT}/share/redeem?ticket=x.${payload}.y`);
    await expect(page.getByRole('heading', { name: /join this incident/i })).toBeVisible();
    await expect(page.getByRole('button', { name: /continue as jonathan@acme\.com/i })).toBeVisible();
    await expect(page.getByLabel(/your name/i)).toBeVisible();
    await page.screenshot({ path: `${SHOTS}/10-redeem-share.png`, fullPage: true });
  });
});
