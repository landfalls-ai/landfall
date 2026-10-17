import { renderToStaticMarkup } from 'react-dom/server';
import { BusinessImpactPanelBody, NONE_MAPPED_TEXT } from './BusinessImpactPanelBody';
import type { BusinessImpactEntry, IncidentBusinessImpact } from '../api/businessImpact';

const entry = (over: Partial<BusinessImpactEntry> = {}): BusinessImpactEntry => ({
  processId: 'p1', title: 'Checkout', tier: null, rtoMinutes: null, owner: null, label: 'at-risk', established: false,
  path: ['Checkout', 'payments-api', 'orders-db'], evidence: [], ...over,
});
const data = (entries: BusinessImpactEntry[], over: Partial<IncidentBusinessImpact['impact']> = {}, myReports: string[] = []): IncidentBusinessImpact => ({
  impact: { state: entries.length ? 'impacted' : 'none-mapped', entries, truncated: false, omittedCount: 0, affectedResourceCount: 1, ...over },
  myReports,
});
const render = (d: IncidentBusinessImpact | null | undefined, busy = false) => renderToStaticMarkup(<BusinessImpactPanelBody data={d} busy={busy} onReport={() => undefined} />);

describe('<BusinessImpactPanelBody>', () => {
  it('renders nothing while loading, when the feature is off, or when no process is mapped at all', () => {
    expect(render(undefined)).toBe('');
    expect(render(null)).toBe('');
    expect(render(data([], { state: 'not-known' }))).toBe('');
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
    expect(html).toContain('Report as affected');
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
