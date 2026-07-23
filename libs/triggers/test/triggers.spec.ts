// triggers.spec.ts — feature-011 gate. Three providers normalize to one canonical
// trigger; unknown source rejected; similarity ranks same-entity/signal first and
// is empty when there's no history; page draft carries entity/severity/join link.

import {
  buildPageDraft,
  findSimilarIncidents,
  normalizeTrigger,
  similarToTrigger,
  type IncidentSummary,
} from '../src';

const AT = '2026-07-23T12:00:00.000Z';

describe('trigger normalization (feature 011, US1)', () => {
  it('Datadog → canonical', () => {
    const t = normalizeTrigger('datadog', { title: 'High 5xx', priority: 'P1', scope: 'web-edge', metric: 'cloudfront.5xx' }, AT);
    expect(t).toMatchObject({ source: 'datadog', entity: 'web-edge', severity: 'SEV-1', signal: 'cloudfront.5xx' });
    expect(t.title).toBe('High 5xx');
  });
  it('Coralogix → canonical', () => {
    const t = normalizeTrigger('coralogix', { alertName: 'Error spike', severity: 'critical', applicationName: 'checkout', query: 'level:error' }, AT);
    expect(t).toMatchObject({ source: 'coralogix', entity: 'checkout', severity: 'SEV-1', signal: 'level:error' });
  });
  it('Grafana → canonical', () => {
    const t = normalizeTrigger('grafana', { title: 'Latency', commonLabels: { severity: 'warning', service: 'origin', alertname: 'p99' } }, AT);
    expect(t).toMatchObject({ source: 'grafana', entity: 'origin', severity: 'SEV-2', signal: 'p99' });
  });
  it('unknown source is rejected (no fabricated trigger)', () => {
    expect(() => normalizeTrigger('nagios', {}, AT)).toThrow(/unknown trigger source/);
  });
});

describe('similar-incident retrieval (feature 011, US2)', () => {
  const past: IncidentSummary[] = [
    { incidentId: 'i-1', title: 'CloudFront 5xx spike', entity: 'web-edge', signal: 'cloudfront.5xx' },
    { incidentId: 'i-2', title: 'DB connections exhausted', entity: 'postgres', signal: 'db.conns' },
    { incidentId: 'i-3', title: 'Edge 5xx errors', entity: 'web-edge', signal: 'alb.5xx' },
  ];
  it('ranks same-entity/same-signal first; excludes unrelated', () => {
    const t = normalizeTrigger('datadog', { title: 'CloudFront 5xx', scope: 'web-edge', metric: 'cloudfront.5xx' }, AT);
    const sim = similarToTrigger(t, past);
    expect(sim[0].incidentId).toBe('i-1'); // same entity + same signal
    expect(sim.map((s) => s.incidentId)).toContain('i-3'); // same entity
    expect(sim.map((s) => s.incidentId)).not.toContain('i-2'); // unrelated
  });
  it('empty history → empty (no fabrication)', () => {
    expect(findSimilarIncidents({ entity: 'x', signal: 'y', title: 'z' }, [])).toEqual([]);
  });
});

describe('page draft (feature 011, US3)', () => {
  it('includes entity, severity, and a join link', () => {
    const d = buildPageDraft({ entity: 'web-edge', severity: 'SEV-1', title: 'CloudFront 5xx' }, 'inc-42');
    expect(d.entity).toBe('web-edge');
    expect(d.severity).toBe('SEV-1');
    expect(d.joinUrl).toContain('incident=inc-42');
    expect(d.text).toContain('web-edge');
    expect(d.text).toContain(d.joinUrl);
  });
});
