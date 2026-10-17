// BusinessStatusPanel (specs/20261017-business-impact-v2 slice 5) — "Right now": every business process an open
// incident shows as affected or at risk, worst first, with the rooms to open. Pure and presentational: the caller
// passes the data and how to link to a room, so it renders in a static test with no host.
import React from 'react';
import { Badge } from '@landfall/warroom-ui';
import type { BusinessStatusEntryView, BusinessStatusView } from '../../api';

const LEVEL: Record<'degraded' | 'partial' | 'full', string> = { degraded: 'Degraded', partial: 'Partial outage', full: 'Full outage' };

export const NOTHING_AFFECTED_TEXT = 'No open incident reaches a mapped business process right now.';

function badgeFor(p: BusinessStatusEntryView): { text: string; tone: 'danger' | 'warning' } {
  if (p.state === 'at-risk') return { text: 'At risk (working theory)', tone: 'warning' };
  const base = p.level && p.level !== 'restored' ? LEVEL[p.level] : 'Affected';
  return p.established ? { text: base, tone: 'danger' } : { text: `${base} (working theory)`, tone: 'warning' };
}

export function BusinessStatusPanel({
  status,
  linkFor,
  onLink,
}: {
  status: BusinessStatusView;
  linkFor: (incidentId: string) => string;
  onLink?: (e: React.MouseEvent<HTMLAnchorElement>, to: string) => void;
}): React.ReactElement {
  return (
    <div className="am-row" style={{ display: 'flex', flexDirection: 'column', gap: 8 }} aria-label="Business status right now">
      <strong>Right now</strong>
      {status.processes.length === 0 ? (
        <div className="ds-muted">{NOTHING_AFFECTED_TEXT}</div>
      ) : (
        <ul style={{ listStyle: 'none', margin: 0, padding: 0, display: 'flex', flexDirection: 'column', gap: 6 }}>
          {status.processes.map((p) => {
            const b = badgeFor(p);
            return (
              <li key={p.processId} style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
                <span style={{ fontWeight: 600 }}>{p.title}</span>
                <Badge small tone={b.tone}>
                  {b.text}
                </Badge>
                {p.tier !== null && <span className="ds-muted">tier {p.tier}</span>}
                <span className="ds-muted">in</span>
                {p.incidents.map((i, n) => {
                  const to = linkFor(i.incidentId);
                  return (
                    <a key={i.incidentId} href={to} onClick={onLink ? (e) => onLink(e, to) : undefined} title={i.title ?? undefined}>
                      {i.displayId}
                      {n < p.incidents.length - 1 ? ',' : ''}
                    </a>
                  );
                })}
              </li>
            );
          })}
        </ul>
      )}
      <div className="ds-muted" style={{ fontSize: 12 }}>
        Across the {status.openIncidents} newest open incident{status.openIncidents === 1 ? '' : 's'}. At-risk entries depend on what an incident touches; nobody has said they are failing.
      </div>
    </div>
  );
}
