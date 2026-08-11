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

/** One tile. `filters` uses PostHog's insight filter shape. */
const INSIGHTS = [
  // ── The question the operator has actually asked, more than once ──────────
  {
    name: 'Sign-in: attempts, successes, failures',
    description:
      'Until feature 102 there was no sign-in event of any kind, so this was unanswerable. ' +
      'A gap between attempts and successes is the loudest churn signal the product has.',
    filters: {
      insight: 'TRENDS',
      date_from: LAST_30,
      interval: 'day',
      display: 'ActionsLineGraph',
      events: [
        { id: 'signin.attempted', name: 'signin.attempted', type: 'events', order: 0 },
        { id: 'signin.succeeded', name: 'signin.succeeded', type: 'events', order: 1 },
        { id: 'signin.failed', name: 'signin.failed', type: 'events', order: 2 },
      ],
    },
  },
  {
    name: 'Sign-in failures by reason',
    description:
      'The reason is recorded on the server and never returned to the browser: feature 045 ' +
      'deliberately makes an unknown organization byte-identical to a wrong password, so the ' +
      'client could only ever have reported "rejected".',
    filters: {
      insight: 'TRENDS',
      date_from: LAST_30,
      display: 'ActionsBarValue',
      breakdown: 'reason',
      breakdown_type: 'event',
      events: [{ id: 'signin.failed', name: 'signin.failed', type: 'events', order: 0 }],
    },
  },

  // ── Acquisition, end to end, spanning both owners of the canon ────────────
  {
    name: 'Golden path: landing to first incident',
    description:
      'Spans both halves of the event canon: the first two steps are browser-emitted, the rest ' +
      'are server-emitted, which is why the later steps survive an ad-blocker.',
    filters: {
      insight: 'FUNNELS',
      date_from: LAST_90,
      funnel_viz_type: 'steps',
      events: [
        { id: 'landing.viewed', name: 'landing.viewed', type: 'events', order: 0 },
        { id: 'landing.cta_clicked', name: 'landing.cta_clicked', type: 'events', order: 1 },
        { id: 'signup.completed', name: 'signup.completed', type: 'events', order: 2 },
        { id: 'org.created', name: 'org.created', type: 'events', order: 3 },
        { id: 'incident.created', name: 'incident.created', type: 'events', order: 4 },
      ],
    },
  },
  {
    name: 'Registrations by method',
    description:
      'Invitation-based registration was invisible for weeks because the only call site was one ' +
      'React component. Emitted from the server now, so every route to an account is counted.',
    filters: {
      insight: 'TRENDS',
      date_from: LAST_90,
      display: 'ActionsBarValue',
      breakdown: 'method',
      breakdown_type: 'event',
      events: [{ id: 'signup.completed', name: 'signup.completed', type: 'events', order: 0 }],
    },
  },

  // ── Whether the product is actually used ─────────────────────────────────
  {
    name: 'War room: who is doing the work',
    description:
      'author_kind is read from the timeline event actorType, so it cannot be wrong. Both a ' +
      'human and an agent posting in one incident is the premise of the product working.',
    filters: {
      insight: 'TRENDS',
      date_from: LAST_30,
      interval: 'day',
      display: 'ActionsLineGraph',
      breakdown: 'author_kind',
      breakdown_type: 'event',
      properties: [
        { key: 'is_demo', value: ['false'], operator: 'exact', type: 'event' },
      ],
      events: [
        { id: 'warroom.message_posted', name: 'warroom.message_posted', type: 'events', order: 0 },
      ],
    },
  },
  {
    name: 'Agent activity (real incidents only)',
    description: 'Findings posted and widgets rendered, excluding demo and seeded incidents.',
    filters: {
      insight: 'TRENDS',
      date_from: LAST_30,
      interval: 'week',
      properties: [{ key: 'is_demo', value: ['false'], operator: 'exact', type: 'event' }],
      events: [
        { id: 'agent.finding_posted', name: 'agent.finding_posted', type: 'events', order: 0 },
        { id: 'widget.rendered', name: 'widget.rendered', type: 'events', order: 1 },
      ],
    },
  },
  {
    name: 'Incidents: real vs demo',
    description:
      'Roughly seven of ten organizations today are demo fixtures or created by an automated ' +
      'check. Any usage number that does not split this is wrong.',
    filters: {
      insight: 'TRENDS',
      date_from: LAST_90,
      interval: 'week',
      breakdown: 'is_demo',
      breakdown_type: 'event',
      events: [{ id: 'incident.created', name: 'incident.created', type: 'events', order: 0 }],
    },
  },
  {
    name: 'How long incidents stay open',
    description:
      'Banded rather than exact, because an exact open/close pair could be correlated against a ' +
      "customer's own records to re-identify a specific incident.",
    filters: {
      insight: 'TRENDS',
      date_from: LAST_90,
      display: 'ActionsBarValue',
      breakdown: 'duration_band',
      breakdown_type: 'event',
      events: [{ id: 'incident.resolved', name: 'incident.resolved', type: 'events', order: 0 }],
    },
  },

  // ── The top of the real onboarding funnel ────────────────────────────────
  {
    name: 'Documentation pages read',
    description:
      'The docs site is the install entry point and had no analytics at all until feature 102. ' +
      'Route patterns only, and no visitor identifier is issued there at all.',
    filters: {
      insight: 'TRENDS',
      date_from: LAST_30,
      display: 'ActionsBarValue',
      breakdown: 'route',
      breakdown_type: 'event',
      events: [{ id: 'docs.page_viewed', name: 'docs.page_viewed', type: 'events', order: 0 }],
    },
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

  const onDashboard = await api(`/insights/?dashboards=${dashboard.id}&limit=200`);
  const byName = new Map((onDashboard.results ?? []).map((i) => [i.name, i]));

  for (const spec of INSIGHTS) {
    const payload = {
      name: spec.name,
      description: spec.description,
      filters: spec.filters,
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
