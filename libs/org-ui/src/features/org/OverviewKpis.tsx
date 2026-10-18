// OverviewKpis — the three numbers Home leads with, specs/20261018-ui-overhaul
// (T051, FR-022, review "Home"). Open is the one actionable figure, so it is the
// largest and uses the default text color: it used to wear the `warn` tone,
// which maps to the neutral grey `--am` in this palette and made the loudest
// fact on the page the quietest-looking tile. MTTR and MTTA follow it. The
// Resolved and Total tiles and the By severity / By status breakdowns are gone:
// the Incidents list answers those with filters, and they spent a row on six
// numbers nobody acted on. The exclusion note rides along as an InfoTip.
import React from 'react';
import { fmtDuration } from '@landfall/warroom-ui';
import type { OrgMetrics } from '../../api';
import { ExclusionNote } from './ExclusionNote';

export function OverviewKpis({ metrics }: { metrics: OrgMetrics }): React.ReactElement {
  return (
    <div className="od-kpis" data-testid="overview-kpis">
      <div className="od-kpi od-kpi--lead">
        <span className="ds-label">Open</span>
        <div className="od-kpi-value">{metrics.openIncidents}</div>
      </div>
      <div className="od-kpi">
        <span className="ds-label">MTTR</span>
        <div className="od-kpi-value">{fmtDuration(metrics.mttrMs)}</div>
      </div>
      <div className="od-kpi">
        <span className="ds-label">MTTA</span>
        <div className="od-kpi-value">{fmtDuration(metrics.mttaMs)}</div>
      </div>
      <span className="od-kpis-info">
        <ExclusionNote excludedIncidentCount={metrics.excludedIncidentCount} />
      </span>
    </div>
  );
}
