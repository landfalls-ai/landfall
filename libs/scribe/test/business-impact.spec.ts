// specs/20261017-business-impact-v2 slice 3: the Business impact section of the post-incident record.
import { buildPostmortem, businessImpactLines, renderPostmortemMarkdown, type BusinessImpactRecordSection, type ScribeEvent } from '../src';

const events: ScribeEvent[] = [{ seq: 0, type: 'incident.opened', actorType: 'human', actorId: 'u1', occurredAt: '2026-01-01T10:00:00.000Z', payload: { title: 'Payments down' } } as unknown as ScribeEvent];

const section: BusinessImpactRecordSection = {
  affected: [
    { title: 'Checkout', peakLevel: 'full', restored: true, established: true, startedAt: '2026-01-01T10:02:00.000Z', endedAt: '2026-01-01T10:47:00.000Z', durationMinutes: 45, rtoMinutes: 30, recovery: 'breached', evidence: ['reported by Dana Levi'], mapped: true },
    { title: 'Warehouse picking', peakLevel: null, restored: false, established: false, evidence: ['reported by Eli'], mapped: false },
  ],
  predictedNotHurt: ['Order tracking'],
  unmapped: ['Warehouse picking'],
};

describe('buildPostmortem: business impact', () => {
  it('copies the section unchanged and stays deterministic', () => {
    const a = buildPostmortem('i1', events, 'Acme 4', { businessImpact: section });
    const b = buildPostmortem('i1', events, 'Acme 4', { businessImpact: section });
    expect(a.businessImpact).toEqual(section);
    expect(JSON.stringify(a)).toBe(JSON.stringify(b));
  });

  it('has no businessImpact key when absent, null or empty', () => {
    expect('businessImpact' in buildPostmortem('i1', events, 'Acme 4')).toBe(false);
    expect('businessImpact' in buildPostmortem('i1', events, 'Acme 4', { businessImpact: null })).toBe(false);
    expect('businessImpact' in buildPostmortem('i1', events, 'Acme 4', { businessImpact: { affected: [], predictedNotHurt: [], unmapped: [] } })).toBe(false);
  });
});

describe('businessImpactLines', () => {
  it('says how bad, for how long, and against the recovery target, in plain words', () => {
    const lines = businessImpactLines(section);
    expect(lines[0]).toBe('- Checkout: worst: full outage, affected for 45 min, past its 30 min recovery target. Reported by Dana Levi.');
    expect(lines[1]).toBe('- Warehouse picking (working theory): affected, not linked to the systems this incident touched. Reported by Eli.');
    expect(lines).toContain('At risk but never reported affected: Order tracking.');
    expect(lines.some((l) => l.startsWith('Reported affected without a link'))).toBe(true);
  });

  it('appears as its own section in the exported markdown', () => {
    const md = renderPostmortemMarkdown(buildPostmortem('i1', events, 'Acme 4', { businessImpact: section })).content;
    expect(md).toContain('## Business impact');
    expect(md).toContain('- Checkout: worst: full outage');
  });
});

describe('time to notice (v2)', () => {
  it('says how long after it began the incident was opened', () => {
    const lines = businessImpactLines({ affected: [{ title: 'Checkout', peakLevel: 'partial', restored: false, established: true, startedAt: '2026-01-01T09:40:00Z', detectedAfterMinutes: 20, evidence: [], mapped: true }], predictedNotHurt: [], unmapped: [] });
    expect(lines[0]).toContain('noticed 20 min after it began');
  });
});
