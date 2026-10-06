#!/usr/bin/env node
// create-dashboards.mjs: builds the saved review surfaces (feature 102, FR-021;
// the paid POC dashboard added 2026-10-06 for the paid-test measurement, M7).
//
// WHY A SCRIPT RATHER THAN CLICKING: feature 038 recorded "a saved funnel
// dashboard nobody has built" as an open item for months, and feature 099
// inherited it. A dashboard assembled by hand is not reproducible, cannot be
// reviewed, and quietly drifts from the event canon it is supposed to read. This
// is checked in, so the definition of "how we look at the product" lives beside
// the definition of what we record.
//
// IDEMPOTENT: re-running finds each dashboard by name and updates its tiles
// rather than creating a second one. The match ignores how a dash in the name
// was written (`sameName`), so the product dashboard, created under a name
// with a dash in it, is found and renamed in place.
//
// Usage:
//   POSTHOG_PERSONAL_API_KEY=phx_... node libs/product-analytics/scripts/create-dashboards.mjs
//   node libs/product-analytics/scripts/create-dashboards.mjs --print   (no key, no network)
//
// The key must be a PERSONAL API key with project read+write scope. The
// `phc_...` project key baked into the SPA bundles is write-only ingestion and
// deliberately cannot do this. `--print` writes every dashboard and tile
// definition to stdout and exits, so a change can be reviewed without touching
// PostHog.

const HOST = process.env.POSTHOG_HOST ?? 'https://us.posthog.com';
const PROJECT = process.env.POSTHOG_PROJECT_ID ?? '536427';
const KEY = process.env.POSTHOG_PERSONAL_API_KEY;
const PRINT_ONLY = process.argv.includes('--print');

if (!KEY && !PRINT_ONLY) {
  console.error(
    'POSTHOG_PERSONAL_API_KEY is not set.\n' +
      'Create one at ' + HOST + '/settings/user-api-keys with project read+write scope.\n' +
      'The phc_... key in the SPA bundles is write-only ingestion and cannot be used here.\n' +
      'Run with --print to see the definitions without a key.',
  );
  process.exit(2);
}

const LAST_30 = '-30d';
const LAST_90 = '-90d';

// PostHog retired the legacy `filters` shape for insight creation: it answers
// 403 "Creating or updating insights with legacy filters is not available for
// this user" (observed 2026-08-11). Everything below therefore uses the query
// schema. These helpers keep the tile definitions readable rather than turning
// each one into thirty lines of nested `kind` fields.

/** Exclude synthetic records. Roughly seven of ten organizations today are demo
 * fixtures or created by an automated onboarding check, so a usage number that
 * includes them is simply wrong (FR-015). */
const REAL_ONLY = [{ key: 'is_demo', type: 'event', operator: 'exact', value: ['false'] }];

/** An event property filter: `value` is one value or a list (any of them). */
const prop = (key, value) => ({
  key,
  type: 'event',
  operator: 'exact',
  value: Array.isArray(value) ? value : [value],
});

/** A series step: an event name, or `{ event, name, properties }`. */
const node = (step) => {
  const { event, name, properties } = typeof step === 'string' ? { event: step } : step;
  return {
    kind: 'EventsNode',
    event,
    name: event,
    ...(name ? { custom_name: name } : {}),
    math: 'total',
    ...(properties ? { properties } : {}),
  };
};

const series = (...steps) => steps.map(node);

const trends = ({ events, dateFrom, dateTo, interval = 'day', display, breakdown, properties }) => ({
  kind: 'InsightVizNode',
  source: {
    kind: 'TrendsQuery',
    series: series(...events),
    dateRange: { date_from: dateFrom, ...(dateTo ? { date_to: dateTo } : {}) },
    interval,
    ...(display ? { trendsFilter: { display } } : {}),
    ...(breakdown
      ? { breakdownFilter: { breakdown, breakdown_type: 'event' } }
      : {}),
    ...(properties ? { properties } : {}),
  },
});

/**
 * A funnel. `breakdown` reads its value from step `breakdownStep` (0 = the
 * first step), so a funnel that starts at a paid landing can be split by the
 * campaign that landing carried even though later steps carry no codes.
 */
const funnel = ({ events, dateFrom, dateTo, breakdown, breakdownStep = 0, window }) => ({
  kind: 'InsightVizNode',
  source: {
    kind: 'FunnelsQuery',
    series: series(...events),
    dateRange: { date_from: dateFrom, ...(dateTo ? { date_to: dateTo } : {}) },
    funnelsFilter: {
      funnelVizType: 'steps',
      ...(window ? { funnelWindowInterval: window.interval, funnelWindowIntervalUnit: window.unit } : {}),
      ...(breakdown ? { breakdownAttributionType: 'step', breakdownAttributionValue: breakdownStep } : {}),
    },
    ...(breakdown ? { breakdownFilter: { breakdown, breakdown_type: 'event' } } : {}),
  },
});

/** The product dashboard's tiles. `query` is PostHog's insight query schema
 * (see helpers above). */
const PRODUCT_INSIGHTS = [
  // ── The question the operator has actually asked, more than once ──────────
  {
    name: 'Sign-in: attempts, successes, failures',
    description:
      'Until feature 102 there was no sign-in event of any kind, so this was unanswerable. ' +
      'A gap between attempts and successes is the loudest churn signal the product has.',
    query: trends({
      events: ['signin.attempted', 'signin.succeeded', 'signin.failed'],
      dateFrom: LAST_30,
      display: 'ActionsLineGraph',
    }),
  },
  {
    name: 'Sign-in failures by reason',
    description:
      'The reason is recorded on the server and never returned to the browser: feature 045 ' +
      'deliberately makes an unknown organization byte-identical to a wrong password, so the ' +
      'client could only ever have reported "rejected".',
    query: trends({
      events: ['signin.failed'],
      dateFrom: LAST_30,
      display: 'ActionsBarValue',
      breakdown: 'reason',
    }),
  },

  // ── Acquisition, end to end, spanning both owners of the canon ────────────
  {
    name: 'Golden path: landing to first incident',
    description:
      'Spans both halves of the event canon: the first two steps are browser-emitted, the rest ' +
      'are server-emitted, which is why the later steps survive an ad-blocker.',
    query: funnel({
      events: [
        'landing.viewed',
        'landing.cta_clicked',
        'signup.completed',
        'org.created',
        'incident.created',
      ],
      dateFrom: LAST_90,
    }),
  },
  {
    name: 'Registrations by method',
    description:
      'Invitation-based registration was invisible for weeks because the only call site was one ' +
      'React component. Emitted from the server now, so every route to an account is counted.',
    query: trends({
      events: ['signup.completed'],
      dateFrom: LAST_90,
      display: 'ActionsBarValue',
      breakdown: 'method',
    }),
  },

  // ── Whether the product is actually used ─────────────────────────────────
  {
    name: 'War room: who is doing the work',
    description:
      'author_kind is read from the timeline event actorType, so it cannot be wrong. Both a ' +
      'human and an agent posting in one incident is the premise of the product working. ' +
      'Demo and seeded incidents excluded.',
    query: trends({
      events: ['warroom.message_posted'],
      dateFrom: LAST_30,
      display: 'ActionsLineGraph',
      breakdown: 'author_kind',
      properties: REAL_ONLY,
    }),
  },
  {
    name: 'Agent activity (real incidents only)',
    description: 'Findings posted and widgets rendered, excluding demo and seeded incidents.',
    query: trends({
      events: ['agent.finding_posted', 'widget.rendered'],
      dateFrom: LAST_30,
      interval: 'week',
      properties: REAL_ONLY,
    }),
  },
  {
    name: 'Incidents: real vs demo',
    description:
      'Roughly seven of ten organizations today are demo fixtures or created by an automated ' +
      'check. Any usage number that does not split this is wrong.',
    query: trends({
      events: ['incident.created'],
      dateFrom: LAST_90,
      interval: 'week',
      breakdown: 'is_demo',
    }),
  },
  {
    name: 'How long incidents stay open',
    description:
      'Banded rather than exact, because an exact open/close pair could be correlated against a ' +
      "customer's own records to re-identify a specific incident.",
    query: trends({
      events: ['incident.resolved'],
      dateFrom: LAST_90,
      display: 'ActionsBarValue',
      breakdown: 'duration_band',
    }),
  },

  // ── The top of the real onboarding funnel ────────────────────────────────
  {
    name: 'Documentation pages read',
    description:
      'The docs site is the install entry point and had no analytics at all until feature 102. ' +
      'Route patterns only, and no visitor identifier is issued there at all.',
    query: trends({
      events: ['docs.page_viewed'],
      dateFrom: LAST_30,
      display: 'ActionsBarValue',
      breakdown: 'route',
    }),
  },
];


// ── Landfall: paid POC (paid-test measurement, 2026-10-06, M7) ──────────────
//
// The 21-day paid test (19 Oct to 8 Nov 2026) plus its 7-day activation
// window. Every tile reads first-party counts only: there is no ad pixel and no
// Conversions API (operator decision D5), so platform numbers (spend,
// impressions, reach, frequency, clicks, CTR, CPC), GitHub signals and the
// qualified-conversation log come from the operator's CSV exports and are
// merged with these tiles offline. They cannot be PostHog tiles.

/** The flight, and the flight plus the activation window. */
const POC_FROM = '2026-10-19';
const POC_FLIGHT_TO = '2026-11-08';
const POC_ACTIVATION_TO = '2026-11-15';

/** A landing from a paid ad: every paid URL carries utm_medium=paid_social. */
const PAID_LANDING = { event: 'landing.viewed', name: 'Paid landing', properties: [prop('utm_medium', 'paid_social')] };

/** The three CTA families of the plan (H3). Ids as the landing page carries
 * them after the 2026-10-06 rewrite (CtaId in src/events.ts). */
const CTA_SELF_SERVE = ['hero_primary', 'mid_cta', 'nav_signup', 'menu_signup', 'footer_cta'];
const CTA_WALKTHROUGH = ['hero_walkthrough', 'footer_walkthrough'];
const CTA_CLI_GITHUB = ['cli_repo', 'byoa_github', 'footer_github', 'byoa_quickstart'];

const ctaStep = (name, ids) => ({ event: 'landing.cta_clicked', name, properties: [prop('cta', ids)] });

const POC_DESCRIPTION = [
  'Built by libs/product-analytics/scripts/create-dashboards.mjs. Edit the script, not the dashboard.',
  'Flight 19 Oct to 8 Nov 2026, activation window to 15 Nov, preliminary readout 10 Nov, final 16 Nov.',
  'Spend, impressions, reach, frequency, clicks, CTR and CPC per code come from the Reddit and LinkedIn CSV exports and are merged offline, as are GitHub release downloads and the qualified-conversation log. There is no ad pixel.',
  'Pre-registered rules, applied mechanically; any deviation is written down:',
  'Tracking gate (any day): a code with platform clicks and zero paid landings, or any click id, $session_entry_url or full landing URL in a PostHog payload, pauses every ad until fixed.',
  'Days 1 to 7: no edits. Day 14 is a look, not a decision. Budgets stay even to day 21.',
  'H1 message: pooled Reddit CTR over n_eff (reach, or impressions/2) of 0.5% or more is above band, under 0.2% is below band, between is in band.',
  'H2 angle (SRE/platform cluster, day 21): a winner is significantly above both other angles (|z| > 2.394), at least 1.25x their CTR, not significantly reversed in the sysadmin/network cluster, and has paid landings per platform click of at least half the others mean. A loser is significantly below both. Otherwise no call.',
  'H3 page: share of paid landings that click a self-serve CTA, Wilson 95% interval, on at least 200 paid landings: 5% or more is good, under 2% fails, under 200 landings is not evaluable.',
  'H4 signup: under 50% of paid signup.completed reaching org.created, on 10 or more completions, means fix signup before any new spend. Fewer than 10 is a description, not a verdict. Zero paid orgs alone is never a kill.',
  'Activation: paid orgs with no non-demo incident within 7 days is a product problem; pause paid until fixed.',
  'Never decide on CPC alone. Never compare election-week (2 to 8 Nov) CPM or CPC with earlier weeks. Never count an org without a poc1 code as paid, or org1 traffic as paid.',
  'Every rate is shown with its counts. Signup.started is a browser event that blockers can drop; signup.completed and org.created are server events stamped with the campaign codes stored at registration and cannot be blocked.',
].join('\n');

const POC_INSIGHTS = [
  {
    name: 'Paid landings by campaign',
    description:
      'landing.viewed with utm_medium=paid_social, per utm_campaign code. Compare with platform clicks per code ' +
      '(CSV export): visitors with ad blockers are missing here, and a code whose landings per click fall below half ' +
      'the others mean is flagged for accidental taps.',
    query: trends({
      events: ['landing.viewed'],
      dateFrom: POC_FROM,
      dateTo: POC_FLIGHT_TO,
      display: 'ActionsBarValue',
      breakdown: 'utm_campaign',
      properties: [prop('utm_medium', 'paid_social')],
    }),
  },
  {
    name: 'Paid landings by creative',
    description: 'The same landings per utm_content, one value per ad creative.',
    query: trends({
      events: ['landing.viewed'],
      dateFrom: POC_FROM,
      dateTo: POC_FLIGHT_TO,
      display: 'ActionsBarValue',
      breakdown: 'utm_content',
      properties: [prop('utm_medium', 'paid_social')],
    }),
  },
  {
    name: 'Paid landings per day',
    description: 'Delivery and tracking check for day 5, per campaign code.',
    query: trends({
      events: ['landing.viewed'],
      dateFrom: POC_FROM,
      dateTo: POC_FLIGHT_TO,
      display: 'ActionsLineGraph',
      breakdown: 'utm_campaign',
      properties: [prop('utm_medium', 'paid_social')],
    }),
  },
  {
    name: 'Within the visit: paid landing to signup started',
    description:
      'Joined on the per-visit lfv_ id, by the campaign the landing carried. signup.started is a browser event that ' +
      'blockers can drop, so this funnel undercounts; the server tiles below do not.',
    query: funnel({
      events: [PAID_LANDING, 'landing.section_viewed', 'landing.cta_clicked', 'signup.started'],
      dateFrom: POC_FROM,
      dateTo: POC_FLIGHT_TO,
      breakdown: 'utm_campaign',
      window: { interval: 1, unit: 'day' },
    }),
  },
  {
    name: 'Depth: paid landings that reached each section',
    description: 'Share of paid landings that scrolled each section into view, split by section.',
    query: funnel({
      events: [PAID_LANDING, 'landing.section_viewed'],
      dateFrom: POC_FROM,
      dateTo: POC_FLIGHT_TO,
      breakdown: 'section',
      breakdownStep: 1,
      window: { interval: 1, unit: 'day' },
    }),
  },
  {
    name: 'H3: paid landing to a self-serve CTA',
    description:
      'The H3 rate (pooled). Self-serve CTAs: ' + CTA_SELF_SERVE.join(', ') + '. Report with counts and a Wilson 95% interval.',
    query: funnel({
      events: [PAID_LANDING, ctaStep('Self-serve CTA', CTA_SELF_SERVE)],
      dateFrom: POC_FROM,
      dateTo: POC_FLIGHT_TO,
      window: { interval: 1, unit: 'day' },
    }),
  },
  {
    name: 'Paid landing to a walkthrough CTA',
    description:
      'Reported separately from H3. Walkthrough CTAs: ' + CTA_WALKTHROUGH.join(', ') +
      '. A tap opens an email draft; it is not a sent email or a booking.',
    query: funnel({
      events: [PAID_LANDING, ctaStep('Walkthrough CTA', CTA_WALKTHROUGH)],
      dateFrom: POC_FROM,
      dateTo: POC_FLIGHT_TO,
      window: { interval: 1, unit: 'day' },
    }),
  },
  {
    name: 'Paid landing to a CLI or GitHub CTA',
    description:
      'Angle B own outcome. CLI and GitHub CTAs: ' + CTA_CLI_GITHUB.join(', ') +
      '. Read beside GitHub release downloads against the 2026-10-06 baseline.',
    query: funnel({
      events: [PAID_LANDING, ctaStep('CLI or GitHub CTA', CTA_CLI_GITHUB)],
      dateFrom: POC_FROM,
      dateTo: POC_FLIGHT_TO,
      window: { interval: 1, unit: 'day' },
    }),
  },
  {
    name: 'CTA clicks after a paid landing, by CTA',
    description: 'Every CTA id, as counts. Per-angle CTA counts are never a tiebreak for H2.',
    query: funnel({
      events: [PAID_LANDING, 'landing.cta_clicked'],
      dateFrom: POC_FROM,
      dateTo: POC_FLIGHT_TO,
      breakdown: 'cta',
      breakdownStep: 1,
      window: { interval: 1, unit: 'day' },
    }),
  },
  {
    name: 'Paid signups and organizations (server side)',
    description:
      'signup.completed and org.created stamped with the campaign codes stored with the account at registration. ' +
      'Server events: an ad blocker cannot drop them, and synthetic orgs carry no code.',
    query: trends({
      events: ['signup.completed', 'org.created'],
      dateFrom: POC_FROM,
      dateTo: POC_ACTIVATION_TO,
      display: 'ActionsBarValue',
      breakdown: 'utm_campaign',
      properties: [prop('utm_medium', 'paid_social')],
    }),
  },
  {
    name: 'H4: paid signup to organization',
    description:
      'The H4 step rate, both steps server side. Verdict only on 10 or more paid completions.',
    query: funnel({
      events: [
        { event: 'signup.completed', name: 'Paid signup', properties: [prop('utm_medium', 'paid_social')] },
        'org.created',
      ],
      dateFrom: POC_FROM,
      dateTo: POC_ACTIVATION_TO,
      breakdown: 'utm_campaign',
      window: { interval: 14, unit: 'day' },
    }),
  },
  {
    name: 'Activation: paid organization to a real incident within 7 days',
    description:
      'org.created with a paid code, then incident.created with is_demo=false by the same person within 7 days.',
    query: funnel({
      events: [
        { event: 'org.created', name: 'Paid organization', properties: [prop('utm_medium', 'paid_social')] },
        { event: 'incident.created', name: 'Real incident', properties: REAL_ONLY },
      ],
      dateFrom: POC_FROM,
      dateTo: POC_ACTIVATION_TO,
      breakdown: 'utm_campaign',
      window: { interval: 7, unit: 'day' },
    }),
  },
  {
    name: 'Golden path from a paid landing',
    description:
      'Crosses the visit-to-account join (lfv_ bootstrapped as an anonymous id, merged by identify on sign-in). ' +
      'If this reads lower than the server tiles, the join is losing people; the verdict uses the server tiles.',
    query: funnel({
      events: [
        PAID_LANDING,
        'landing.cta_clicked',
        'signup.started',
        'signup.completed',
        'org.created',
        { event: 'incident.created', name: 'Real incident', properties: REAL_ONLY },
      ],
      dateFrom: POC_FROM,
      dateTo: POC_ACTIVATION_TO,
      window: { interval: 14, unit: 'day' },
    }),
  },
  {
    name: 'All campaign landings by medium',
    description:
      'Paid and organic side by side. org1 codes are organic and never count as paid.',
    query: trends({
      events: ['landing.viewed'],
      dateFrom: POC_FROM,
      dateTo: POC_ACTIVATION_TO,
      display: 'ActionsBarValue',
      breakdown: 'utm_medium',
    }),
  },
  {
    name: 'Documentation visits by campaign',
    description: 'docs.page_viewed carrying the campaign codes of the visit, so a quickstart visit can be split by campaign.',
    query: trends({
      events: ['docs.page_viewed'],
      dateFrom: POC_FROM,
      dateTo: POC_ACTIVATION_TO,
      display: 'ActionsBarValue',
      breakdown: 'utm_campaign',
      properties: [prop('utm_medium', 'paid_social')],
    }),
  },
];

/** Every dashboard this script owns. */
const DASHBOARDS = [
  {
    // Renamed 2026-10-06 (no dashes in anything a person reads). `sameName`
    // finds it under its old name and it is renamed in place, so no second
    // dashboard appears.
    name: 'Landfall: product',
    description:
      'Built by libs/product-analytics/scripts/create-dashboards.mjs (feature 102). ' +
      'Edit the script, not the dashboard, so the definition stays reviewable and beside the ' +
      'event canon it reads. NOTE: at the current population these numbers are counts, not ' +
      'rates. They are not a basis for a statistical claim.',
    insights: PRODUCT_INSIGHTS,
  },
  {
    name: 'Landfall: paid POC',
    description: POC_DESCRIPTION,
    insights: POC_INSIGHTS,
  },
];

async function api(path, method = 'GET', body) {
  const res = await fetch(`${HOST}/api/projects/${PROJECT}${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${KEY}`,
      'Content-Type': 'application/json',
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const text = await res.text();
  if (!res.ok) {
    throw new Error(`${method} ${path} -> ${res.status}: ${text.slice(0, 400)}`);
  }
  return text ? JSON.parse(text) : null;
}

/** True when an existing dashboard's name is `name`, however a dash between
 * the words was written: the product dashboard was first created as
 * "Landfall", a spaced em or en dash, "product". */
const sameName = (existing, name) =>
  existing === name || existing.replace(/\s+[\u2013\u2014-]\s+/g, ': ') === name;

async function upsertDashboard(spec, listedInsights, existingDashboards) {
  // Idempotency: find the dashboard by name rather than creating a second one.
  let dashboard = existingDashboards.find((d) => sameName(d.name ?? '', spec.name));

  if (dashboard) {
    if (dashboard.name !== spec.name || dashboard.description !== spec.description) {
      dashboard = await api(`/dashboards/${dashboard.id}/`, 'PATCH', {
        name: spec.name,
        description: spec.description,
      });
    }
    console.log(`dashboard exists: ${dashboard.name} (id ${dashboard.id})`);
  } else {
    dashboard = await api('/dashboards/', 'POST', { name: spec.name, description: spec.description });
    console.log(`created dashboard: ${dashboard.name} (id ${dashboard.id})`);
  }

  // Idempotency, part two: match existing tiles BY NAME from a plain listing.
  //
  // The obvious `?dashboards=<id>` server-side filter returns a 500 from
  // PostHog (observed 2026-08-11 against a freshly created dashboard), so this
  // lists and filters here instead. Slightly more data over the wire, and it
  // works, which the documented filter does not.
  const byName = new Map(
    listedInsights.filter((i) => (i.dashboards ?? []).includes(dashboard.id)).map((i) => [i.name, i]),
  );

  for (const insight of spec.insights) {
    const payload = {
      name: insight.name,
      description: insight.description,
      query: insight.query,
      dashboards: [dashboard.id],
    };
    const found = byName.get(insight.name);
    if (found) {
      await api(`/insights/${found.id}/`, 'PATCH', payload);
      console.log(`  updated: ${insight.name}`);
    } else {
      await api('/insights/', 'POST', payload);
      console.log(`  created: ${insight.name}`);
    }
  }

  console.log(`done: ${HOST}/project/${PROJECT}/dashboard/${dashboard.id}\n`);
}

async function main() {
  if (PRINT_ONLY) {
    console.log(JSON.stringify(DASHBOARDS, null, 2));
    return;
  }
  const existing = await api('/dashboards/?limit=200');
  const listed = await api('/insights/?limit=500');
  for (const spec of DASHBOARDS) {
    await upsertDashboard(spec, listed.results ?? [], existing.results ?? []);
  }
}

main().catch((err) => {
  console.error(err.message);
  process.exit(1);
});
