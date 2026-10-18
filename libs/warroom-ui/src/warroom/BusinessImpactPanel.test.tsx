import { renderToStaticMarkup } from 'react-dom/server';
import { BusinessImpactPanelBody, NONE_MAPPED_TEXT, evidenceText, timingText } from './BusinessImpactPanelBody';
import type { BusinessImpactEntry, IncidentBusinessImpact } from '../api/businessImpact';

const entry = (over: Partial<BusinessImpactEntry> = {}): BusinessImpactEntry => ({
  processId: 'p1', title: 'Checkout', tier: null, rtoMinutes: null, owner: null, label: 'at-risk', established: false,
  path: ['Checkout', 'payments-api', 'orders-db'], evidence: [], ...over,
});
const data = (entries: BusinessImpactEntry[], over: Partial<IncidentBusinessImpact['impact']> = {}, myReports: string[] = [], myLevels?: IncidentBusinessImpact['myLevels']): IncidentBusinessImpact => ({
  impact: { state: entries.length ? 'impacted' : 'none-mapped', entries, truncated: false, omittedCount: 0, affectedResourceCount: 1, ...over },
  myReports,
  ...(myLevels ? { myLevels } : {}),
});
const render = (d: IncidentBusinessImpact | null | undefined, busy = false) => renderToStaticMarkup(<BusinessImpactPanelBody data={d} busy={busy} onReport={() => undefined} />);

describe('<BusinessImpactPanelBody>', () => {
  it('renders nothing while loading, when the feature is off, or when no process is mapped at all', () => {
    expect(render(undefined)).toBe('');
    expect(render(null)).toBe('');
    expect(render(data([], { state: 'not-known' }))).toBe('');
  });

  it('renders nothing, and does not throw, for a response without `impact` (a partial or empty body)', () => {
    expect(render({} as unknown as IncidentBusinessImpact)).toBe('');
    expect(render({ myReports: [] } as unknown as IncidentBusinessImpact)).toBe('');
  });

  it('tolerates an impact without entries or myReports', () => {
    const partial = { impact: { state: 'impacted' } } as unknown as IncidentBusinessImpact;
    expect(() => render(partial)).not.toThrow();
  });

  it('says so, without inventing a process, when none depends on what the incident touches', () => {
    const html = render(data([]));
    expect(html).toContain('Business impact');
    expect(html).toContain(NONE_MAPPED_TEXT);
  });

  it('labels an exposed process a working theory and shows the why-path', () => {
    const html = render(data([entry()]));
    expect(html).toContain('Checkout');
    expect(html).toContain('At risk (working theory)');
    expect(html).toContain('Checkout &gt; payments-api &gt; orders-db');
    expect(html).toContain('Report:');
    expect(html).toContain('Partial outage');
  });

  it('shows an established observed process as Affected with who reported it', () => {
    const html = render(data([entry({ label: 'observed', established: true, evidence: [{ kind: 'member-report', by: 'Dana Levi' }] })]));
    expect(html).toContain('Affected');
    expect(html).not.toContain('working theory');
    expect(html).toContain('reported by Dana Levi');
  });

  it('keeps an observed but unconfirmed process labelled as a working theory', () => {
    const html = render(data([entry({ label: 'observed', established: false, evidence: [{ kind: 'member-report', by: 'Dana' }] })]));
    expect(html).toContain('Affected (working theory)');
  });

  it('offers Withdraw for the member\'s own report and disables actions while busy', () => {
    const html = render(data([entry()], {}, ['p1']), true);
    expect(html).toContain('Withdraw my report');
    expect(html).toContain('disabled');
  });

  it('shows the level, marks the member\'s chosen level and offers Working again (v2)', () => {
    const html = render(data([entry({ label: 'observed', established: true, level: 'full', evidence: [{ kind: 'member-report', by: 'Dana' }] })], {}, ['p1'], { p1: 'full' }));
    expect(html).toContain('Full outage');
    expect(html).toContain('Your report:');
    expect(html).toContain('aria-pressed="true"');
    expect(html).toContain('Working again');
  });

  it('labels a restored process as working again, not affected (v2)', () => {
    const html = render(data([entry({ label: 'observed', established: true, level: 'restored', evidence: [{ kind: 'member-report', by: 'Dana' }] })]));
    expect(html).toContain('Working again');
    expect(html).not.toContain('>Affected<');
  });

  it('shows tier, recovery target and owner when present, and how many were left out', () => {
    const html = render(data([entry({ tier: 1, rtoMinutes: 30, owner: 'Payments' })], { truncated: true, omittedCount: 4 }));
    expect(html).toContain('tier 1, target 30 min, owner Payments');
    expect(html).toContain('4 more not shown.');
  });

  it('never prints a raw id', () => {
    const html = render(data([entry({ processId: '00000000-0000-4000-8000-000000000001' })]));
    expect(html).not.toContain('00000000-0000-4000');
  });
});

describe('timingText (v2)', () => {
  const e = (over: Partial<BusinessImpactEntry>) => entry({ label: 'observed', ...over });
  it('is absent without a window', () => {
    expect(timingText(e({}))).toBeNull();
  });
  it('says since when, and the recovery target, while open', () => {
    expect(timingText(e({ impactWindow: { startedAt: '2026-01-01T10:02:00.000Z', endedAt: null }, recovery: { targetAt: '2026-01-01T10:32:00.000Z', state: 'running' } }))).toBe(
      'since 10:02 UTC, recovery target 10:32 UTC',
    );
  });
  it('says plainly when the target has passed, and how a closed impact ended', () => {
    expect(timingText(e({ impactWindow: { startedAt: '2026-01-01T10:02:00Z', endedAt: null }, recovery: { targetAt: '2026-01-01T10:32:00Z', state: 'breached' } }))).toBe(
      'since 10:02 UTC, past the recovery target (10:32 UTC)',
    );
    expect(timingText(e({ impactWindow: { startedAt: '2026-01-01T10:02:00Z', endedAt: '2026-01-01T10:20:00Z' }, recovery: { targetAt: '2026-01-01T10:32:00Z', state: 'met' } }))).toBe(
      '10:02 UTC to 10:20 UTC, recovered within the 10:32 UTC target',
    );
  });
});

describe('evidenceText (v2 slice 2)', () => {
  it('names a burning SLO and its window', () => {
    expect(evidenceText({ kind: 'slo-burn', slo: 'checkout-availability', burnMultiple: 20, window: 'fast', authoritative: false })).toBe('checkout-availability error budget burning 20x (last hour)');
    expect(evidenceText({ kind: 'member-report', by: 'Dana' })).toBe('reported by Dana');
  });
});

describe('unmapped impact (v2 slice 3)', () => {
  it('says plainly that a reported process is not linked to what the incident touches', () => {
    const html = render(data([entry({ label: 'observed', established: true, mapped: false, path: ['Checkout'], evidence: [{ kind: 'member-report', by: 'Dana' }] })]));
    expect(html).toContain('not linked to anything this incident touches');
    expect(html).not.toContain('Checkout &gt;');
  });

  it('offers to report another process the room does not show', () => {
    const d = { ...data([entry()]), otherProcesses: [{ id: 'p9', title: 'Payroll run' }] };
    const html = render(d);
    expect(html).toContain('Something else affected?');
    expect(html).toContain('Payroll run');
  });
});

describe('a recovery target on another day names the date (v2 slice 3)', () => {
  it('says the date when the target is not on the start day', () => {
    expect(timingText(entry({ label: 'observed', impactWindow: { startedAt: '2026-10-17T13:36:00Z', endedAt: null }, recovery: { targetAt: '2026-10-18T13:36:00Z', state: 'running' } }))).toBe(
      'since 13:36 UTC, recovery target Oct 18 13:36 UTC',
    );
  });
});

describe('it started earlier (v2)', () => {
  it('offers the member a way to say the impact began earlier, only on their own active report', () => {
    const mine = render(data([entry({ label: 'observed', established: true, level: 'partial', evidence: [{ kind: 'member-report', by: 'Dana' }] })], {}, ['p1'], { p1: 'partial' }));
    expect(mine).toContain('It started earlier:');
    expect(mine).toContain('15 min ago');
    expect(mine).toContain('2 hours ago');
    const notMine = render(data([entry()]));
    expect(notMine).not.toContain('It started earlier:');
    const restored = render(data([entry({ label: 'observed', established: true, level: 'restored', evidence: [{ kind: 'member-report', by: 'Dana' }] })], {}, ['p1'], { p1: 'restored' }));
    expect(restored).not.toContain('It started earlier:');
  });
});
