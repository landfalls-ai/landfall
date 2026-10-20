// BusinessImpactPanelBody (specs/20261017-business-process-impact) — the pure presentational half of
// BusinessImpactPanel, in its OWN file with no value import of the api client or the query hook
// (same reason as OnCallPanelBody: the client reads `import.meta`, which the CommonJS test runner
// cannot parse), so it can be rendered with `renderToStaticMarkup`.
//
// Words a non-technical reader sees, in the order that matters: which business area, whether it is
// failing or only exposed, and why we think so. Inferred and merely-exposed entries are always
// labelled as working theories; nothing here is phrased as fact unless the entry is established.
import React, { useState } from 'react';
import { Badge, Button, Card, SectionLabel } from '../ds';
import type { BusinessImpactEntry, ImpactLevel, IncidentBusinessImpact } from '../api/businessImpact';

export const NONE_MAPPED_TEXT = 'No mapped business process depends on what this incident touches. That does not mean none is affected.';

/** Words for each level, as a member chooses it and as the room shows it. */
export const LEVEL_TEXT: Record<ImpactLevel, string> = { degraded: 'Degraded', partial: 'Partial outage', full: 'Full outage', restored: 'Working again' };
const REPORTABLE: Exclude<ImpactLevel, 'restored'>[] = ['degraded', 'partial', 'full'];

function labelFor(e: BusinessImpactEntry): { text: string; tone: 'danger' | 'warning' | 'neutral' | 'success' } {
  if (e.label === 'observed') {
    if (e.level === 'restored') return { text: e.established ? LEVEL_TEXT.restored : `${LEVEL_TEXT.restored} (working theory)`, tone: 'success' };
    const base = e.level ? LEVEL_TEXT[e.level] : 'Affected';
    return e.established ? { text: base, tone: 'danger' } : { text: `${base} (working theory)`, tone: 'warning' };
  }
  return { text: 'At risk (working theory)', tone: 'warning' };
}

/** `HH:MM UTC` from an ISO time, fixed rather than locale-formatted so every viewer reads the same clock. */
export function clockUtc(iso: string): string {
  const hhmm = /T(\d{2}:\d{2})/.exec(iso)?.[1];
  return hhmm ? `${hhmm} UTC` : iso;
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** `HH:MM UTC`, or `Oct 18 HH:MM UTC` when the time falls on a different UTC day from `relativeTo`. */
export function clockUtcFrom(iso: string, relativeTo: string): string {
  const day = (x: string) => /^(\d{4}-\d{2}-\d{2})/.exec(x)?.[1];
  const d = day(iso);
  if (!d || d === day(relativeTo)) return clockUtc(iso);
  const [, m, dd] = d.split('-');
  return `${MONTHS[Number(m) - 1] ?? m} ${Number(dd)} ${clockUtc(iso)}`;
}

/** When the impact started, and where it stands against the recovery-time target. */
export function timingText(e: BusinessImpactEntry): string | null {
  if (!e.impactWindow) return null;
  const start = e.impactWindow.startedAt;
  const parts = [`since ${clockUtc(start)}`];
  if (e.impactWindow.endedAt) parts[0] = `${clockUtc(start)} to ${clockUtcFrom(e.impactWindow.endedAt, start)}`;
  if (e.recovery) {
    const target = clockUtcFrom(e.recovery.targetAt, start);
    parts.push(
      e.recovery.state === 'breached'
        ? e.impactWindow.endedAt
          ? `recovered after the ${target} target`
          : `past the recovery target (${target})`
        : e.recovery.state === 'met'
          ? `recovered within the ${target} target`
          : `recovery target ${target}`,
    );
  }
  return parts.join(', ');
}

function recoveryText(e: BusinessImpactEntry): string | null {
  const parts: string[] = [];
  if (e.tier !== null) parts.push(`tier ${e.tier}`);
  if (e.rtoMinutes !== null) parts.push(`target ${e.rtoMinutes} min`);
  if (e.owner) parts.push(`owner ${e.owner}`);
  return parts.length ? parts.join(', ') : null;
}

export function evidenceText(e: BusinessImpactEntry['evidence'][number]): string {
  if (e.kind === 'member-report') return `reported by ${e.by}`;
  if (e.kind === 'slo-burn') return `${e.slo} error budget burning ${e.burnMultiple}x (${e.window === 'fast' ? 'last hour' : 'last six hours'})`;
  return 'noted in a finding in the room';
}

/** How long ago a member may say an impact began, offered as plain choices rather than a time picker. */
export const STARTED_EARLIER_MINUTES = [5, 15, 30, 60, 120] as const;

/** "It started earlier": moves the impact window (and so the recovery clock) back to when it really began. */
function StartedEarlier({ title, busy, onPick }: { title: string; busy: boolean; onPick: (minutesAgo: number) => void }): React.ReactElement {
  return (
    <div style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap', fontSize: 12 }}>
      <span className="ds-muted">It started earlier:</span>
      <select
        aria-label={`When ${title} started being affected`}
        defaultValue=""
        disabled={busy}
        onChange={(ev) => {
          const m = Number(ev.target.value);
          if (m > 0) onPick(m);
          ev.target.value = '';
        }}
      >
        <option value="">choose...</option>
        {STARTED_EARLIER_MINUTES.map((m) => (
          <option key={m} value={m}>
            {m < 60 ? `${m} min ago` : `${m / 60} hour${m === 60 ? '' : 's'} ago`}
          </option>
        ))}
      </select>
    </div>
  );
}

export const UNMAPPED_TEXT = 'Reported affected, but not linked to anything this incident touches. The map may be missing a dependency.';

/** Report a process that no link reached: the evidence that the map is missing a dependency. */
function ReportOther({
  processes,
  busy,
  onReport,
}: {
  processes: Array<{ id: string; title: string }>;
  busy: boolean;
  onReport: (processId: string, change: { withdrawn?: boolean; level?: ImpactLevel; startedAt?: string }) => void;
}): React.ReactElement {
  const [target, setTarget] = useState('');
  return (
    <div style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap', fontSize: 12 }}>
      <span className="ds-muted">Something else affected?</span>
      <select aria-label="Report another affected process" value={target} onChange={(e) => setTarget(e.target.value)}>
        <option value="">Choose a process...</option>
        {processes.map((p) => (
          <option key={p.id} value={p.id}>
            {p.title}
          </option>
        ))}
      </select>
      <Button
        small
        variant="outline"
        disabled={!target} busy={busy}
        onClick={() => {
          onReport(target, { level: 'partial' });
          setTarget('');
        }}
      >
        Report as affected
      </Button>
    </div>
  );
}

/** `null` when the feature is off, the organization has no processes or the response has no `impact`: the surface does not exist then. */
export function BusinessImpactPanelBody({
  data,
  busy,
  onReport,
  readOnly = false,
}: {
  data: IncidentBusinessImpact | null | undefined;
  busy: boolean;
  onReport: (processId: string, change: { withdrawn?: boolean; level?: ImpactLevel; startedAt?: string }) => void;
  /** A viewer who may not write: the list reads the same, with no report, withdraw or timing controls. */
  readOnly?: boolean;
}): React.ReactElement | null {
  // A partial or empty response (a proxy error body, an older server) has no `impact`: show nothing rather than crash the room.
  if (!data || !data.impact || data.impact.state === 'not-known') return null;
  const impact = { ...data.impact, entries: data.impact.entries ?? [] };
  const myReports = data.myReports ?? [];
  const myLevels = data.myLevels ?? {};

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
            const timing = timingText(e);
            const myLevel = mine ? (myLevels[e.processId] ?? null) : undefined;
            return (
              <li key={e.processId} style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                  <strong>{e.title}</strong>
                  <Badge small tone={label.tone}>
                    {label.text}
                  </Badge>
                </div>
                <div className="ds-muted" style={{ fontSize: 12 }} title="Why this is listed">
                  {e.mapped === false ? UNMAPPED_TEXT : e.path.join(' > ')}
                </div>
                {e.evidence.length > 0 && (
                  <div className="ds-muted" style={{ fontSize: 12 }}>
                    {e.evidence.map(evidenceText).join('; ')}
                  </div>
                )}
                {timing && (
                  <div style={{ fontSize: 12, fontWeight: e.recovery?.state === 'breached' ? 600 : undefined }} className={e.recovery?.state === 'breached' ? undefined : 'ds-muted'}>
                    {timing}
                  </div>
                )}
                {recovery && (
                  <div className="ds-muted" style={{ fontSize: 12 }}>
                    {recovery}
                  </div>
                )}
                {!readOnly && (
                  <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }} role="group" aria-label={`Report how ${e.title} is affected`}>
                    <span className="ds-muted" style={{ fontSize: 12 }}>
                      {mine ? 'Your report:' : 'Report:'}
                    </span>
                    {REPORTABLE.map((lvl) => (
                      <Button
                        key={lvl}
                        small
                        variant={myLevel === lvl ? 'primary' : 'outline'}
                        aria-pressed={myLevel === lvl}
                        // The chosen level stays enabled so it reads as selected; choosing it again is a no-op on the server.
                        disabled={busy}
                        onClick={() => onReport(e.processId, { level: lvl })}
                      >
                        {LEVEL_TEXT[lvl]}
                      </Button>
                    ))}
                    {mine && myLevel !== 'restored' && (
                      <Button small variant="outline" disabled={busy} onClick={() => onReport(e.processId, { level: 'restored' })}>
                        {LEVEL_TEXT.restored}
                      </Button>
                    )}
                    {mine && (
                      <Button small variant="ghost" disabled={busy} onClick={() => onReport(e.processId, { withdrawn: true })}>
                        Withdraw my report
                      </Button>
                    )}
                  </div>
                )}
                {!readOnly && mine && myLevel !== 'restored' && (
                  <StartedEarlier
                    title={e.title}
                    busy={busy}
                    onPick={(minutesAgo) => onReport(e.processId, { level: (myLevel ?? 'partial') as ImpactLevel, startedAt: new Date(Date.now() - minutesAgo * 60_000).toISOString() })}
                  />
                )}
              </li>
            );
          })}
        </ul>
      )}
      {!readOnly && (data.otherProcesses?.length ?? 0) > 0 && <ReportOther processes={data.otherProcesses!} busy={busy} onReport={onReport} />}
      {impact.truncated && impact.omittedCount > 0 && (
        <div className="ds-muted" style={{ fontSize: 12 }}>
          {impact.omittedCount} more not shown.
        </div>
      )}
    </Card>
  );
}
