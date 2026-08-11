#!/usr/bin/env node
// create-dashboards.mjs — builds the saved review surface (feature 102, FR-021).
//
// WHY A SCRIPT RATHER THAN CLICKING: feature 038 recorded "a saved funnel
// dashboard nobody has built" as an open item for months, and feature 099
// inherited it. A dashboard assembled by hand is not reproducible, cannot be
// reviewed, and quietly drifts from the event canon it is supposed to read. This
// is checked in, so the definition of "how we look at the product" lives beside
// the definition of what we record.
//
// IDEMPOTENT: re-running finds the dashboard by name and updates its tiles
// rather than creating a second one.
//
// Usage:
//   POSTHOG_PERSONAL_API_KEY=phx_... node libs/product-analytics/scripts/create-dashboards.mjs
//
// The key must be a PERSONAL API key with project read+write scope. The
// `phc_...` project key baked into the SPA bundles is write-only ingestion and
// deliberately cannot do this.

const HOST = process.env.POSTHOG_HOST ?? 'https://us.posthog.com';
const PROJECT = process.env.POSTHOG_PROJECT_ID ?? '536427';
const KEY = process.env.POSTHOG_PERSONAL_API_KEY;

if (!KEY) {
  console.error(
    'POSTHOG_PERSONAL_API_KEY is not set.\n' +
      'Create one at ' + HOST + '/settings/user-api-keys with project read+write scope.\n' +
      'The phc_... key in the SPA bundles is write-only ingestion and cannot be used here.',
  );
  process.exit(2);
}

const DASHBOARD_NAME = 'Landfall — product';
const LAST_30 = '-30d';
const LAST_90 = '-90d';

// PostHog retired the legacy `filters` shape for insight creation — it answers
// 403 "Creating or updating insights with legacy filters is not available for
// this user" (observed 2026-08-11). Everything below therefore uses the query
// schema. These helpers keep the tile definitions readable rather than turning
// each one into thirty lines of nested `kind` fields.

/** Exclude synthetic records. Roughly seven of ten organizations today are demo
 * fixtures or created by an automated onboarding check, so a usage number that
 * includes them is simply wrong (FR-015). */
const REAL_ONLY = [{ key: 'is_demo', type: 'event', operator: 'exact', value: ['false'] }];

const series = (...events) =>
  events.map((event) => ({ kind: 'EventsNode', event, name: event, math: 'total' }));

const trends = ({ events, dateFrom, interval = 'day', display, breakdown, properties }) => ({
  kind: 'InsightVizNode',
  source: {
    kind: 'TrendsQuery',
    series: series(...events),
    dateRange: { date_from: dateFrom },
    interval,
    ...(display ? { trendsFilter: { display } } : {}),
    ...(breakdown
      ? { breakdownFilter: { breakdown, breakdown_type: 'event' } }
      : {}),
    ...(properties ? { properties } : {}),
  },
});

const funnel = ({ events, dateFrom }) => ({
  kind: 'InsightVizNode',
  source: {
    kind: 'FunnelsQuery',
    series: series(...events),
    dateRange: { date_from: dateFrom },
    funnelsFilter: { funnelVizType: 'steps' },
  },
});

/** One tile each. `query` is PostHog's insight query schema (see helpers above). */
const INSIGHTS = [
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

async function main() {
  // Idempotency: find the dashboard by name rather than creating a second one.
  const existing = await api('/dashboards/?limit=200');
  let dashboard = (existing.results ?? []).find((d) => d.name === DASHBOARD_NAME);

  if (dashboard) {
    console.log(`dashboard exists: ${dashboard.name} (id ${dashboard.id})`);
  } else {
    dashboard = await api('/dashboards/', 'POST', {
      name: DASHBOARD_NAME,
      description:
        'Built by libs/product-analytics/scripts/create-dashboards.mjs (feature 102). ' +
        'Edit the script, not the dashboard, so the definition stays reviewable and beside the ' +
        'event canon it reads. NOTE: at the current population these numbers are counts, not ' +
        'rates — they are not a basis for a statistical claim.',
    });
    console.log(`created dashboard: ${dashboard.name} (id ${dashboard.id})`);
  }

  // Idempotency, part two: match existing tiles BY NAME from a plain listing.
  //
  // The obvious `?dashboards=<id>` server-side filter returns a 500 from
  // PostHog (observed 2026-08-11 against a freshly created dashboard), so this
  // lists and filters here instead. Slightly more data over the wire, and it
  // works — which the documented filter does not.
  const listed = await api('/insights/?limit=500');
  const byName = new Map(
    (listed.results ?? [])
      .filter((i) => (i.dashboards ?? []).includes(dashboard.id))
      .map((i) => [i.name, i]),
  );

  for (const spec of INSIGHTS) {
    const payload = {
      name: spec.name,
      description: spec.description,
      query: spec.query,
      dashboards: [dashboard.id],
    };
    const found = byName.get(spec.name);
    if (found) {
      await api(`/insights/${found.id}/`, 'PATCH', payload);
      console.log(`  updated: ${spec.name}`);
    } else {
      await api('/insights/', 'POST', payload);
      console.log(`  created: ${spec.name}`);
    }
  }

  console.log(`\ndone: ${HOST}/project/${PROJECT}/dashboard/${dashboard.id}`);
}

main().catch((err) => {
  console.error(err.message);
  process.exit(1);
});
