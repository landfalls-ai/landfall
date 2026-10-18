// OverviewKpis: prop-driven, so a plain string render covers it.
// specs/20261018-ui-overhaul (T051, FR-022): three numbers with Open loudest.
import { renderToStaticMarkup } from 'react-dom/server';
import type { OrgMetrics } from '../../api';
import { OverviewKpis } from './OverviewKpis';

const metrics: OrgMetrics = {
  totalIncidents: 21,
  openIncidents: 9,
  resolvedIncidents: 12,
  mttaMs: null,
  mttrMs: 55 * 3_600_000,
  bySeverity: { sev2: 3, sev3: 1 },
  byStatus: { open: 9, resolved: 12 },
  excludedIncidentCount: 3,
};

describe('OverviewKpis', () => {
  it('shows exactly three tiles, Open first and loudest', () => {
    const html = renderToStaticMarkup(<OverviewKpis metrics={metrics} />);
    expect(html.match(/class="od-kpi( [^"]*)?"/g)).toHaveLength(3);
    const labels = [...html.matchAll(/ds-label">([^<]+)</g)].map((m) => m[1]);
    expect(labels).toEqual(['Open', 'MTTR', 'MTTA']);
    expect(html).toMatch(
      /od-kpi od-kpi--lead[^>]*><span class="ds-label">Open<\/span><div class="od-kpi-value">9</,
    );
  });

  it('drops the tiles and breakdowns the list now answers', () => {
    const html = renderToStaticMarkup(<OverviewKpis metrics={metrics} />);
    for (const gone of ['Resolved', 'Total', 'By severity', 'By status', 'sev2'])
      expect(html).not.toContain(gone);
  });

  it('does not use the grey warning tone for Open', () => {
    const html = renderToStaticMarkup(<OverviewKpis metrics={metrics} />);
    expect(html).not.toContain('od-stat-value--warn');
    expect(html).not.toContain('--warn');
  });

  it('puts the exclusion note in an InfoTip beside the row, only when something was excluded', () => {
    expect(renderToStaticMarkup(<OverviewKpis metrics={metrics} />)).toContain(
      'aria-label="About these totals"',
    );
    expect(
      renderToStaticMarkup(<OverviewKpis metrics={{ ...metrics, excludedIncidentCount: 0 }} />),
    ).not.toContain('About these totals');
  });

  it('prints a missing average as a dash, as before', () => {
    const html = renderToStaticMarkup(<OverviewKpis metrics={metrics} />);
    expect(html).toMatch(/MTTA<\/span><div class="od-kpi-value">—</);
  });
});
