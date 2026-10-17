// BusinessImpactPanelBody (specs/20261017-business-process-impact) — the pure presentational half of
// BusinessImpactPanel, in its OWN file with no value import of the api client or the query hook
// (same reason as OnCallPanelBody: the client reads `import.meta`, which the CommonJS test runner
// cannot parse), so it can be rendered with `renderToStaticMarkup`.
//
// Words a non-technical reader sees, in the order that matters: which business area, whether it is
// failing or only exposed, and why we think so. Inferred and merely-exposed entries are always
// labelled as working theories; nothing here is phrased as fact unless the entry is established.
import React from 'react';
import { Badge, Button, Card, SectionLabel } from '../ds';
import type { BusinessImpactEntry, IncidentBusinessImpact } from '../api/businessImpact';

export const NONE_MAPPED_TEXT = 'No mapped business process depends on what this incident touches. That does not mean none is affected.';

function labelFor(e: BusinessImpactEntry): { text: string; tone: 'danger' | 'warning' | 'neutral' } {
  if (e.label === 'observed') return e.established ? { text: 'Affected', tone: 'danger' } : { text: 'Affected (working theory)', tone: 'warning' };
  return { text: 'At risk (working theory)', tone: 'warning' };
}

function recoveryText(e: BusinessImpactEntry): string | null {
  const parts: string[] = [];
  if (e.tier !== null) parts.push(`tier ${e.tier}`);
  if (e.rtoMinutes !== null) parts.push(`target ${e.rtoMinutes} min`);
  if (e.owner) parts.push(`owner ${e.owner}`);
  return parts.length ? parts.join(', ') : null;
}

function evidenceText(e: BusinessImpactEntry['evidence'][number]): string {
  return e.kind === 'member-report' ? `reported by ${e.by}` : 'noted in a finding in the room';
}

/** `null` when the feature is off or the organization has no processes: the surface does not exist then. */
export function BusinessImpactPanelBody({
  data,
  busy,
  onReport,
}: {
  data: IncidentBusinessImpact | null | undefined;
  busy: boolean;
  onReport: (processId: string, withdrawn: boolean) => void;
}): React.ReactElement | null {
  if (!data || data.impact.state === 'not-known') return null;
  const { impact, myReports } = data;

  return (
    <Card className="wr-business-impact" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
      <SectionLabel>Business impact</SectionLabel>
      {impact.state === 'none-mapped' ? (
        <div className="ds-muted" style={{ fontSize: 12 }}>
          {NONE_MAPPED_TEXT}
        </div>
      ) : (
        <ul style={{ listStyle: 'none', margin: 0, padding: 0, display: 'flex', flexDirection: 'column', gap: 10 }}>
          {impact.entries.map((e) => {
            const label = labelFor(e);
            const mine = myReports.includes(e.processId);
            const recovery = recoveryText(e);
            return (
              <li key={e.processId} style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                  <strong>{e.title}</strong>
                  <Badge small tone={label.tone}>
                    {label.text}
                  </Badge>
                </div>
                <div className="ds-muted" style={{ fontSize: 12 }} title="Why this is listed">
                  {e.path.join(' > ')}
                </div>
                {e.evidence.length > 0 && (
                  <div className="ds-muted" style={{ fontSize: 12 }}>
                    {e.evidence.map(evidenceText).join('; ')}
                  </div>
                )}
                {recovery && (
                  <div className="ds-muted" style={{ fontSize: 12 }}>
                    {recovery}
                  </div>
                )}
                <div>
                  <Button small variant={mine ? 'ghost' : 'outline'} disabled={busy} onClick={() => onReport(e.processId, mine)}>
                    {mine ? 'Withdraw my report' : 'Report as affected'}
                  </Button>
                </div>
              </li>
            );
          })}
        </ul>
      )}
      {impact.truncated && impact.omittedCount > 0 && (
        <div className="ds-muted" style={{ fontSize: 12 }}>
          {impact.omittedCount} more not shown.
        </div>
      )}
    </Card>
  );
}
