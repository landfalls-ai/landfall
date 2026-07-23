// demo-incidents.spec.ts — feature 019c: the seeded demo incident dataset.
import { buildDemoIncidents } from '../src';

describe('buildDemoIncidents (019c)', () => {
  const demos = buildDemoIncidents();

  it('is deterministic and returns a non-empty spanning set', () => {
    expect(demos).toEqual(buildDemoIncidents()); // pure/deterministic
    expect(demos.length).toBeGreaterThanOrEqual(3);
  });

  it('every incident opens with incident.opened and only uses known event types', () => {
    const known = new Set(['incident.opened', 'status.changed', 'severity.changed']);
    for (const d of demos) {
      expect(d.events[0].type).toBe('incident.opened');
      expect(d.events[0].payload).toMatchObject({ status: 'open' });
      expect(d.title).toBeTruthy();
      expect(d.severity).toBeTruthy();
      for (const e of d.events) expect(known.has(e.type)).toBe(true);
    }
  });

  it('spans lifecycle: at least one resolved and at least one still-open incident', () => {
    const lastStatus = (d: (typeof demos)[number]) => {
      let s = 'open';
      for (const e of d.events) if (typeof e.payload.status === 'string') s = e.payload.status as string;
      return s;
    };
    const statuses = demos.map(lastStatus);
    expect(statuses).toContain('resolved');
    expect(statuses.some((s) => s === 'open' || s === 'investigating')).toBe(true);
  });
});
