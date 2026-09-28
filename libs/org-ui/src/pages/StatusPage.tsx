// StatusPage — the exec/status view (per the design's Status Page mockup),
// driven entirely by real data: the incident state projection + approved &
// sent comms status updates. Tiles the data can't back are omitted.
import React from 'react';
import { useQuery } from '@tanstack/react-query';
import { getIncidentEvents, listCommsMessages, getOnCallJoinStates, type OutboundMessage } from '../api';
import { Badge, SectionLabel, StatusDot, providerLabel, severityTone, statusTone } from '@landfall/warroom-ui';
import { DocShell } from '../features/shared/DocShell';
import { useIncidentMeta } from '@landfall/warroom-ui';
import { useElapsed } from '@landfall/warroom-ui';
import { incidentEndedAt, isEndedStatus } from '@landfall/warroom-ui';
import { AGENT_NAME, fmtDuration, fmtTime } from '@landfall/warroom-ui';
import { attributionFromPayload, attributionLabel } from '@landfall/warroom-ui';
import { countFindings, isNote } from '@landfall/warroom-ui';
import { formatIncidentDisplayId } from '../lib/incidentDisplayId';
import { commsKindLabel } from '../lib/plainLabels';
import { useOrgName } from '../hooks/useOrgName';
import { joinDisplay } from './onCallJoinDisplay';
import { ResolveControl } from '@landfall/warroom-ui';
import { useResolveIncident } from '@landfall/warroom-ui';

/** "1 update approved" / "3 updates approved". */
export function updatesApprovedLabel(n: number): string {
  return `${n} ${n === 1 ? 'update' : 'updates'} approved`;
}

/**
 * The Updates list: every approved update, newest first. An update is several
 * lines (headline, status, cause, next update), so its body keeps its line
 * breaks, as it does in the Comms tab's ledger; a collapsed span read every
 * update as one run-on line.
 */
export function StatusUpdates({
  sent,
}: {
  sent: ReadonlyArray<Pick<OutboundMessage, 'messageId' | 'kind' | 'body' | 'approvedByName' | 'simulated'>>;
}): React.ReactElement {
  return (
    <div>
      <div className="doc-section-title">Updates</div>
      {sent.length > 0 ? (
        <div className="doc-rows">
          {[...sent].reverse().map((m) => (
            <div key={m.messageId} className="doc-row">
              <span className="doc-row-time">{commsKindLabel(m.kind)}</span>
              <span style={{ flex: 1, minWidth: 220 }}>
                <span className="doc-prose" data-testid="status-update-body" style={{ display: 'block', whiteSpace: 'pre-line' }}>
                  {m.body}
                </span>
                <span className="sp-update-attr" style={{ display: 'block' }}>
                  {m.approvedByName ? `Approved by ${m.approvedByName}` : 'Approved'}
                  {m.simulated ? ' · recorded in the room, not delivered' : ''}
                </span>
              </span>
            </div>
          ))}
        </div>
      ) : (
        <p className="doc-prose">
          No updates yet. An update shows here once a person approves it on the Comms tab.
        </p>
      )}
    </div>
  );
}

/**
 * 2026-09-28 (room copy and declare, with comms copy): the tab strip's note.
 * It used to say "Auto-created & maintained by the Comms Agent", as if an
 * agent ran this page on its own; the page is built from the room's state, and
 * an update shows here only after a person approved it.
 */
export const STATUS_NOTE = "Built from the room's state · updates show once a person approves them";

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
  // 2026-09-28 (comms copy): an update counts once a person approved it and it
  // went through the send step, delivered or (with no channel connected)
  // recorded in the room. A failed send is not an update anyone received.
  const sent = (messages ?? []).filter((m) => m.status === 'sent');
  // Feature 20260817-095429 (FR-007): the same Resolve / Reopen control the
  // war-room header has, from the same hook.
  const resolveCtl = useResolveIncident(slug, incident);
  // FR-004/FR-020: the room's ONE finding count (notes excluded), shared with
  // the war room's status-widget overlay so the two never disagree.
  const findingCount = countFindings(events ?? []);

  // Live investigation feed (022): findings + hypotheses from EVERY participant —
  // the central diagnosis agent and each member's edge agent — newest first.
  // 20260904-090804: a provider's recovery is part of the live feed too.
  const FEED_TYPES = ['edge.finding', 'edge.hypothesis', 'agent.finding', 'agent.hypothesis.raised', 'trigger.recovered'];
  const findings = (events ?? [])
    .filter((e) => FEED_TYPES.includes(e.type))
    .map((e) => {
      const p = e.payload as Record<string, unknown>;
      const isEdge = e.type.startsWith('edge.');
      const isRecovery = e.type === 'trigger.recovered';
      // feature 024: attribute by the resolved name, never the raw humanActorId.
      // Feature 20260817-095429 (FR-001): through the ONE shared helper, so this
      // page reads "jhonny · edge-agent" exactly like the chat does.
      const who = isRecovery ? providerLabel(String(p.source ?? '')) : isEdge ? attributionLabel(attributionFromPayload(p)) : AGENT_NAME;
      const kind = isRecovery ? 'recovery' : e.type.includes('hypothesis') ? 'hypothesis' : isNote(p) ? 'note' : 'finding';
      const text = isRecovery ? `Alert recovered${p.message ? `: ${String(p.message)}` : ''}` : String(p.text ?? p.statement ?? '');
      return { seq: e.seq, at: e.occurredAt, who, kind, text };
    })
    .filter((f) => f.text)
    .reverse();
  // 20260904-090804: the latest provider follow-up, when it is a recovery on a
  // room that is still open, gets one line under the status (the room stays
  // open until a person resolves it).
  const lastFollowUp = [...(events ?? [])].reverse().find((e) => e.type === 'trigger.recovered' || e.type === 'trigger.repeated');
  const recoveredAt = lastFollowUp?.type === 'trigger.recovered' ? lastFollowUp.occurredAt : null;
  const recoveredBy = lastFollowUp?.type === 'trigger.recovered' ? providerLabel(String((lastFollowUp.payload as Record<string, unknown>).source ?? '')) : '';

  return (
    <DocShell
      slug={slug}
      incident={incident}
      tab="status"
      note={STATUS_NOTE}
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
            {sent.length > 0 && <> · {updatesApprovedLabel(sent.length)}</>}
            {'  '}
            <ResolveControl
              status={meta.status}
              archived={meta.status === 'archived'}
              pending={resolveCtl.pending}
              error={resolveCtl.error}
              onResolve={resolveCtl.resolve}
              onReopen={resolveCtl.reopen}
              compact
            />
          </p>
        )}
        {recoveredAt && !resolved && (
          <p className="doc-prose sp-recovered" data-testid="alert-recovered-line" style={{ margin: '6px 0 0' }}>
            <StatusDot tone="success" /> {recoveredBy} reports the alert recovered {fmtTime(recoveredAt)} · room still open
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
          <div className="sp-tile-sub">approved by a person</div>
        </div>
        {findingCount > 0 && (
          <div className="sp-tile">
            <SectionLabel>Findings</SectionLabel>
            <div className="sp-tile-value">{findingCount}</div>
            <div className="sp-tile-sub">from all investigators</div>
          </div>
        )}
      </div>

      {(onCall ?? []).length > 0 && (
        <div>
          <div className="doc-section-title">On-call responders</div>
          <div className="doc-rows">
            {(onCall ?? []).map((r) => {
              // Exhaustive over JoinStatus (#453) — see onCallJoinDisplay.ts.
              const { tone, label } = joinDisplay(r.join);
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
                    {f.kind === 'hypothesis' ? '? ' : f.kind === 'note' ? '◇ ' : '◆ '}
                    {f.text}
                  </span>
                  <span className="sp-update-attr" style={{ display: 'block' }}>
                    {f.who === AGENT_NAME ? '✦' : '›_'} {f.who} · {f.kind}
                  </span>
                </span>
              </div>
            ))}
          </div>
        </div>
      )}

      <StatusUpdates sent={sent} />

      <div className="doc-footer-note">
        Every update here was approved by a person. The live investigation feed shows findings as
        each participant, person or agent, posts them to the room.
      </div>
    </DocShell>
  );
}
