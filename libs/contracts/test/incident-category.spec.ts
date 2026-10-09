// incident-category.spec.ts — 639-incident-classification (FR-001/FR-002/
// FR-003/FR-004/FR-014). Exercises EVERY registered `TRIGGER_SOURCES` member
// against `TRIGGER_SOURCE_CATEGORY_MAP` so a future edit that silently
// changes a mapping (or forgets to update this test) is caught here, not
// downstream — this is the test the read contract's §3 promises exists.
import {
  INCIDENT_CATEGORIES,
  IncidentCategorySchema,
  TRIGGER_SOURCE_CATEGORY_MAP,
  suggestCategoryForSource,
} from '../src/incident-category';
import { TRIGGER_SOURCES } from '../src/trigger-sources';

describe('INCIDENT_CATEGORIES / IncidentCategorySchema', () => {
  it('is the three starting values, in order', () => {
    expect([...INCIDENT_CATEGORIES]).toEqual(['security', 'infra', 'app']);
  });

  it('IncidentCategorySchema accepts exactly those three', () => {
    for (const c of INCIDENT_CATEGORIES) {
      expect(IncidentCategorySchema.parse(c)).toBe(c);
    }
    expect(() => IncidentCategorySchema.parse('bogus')).toThrow();
    expect(() => IncidentCategorySchema.parse('')).toThrow();
  });
});

describe('suggestCategoryForSource', () => {
  // The exact mapping this feature ships (research.md Decision 3). A change
  // to any line here is a real product decision, not a refactor — this test
  // exists specifically to make that visible in review.
  const EXPECTED: Record<string, 'security' | 'infra' | 'app' | null> = {
    sentry: 'app',
    cloudwatch: 'infra',
    datadog: 'infra',
    coralogix: 'infra',
    grafana: 'infra',
    // 641-cortex-xdr-integration (epic #641): a security-telemetry vendor.
    'cortex-xdr': 'security',
    pagerduty: null,
    opsgenie: null,
    github: null,
    alertmanager: null,
    buzz: null,
    remote: null,
    manual: null,
    'edge-investigation': null,
    // specs/20260825-vendor-status-watch: a background poller inside Landfall
    // detecting a third party's published disruption — no reliable signal about
    // the incident's own security/infra/app nature, same posture as
    // manual/edge-investigation (research.md Decision 3's rule applies here too).
    'vendor-status': null,
    // specs/067-heartbeat-sweep (senior design review M2): a heartbeat going silent is a fact
    // about an external process's own liveness (an admin-registered dead-man's-switch watching an
    // arbitrary job), not a security/infra/app-shaped signal about Landfall's own systems —
    // guessing 'infra' would be exactly the "default-fill a key to guess" FR-004 forbids, same
    // posture as 'vendor-status'.
    heartbeat: null,
  };

  it('covers every currently-registered TriggerSource exactly once', () => {
    expect(Object.keys(EXPECTED).sort()).toEqual([...TRIGGER_SOURCES].sort());
  });

  for (const source of TRIGGER_SOURCES) {
    it(`maps '${source}' to ${JSON.stringify(EXPECTED[source])}`, () => {
      expect(suggestCategoryForSource(source)).toBe(EXPECTED[source]);
    });
  }

  it('FR-004: never guesses for an unmapped or unrecognized source', () => {
    expect(suggestCategoryForSource('pagerduty')).toBeNull();
    expect(suggestCategoryForSource('some-future-source')).toBeNull();
  });

  it('TRIGGER_SOURCE_CATEGORY_MAP only ever produces a real category value', () => {
    for (const category of Object.values(TRIGGER_SOURCE_CATEGORY_MAP)) {
      expect(INCIDENT_CATEGORIES).toContain(category);
    }
  });
});
