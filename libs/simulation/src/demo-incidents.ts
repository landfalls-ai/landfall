// demo-incidents.ts — a small, deterministic set of demo incidents (feature 019c)
// so a freshly-onboarded org has something to explore on day one. Pure data: each
// incident is a title + severity + an ordered list of timeline events (the same
// vocabulary the incident backbone folds: incident.opened / status.changed /
// severity.changed). The canonical CloudFront-5xx story anchors the set. No I/O
// here — a core-api seed service writes these via the normal append path.

/** One demo timeline event (type + payload, in intended append order). */
export interface DemoEvent {
  type: 'incident.opened' | 'status.changed' | 'severity.changed';
  payload: Record<string, unknown>;
}

/** A demo incident: a title/severity + its ordered timeline. */
export interface DemoIncident {
  title: string;
  severity: string;
  events: DemoEvent[];
}

/**
 * Three demo incidents spanning the lifecycle: one fully resolved (the canonical
 * CloudFront 5xx origin-rollback story), one actively being worked, one freshly
 * open. Deterministic — no clock/RNG — so seeding is reproducible.
 */
export function buildDemoIncidents(): DemoIncident[] {
  return [
    {
      title: 'CloudFront 5xx spike (eu-west-1)',
      severity: 'sev1',
      events: [
        { type: 'incident.opened', payload: { title: 'CloudFront 5xx spike (eu-west-1)', status: 'open', severity: 'sev1' } },
        { type: 'status.changed', payload: { status: 'investigating', note: 'Correlated with the 14:32 deploy; ALB 2/6 healthy.' } },
        { type: 'status.changed', payload: { status: 'mitigating', note: 'Rolling back the origin release.' } },
        { type: 'status.changed', payload: { status: 'resolved', note: 'Origin rollback complete; 5xx back to baseline.' } },
      ],
    },
    {
      title: 'Checkout latency regression',
      severity: 'sev2',
      events: [
        { type: 'incident.opened', payload: { title: 'Checkout latency regression', status: 'open', severity: 'sev2' } },
        { type: 'status.changed', payload: { status: 'investigating', note: 'p99 up ~3x on the payments service.' } },
      ],
    },
    {
      title: 'Elevated 4xx on the public API',
      severity: 'sev3',
      events: [
        { type: 'incident.opened', payload: { title: 'Elevated 4xx on the public API', status: 'open', severity: 'sev3' } },
      ],
    },
  ];
}
