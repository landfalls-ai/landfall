// brief-business-impact.spec.ts — the Business impact section of the manager
// brief (specs/20261017-business-process-impact, US1 + US3; FR-011..FR-015, SC-004, SC-005, SC-007).
import {
  BUSINESS_NOTE_IMPACTED,
  BUSINESS_NOTE_NONE_MAPPED,
  BUSINESS_NOTE_NOT_KNOWN,
  buildManagerBrief,
} from '../src/brief';
import type { BusinessImpactInput } from '../src/types';
import { briefInput } from './fixtures';

type Entry = BusinessImpactInput['entries'][number];
const entry = (over: Partial<Entry> = {}): Entry => ({
  title: 'Checkout',
  label: 'at-risk',
  established: false,
  path: ['Checkout', 'payments-api', 'orders-db'],
  evidence: [],
  ...over,
});
const impact = (entries: Entry[], over: Partial<BusinessImpactInput> = {}): BusinessImpactInput => ({
  state: entries.length ? 'impacted' : 'none-mapped',
  entries,
  truncated: false,
  omittedCount: 0,
  ...over,
});

describe('absent input leaves the brief unchanged (FR-018, SC-007)', () => {
  it('has no businessImpact key and the same JSON as a brief built without the field', () => {
    const a = buildManagerBrief(briefInput());
    const b = buildManagerBrief(briefInput({ businessImpact: undefined }));
    const c = buildManagerBrief(briefInput({ businessImpact: null }));
    expect('businessImpact' in a).toBe(false);
    expect(JSON.stringify(b)).toBe(JSON.stringify(a));
    expect(JSON.stringify(c)).toBe(JSON.stringify(a));
  });
});

describe('the section', () => {
  it('labels at-risk entries working-theory and keeps the why-path', () => {
    const view = buildManagerBrief(briefInput({ businessImpact: impact([entry()]) }));
    expect(view.businessImpact?.state).toBe('impacted');
    expect(view.businessImpact?.note).toBe(BUSINESS_NOTE_IMPACTED);
    expect(view.businessImpact?.entries[0]).toMatchObject({
      title: 'Checkout',
      label: 'at-risk',
      confidence: 'working-theory',
      path: ['Checkout', 'payments-api', 'orders-db'],
    });
  });

  it('shows evidence for an observed entry', () => {
    const view = buildManagerBrief(
      briefInput({
        businessImpact: impact([entry({ label: 'observed', established: true, evidence: [{ kind: 'member-report', by: 'Dana Levi' }] })]),
      }),
    );
    expect(view.businessImpact?.entries[0].confidence).toBe('established');
    expect(view.businessImpact?.entries[0].evidence).toEqual(['reported by Dana Levi']);
  });

  it('carries tier, recovery target and owner when present', () => {
    const view = buildManagerBrief(briefInput({ businessImpact: impact([entry({ tier: 1, rtoMinutes: 30, owner: 'Payments' })]) }));
    expect(view.businessImpact?.entries[0]).toMatchObject({ tier: 1, rtoMinutes: 30, owner: 'Payments' });
  });

  it('says business impact is not known when nothing is mapped, and never invents a process', () => {
    const none = buildManagerBrief(briefInput({ businessImpact: impact([], { state: 'not-known' }) }));
    expect(none.businessImpact).toEqual({ state: 'not-known', entries: [], note: BUSINESS_NOTE_NOT_KNOWN });
    const unmapped = buildManagerBrief(briefInput({ businessImpact: impact([], { state: 'none-mapped' }) }));
    expect(unmapped.businessImpact?.note).toBe(BUSINESS_NOTE_NONE_MAPPED);
    expect(unmapped.businessImpact?.entries).toEqual([]);
  });

  it('states how many entries were omitted', () => {
    const view = buildManagerBrief(briefInput({ businessImpact: impact([entry()], { truncated: true, omittedCount: 5 }) }));
    expect(view.businessImpact?.truncated).toEqual({ omitted: 5 });
  });

  it('is byte-identical when built twice (FR-011, SC-005)', () => {
    const input = () => briefInput({ businessImpact: impact([entry(), entry({ title: 'Payroll run', path: ['Payroll run', 'hr-sync'] })]) });
    expect(JSON.stringify(buildManagerBrief(input()))).toBe(JSON.stringify(buildManagerBrief(input())));
  });
});

describe('the forwardable paragraph (US3, FR-013, SC-004)', () => {
  const observedEstablished = entry({ title: 'Checkout', label: 'observed', established: true, evidence: [{ kind: 'member-report', by: 'Dana' }] });
  const observedInferred = entry({ title: 'Payroll run', label: 'observed', established: false, evidence: [{ kind: 'member-report', by: 'Dana' }] });
  const atRisk = entry({ title: 'Order tracking', label: 'at-risk', established: false });

  it('names only established, observed business areas', () => {
    const view = buildManagerBrief(briefInput({ businessImpact: impact([observedEstablished, observedInferred, atRisk]) }));
    expect(view.stakeholderUpdate).toContain('Business areas affected: Checkout.');
    expect(view.stakeholderUpdate).not.toContain('Payroll run');
    expect(view.stakeholderUpdate).not.toContain('Order tracking');
  });

  it('adds nothing when no entry qualifies, even though the section lists them', () => {
    const view = buildManagerBrief(briefInput({ businessImpact: impact([observedInferred, atRisk]) }));
    expect(view.stakeholderUpdate).not.toContain('Business areas');
    expect(view.stakeholderUpdate).not.toContain('Payroll run');
    expect(view.stakeholderUpdate).not.toContain('Order tracking');
    expect(view.businessImpact?.entries).toHaveLength(2);
  });

  it('leaves the paragraph identical to a brief without the section when nothing qualifies', () => {
    const without = buildManagerBrief(briefInput());
    const withSection = buildManagerBrief(briefInput({ businessImpact: impact([atRisk]) }));
    expect(withSection.stakeholderUpdate).toBe(without.stakeholderUpdate);
  });

  it('joins several established areas deterministically', () => {
    const a = { ...observedEstablished, title: 'Checkout' };
    const b = { ...observedEstablished, title: 'Refunds' };
    const view = buildManagerBrief(briefInput({ businessImpact: impact([a, b]) }));
    expect(view.stakeholderUpdate).toContain('Business areas affected: Checkout and Refunds.');
  });

  it('never lets a working-theory title into any established field of the view', () => {
    const view = buildManagerBrief(briefInput({ businessImpact: impact([atRisk]) }));
    const { businessImpact: _section, workingTheories: _w, ...rest } = view;
    expect(JSON.stringify(rest)).not.toContain('Order tracking');
  });
});

describe('levels, impact windows and recovery (specs/20261017-business-impact-v2)', () => {
  const observed = (over: Partial<Entry> = {}): Entry =>
    entry({ label: 'observed', established: true, evidence: [{ kind: 'member-report', by: 'Dana' }], ...over });

  it('names the level in the forwardable paragraph, and leaves a level-less entry exactly as before', () => {
    const view = buildManagerBrief(briefInput({ businessImpact: impact([observed({ level: 'full' }), observed({ title: 'Invoicing' })]) }));
    expect(view.stakeholderUpdate).toContain('Business areas affected: Checkout (full outage) and Invoicing.');
  });

  it('moves a restored process to its own sentence instead of calling it affected', () => {
    const view = buildManagerBrief(briefInput({ businessImpact: impact([observed({ level: 'restored' }), observed({ title: 'Invoicing', level: 'degraded' })]) }));
    expect(view.stakeholderUpdate).toContain('Business areas affected: Invoicing (degraded).');
    expect(view.stakeholderUpdate).toContain('Working again: Checkout.');
  });

  it('never names an unestablished entry in the paragraph, whatever its level', () => {
    const view = buildManagerBrief(briefInput({ businessImpact: impact([observed({ established: false, level: 'full' }), entry({ title: 'Invoicing', level: null })]) }));
    expect(view.stakeholderUpdate).not.toContain('Business areas affected');
    expect(view.stakeholderUpdate).not.toContain('Working again');
  });

  it('shows absolute times only, and an outcome only once the impact ended', () => {
    const open = buildManagerBrief(
      briefInput({
        businessImpact: impact([
          observed({ level: 'partial', impactWindow: { startedAt: '2026-01-01T10:00:00.000Z', endedAt: null }, recovery: { targetAt: '2026-01-01T10:30:00.000Z', state: 'running' } }),
        ]),
      }),
    ).businessImpact!.entries[0];
    expect(open).toMatchObject({ level: 'partial outage', impactStartedAt: '2026-01-01T10:00:00.000Z', recoveryTargetAt: '2026-01-01T10:30:00.000Z' });
    expect(open).not.toHaveProperty('recoveryOutcome');
    expect(open).not.toHaveProperty('impactEndedAt');

    const closed = buildManagerBrief(
      briefInput({
        businessImpact: impact([
          observed({ level: 'restored', impactWindow: { startedAt: '2026-01-01T10:00:00.000Z', endedAt: '2026-01-01T10:45:00.000Z' }, recovery: { targetAt: '2026-01-01T10:30:00.000Z', state: 'breached' } }),
        ]),
      }),
    ).businessImpact!.entries[0];
    expect(closed).toMatchObject({ level: 'restored', impactEndedAt: '2026-01-01T10:45:00.000Z', recoveryOutcome: 'breached' });
  });

  it('is byte-identical for identical input', () => {
    const input = briefInput({ businessImpact: impact([observed({ level: 'full', impactWindow: { startedAt: '2026-01-01T10:00:00.000Z', endedAt: null } })]) });
    expect(JSON.stringify(buildManagerBrief(input))).toBe(JSON.stringify(buildManagerBrief(input)));
  });
});

describe('SLO evidence (specs/20261017-business-impact-v2 slice 2)', () => {
  it('describes a burning SLO in plain words and keeps a non-authoritative one a working theory', () => {
    const view = buildManagerBrief(
      briefInput({
        businessImpact: impact([
          entry({ label: 'observed', established: false, evidence: [{ kind: 'slo-burn', slo: 'checkout-availability', burnMultiple: 20, window: 'fast', authoritative: false }] }),
        ]),
      }),
    );
    const e = view.businessImpact!.entries[0];
    expect(e.confidence).toBe('working-theory');
    expect(e.evidence).toEqual(['error budget of checkout-availability burning 20x faster than allowed (last hour)']);
    expect(view.stakeholderUpdate).not.toContain('Business areas affected');
  });
});

describe('unmapped impact (specs/20261017-business-impact-v2 slice 3)', () => {
  it('marks an entry no link reached, and still names it when established', () => {
    const view = buildManagerBrief(
      briefInput({ businessImpact: impact([entry({ title: 'Warehouse picking', label: 'observed', established: true, path: ['Warehouse picking'], mapped: false, evidence: [{ kind: 'member-report', by: 'Eli' }] })]) }),
    );
    expect(view.businessImpact!.entries[0]).toMatchObject({ unmapped: true, confidence: 'established' });
    expect(view.stakeholderUpdate).toContain('Business areas affected: Warehouse picking.');
  });
});
