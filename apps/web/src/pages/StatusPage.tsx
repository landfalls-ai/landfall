// StatusPage — the exec/status view (per the design's Status Page mockup),
// driven entirely by real data: the incident state projection + approved &
// sent comms status updates. Tiles the data can't back are omitted.
import React from 'react';
import { useQuery } from '@tanstack/react-query';
import { getIncidentEvents, listCommsMessages, getOnCallJoinStates } from '../api';
import { AgentMark, Badge, SectionLabel, StatusDot, severityTone, statusTone } from '../ds';
import { DocShell } from '../features/shared/DocShell';
import { useIncidentMeta } from '../features/warroom/hooks/useIncidentMeta';
import { useElapsed } from '../lib/useElapsed';
import { incidentEndedAt, isEndedStatus } from '../lib/incidentEnd';
import { fmtDuration, fmtTime, participantName } from '../lib/format';
import { formatIncidentDisplayId } from '../lib/incidentDisplayId';
import { useOrgName } from '../features/org/useOrgName';

export function StatusPage({
  slug,
  incident,
}: {
  slug: string;
  incident: string;
}): React.ReactElement {
  const meta = useIncidentMeta(slug, incident);
  // 048: the org name, so a slow/failed meta fetch cannot render the literal
  // placeholder "Incident" as though it were the incident's name.
  const orgName = useOrgName(slug);
  const { data: events } = useQuery({
    queryKey: ['incident-events', slug, incident],
    queryFn: () => getIncidentEvents(slug, incident),
    refetchInterval: 5000,
  });
  const { data: messages } = useQuery({
    queryKey: ['comms-messages', slug, incident],
    queryFn: () => listCommsMessages(slug, incident),
    refetchInterval: 5000,
  });
  // feature 028: the on-call roster with each responder's joined/not-joined state.
  // Kept DISTINCT from general presence — a present non-on-call participant never
  // appears here (the server pre-joins roster ⨝ presence). Flips within ~5s.
  const { data: onCall } = useQuery({
    queryKey: ['oncall-join-states', slug, incident],
    queryFn: () => getOnCallJoinStates(slug, incident),
    refetchInterval: 5000,
  });

  const detectedAt = events?.[0]?.occurredAt ?? null;
  // Once the incident is over, the clock stands still: "Open for" becomes a
  // fixed "Duration" instead of a counter that ticks forever on a resolved
  // (or archived) incident.
  const endedAt = incidentEndedAt(events ?? []);
  const elapsed = useElapsed(detectedAt, endedAt);
  const resolved = isEndedStatus(meta.status);
  const sent = (messages ?? []).filter((m) => m.sent);

  // Live investigation feed (022): findings + hypotheses from EVERY participant —
  // the central diagnosis agent and each member's edge agent — newest first.
  const FEED_TYPES = ['edge.finding', 'edge.hypothesis', 'agent.finding', 'agent.hypothesis.raised'];
  const findings = (events ?? [])
    .filter((e) => FEED_TYPES.includes(e.type))
    .map((e) => {
      const p = e.payload as Record<string, unknown>;
      const isEdge = e.type.startsWith('edge.');
      // feature 024: attribute by the resolved name, never the raw humanActorId.
      const who = isEdge
        ? [
            participantName({
              displayName: p.displayName != null ? String(p.displayName) : undefined,
              edgeAgentLabel: p.edgeAgentLabel != null ? String(p.edgeAgentLabel) : undefined,
              kind: p.kind != null ? String(p.kind) : undefined,
            }),
            p.kind === 'guest' ? '(guest)' : null,
          ]
            .filter(Boolean)
            .join(' ')
        : 'Diagnosis Agent';
      const kind = e.type.includes('hypothesis') ? 'hypothesis' : 'finding';
      const text = String(p.text ?? p.statement ?? '');
      return { seq: e.seq, at: e.occurredAt, who, kind, text };
    })
    .filter((f) => f.text)
    .reverse();

  return (
    <DocShell
      slug={slug}
      incident={incident}
      tab="status"
      width={820}
      note={
        <>
          <AgentMark /> Auto-created & maintained by the Comms Agent
        </>
      }
    >
      <div className={`sp-banner${resolved ? ' sp-banner--resolved' : ''}`}>
        <div className="sp-banner-head">
          <StatusDot tone={resolved ? 'success' : 'warning'} pulse={!resolved} />
          <span className="sp-banner-title">
            {meta.title ?? meta.displayId ?? formatIncidentDisplayId(orgName, meta.number)}
          </span>
          {meta.severity && (
            <Badge tone={severityTone(meta.severity)}>{meta.severity.toUpperCase()}</Badge>
          )}
          <span className="sp-banner-meta">
            {detectedAt ? `Detected ${fmtTime(detectedAt)}` : ''}
            {/* Frozen elapsed measures detection → resolution, so "ago" would
                be wrong on an ended incident — it lasted that long. */}
            {elapsed !== null ? ` · ${resolved ? `lasted ${fmtDuration(elapsed * 1000)}` : `${fmtDuration(elapsed * 1000)} ago`}` : ''}
          </span>
        </div>
        {meta.status && (
          <p className="doc-prose" style={{ margin: '10px 0 0' }}>
            Current status:{' '}
            <b style={{ color: 'var(--t1)' }}>
              <StatusDot tone={statusTone(meta.status)} /> {meta.status}
            </b>
            {sent.length > 0 && <> · {sent.length} update(s) published</>}
          </p>
        )}
      </div>

      <div className="sp-tiles">
        {meta.severity && (
          <div className="sp-tile">
            <SectionLabel>Severity</SectionLabel>
            <div className="sp-tile-value" style={{ color: 'var(--am)' }}>
              {meta.severity.toUpperCase()}
            </div>
          </div>
        )}
        {meta.status && (
          <div className="sp-tile">
            <SectionLabel>Status</SectionLabel>
            <div className="sp-tile-value">{meta.status}</div>
          </div>
        )}
        {elapsed !== null && (
          <div className="sp-tile">
            <SectionLabel>{resolved ? 'Duration' : 'Open for'}</SectionLabel>
            <div className="sp-tile-value">{fmtDuration(elapsed * 1000)}</div>
            <div className="sp-tile-sub">since first timeline event</div>
          </div>
        )}
        <div className="sp-tile">
          <SectionLabel>Updates</SectionLabel>
          <div className="sp-tile-value">{sent.length}</div>
          <div className="sp-tile-sub">approved &amp; published</div>
        </div>
        {findings.length > 0 && (
          <div className="sp-tile">
            <SectionLabel>Findings</SectionLabel>
            <div className="sp-tile-value">{findings.length}</div>
            <div className="sp-tile-sub">from all investigators</div>
          </div>
        )}
      </div>

      {(onCall ?? []).length > 0 && (
        <div>
          <div className="doc-section-title">On-call responders</div>
          <div className="doc-rows">
            {(onCall ?? []).map((r) => {
              const tone: 'success' | 'warning' | 'neutral' =
                r.join === 'joined-present' ? 'success' : r.join === 'joined-left' ? 'warning' : 'neutral';
              const label =
                r.join === 'joined-present' ? 'joined' : r.join === 'joined-left' ? 'left' : 'not joined';
              return (
                <div key={r.responderId} className="doc-row">
                  <span className="doc-row-time">
                    <StatusDot tone={tone} pulse={r.join === 'joined-present'} /> {r.role}
                  </span>
                  <span style={{ flex: 1, minWidth: 220 }}>
                    <span className="doc-prose">
                      <span className="sp-oncall-initials">{r.initials}</span> {r.displayName}
                    </span>
                    <span className="sp-update-attr" style={{ display: 'block' }}>
                      on-call · {label}
                    </span>
                  </span>
                  <Badge tone={tone}>{label}</Badge>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {findings.length > 0 && (
        <div>
          <div className="doc-section-title">Live investigation</div>
          <div className="doc-rows">
            {findings.slice(0, 12).map((f, i) => (
              <div key={f.seq ?? i} className="doc-row">
                <span className="doc-row-time">{f.at ? fmtTime(f.at) : f.kind}</span>
                <span style={{ flex: 1, minWidth: 220 }}>
                  <span className="doc-prose">
                    {f.kind === 'hypothesis' ? '? ' : '◆ '}
                    {f.text}
                  </span>
                  <span className="sp-update-attr" style={{ display: 'block' }}>
                    {f.who.includes('Agent') ? '✦' : '›_'} {f.who} · {f.kind}
                  </span>
                </span>
              </div>
            ))}
          </div>
        </div>
      )}

      <div>
        <div className="doc-section-title">Updates</div>
        {sent.length > 0 ? (
          <div className="doc-rows">
            {[...sent].reverse().map((m) => (
              <div key={m.messageId} className="doc-row">
                <span className="doc-row-time">{m.kind}</span>
                <span style={{ flex: 1, minWidth: 220 }}>
                  <span className="doc-prose">{m.body}</span>
                  <span className="sp-update-attr" style={{ display: 'block' }}>
                    ✦ Drafted by Comms Agent
                    {m.approvedBy ? ` · approved by ${m.approvedBy}` : ''}
                    {m.simulated ? ' · simulated' : ''}
                  </span>
                </span>
              </div>
            ))}
          </div>
        ) : (
          <p className="doc-prose">
            No published updates yet — updates appear here once a human approves &amp; sends them
            from the Comms page.
          </p>
        )}
      </div>

      <div className="doc-footer-note">
        Published updates are human-approved; the live-investigation feed reflects findings as
        every participant (human or agent) posts them to the incident timeline.
      </div>
    </DocShell>
  );
}
