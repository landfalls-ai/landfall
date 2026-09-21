// The right canvas column: the agent-built widget wall plus the hypothesis
// card and the live agent-activity lane, all folded from real timeline events.
import React, { useEffect } from 'react';
import { AgentMark, Card, Chip, SectionLabel, BackButton } from '../ds';
import { WidgetCard, WidgetBody, ArtifactCard, type WidgetVM, type ArtifactVM } from '../widgets';
import type { IncidentEvent } from '../api/incidents';
import { AGENT_NAME, fmtTime } from '../lib/format';
import { attributionLabel } from '../lib/attribution';
import { isNote } from '../lib/findings';
import { IncidentSubTabs } from '../shared/IncidentSubTabs';
import { useWarroomStore } from './state/warroomStore';
import { otherInvestigators, type OtherInvestigatorGroup } from './otherInvestigators';
import { CanvasWall, type WallItem } from './CanvasWall';
import { CardActions } from './CardActions';
import { RemediationFooter } from './RemediationFooter';
import { REMEDIATION_WIDGET_ID } from './suggestions';
import { StartInvestigation, type StartInput } from './WarRoomHeader';

// Feature 048 framed `Status page` / `Postmortem` / `Comms` as views OF this
// incident (sub-tabs beside the canvas), not places you leave it to reach.
// The strip itself now lives in `features/shared/IncidentSubTabs` so the doc
// pages carry the same tabs and every switch is a client-side navigation.

function HypothesisCard({ events }: { events: IncidentEvent[] }): React.ReactElement | null {
  const latest = [...events].reverse().find((e) => e.type === 'agent.hypothesis.raised');
  if (!latest) return null;
  const p = latest.payload as {
    statement?: string;
    confidence?: number;
    evidence?: string[];
    unsupported?: boolean;
    evidenceDenied?: string[];
  };
  const confidence = typeof p.confidence === 'number' ? Math.round(p.confidence * 100) : null;
  // #1155: sanitizeHypothesisEvidence (#1032) self-flags a hypothesis whose
  // cited evidence was all denied — a bare confidence % here would present it
  // identically to an evidence-backed claim, exactly what that fix exists to
  // prevent. Suppress the confidence meter and say what was denied instead.
  const unsupported = p.unsupported === true;
  const denied = Array.isArray(p.evidenceDenied)
    ? p.evidenceDenied.filter((d): d is string => typeof d === 'string')
    : [];
  return (
    <Card rail={unsupported ? 'danger' : 'strong'} style={{ flex: '1 1 300px' }}>
      <SectionLabel>
        Root-cause hypothesis
        {unsupported && (
          <>
            {' '}
            <span
              className="wg-status wg-status--danger"
              title="Every resource this hypothesis cited was denied — it is a guess, not an evidence-backed claim"
            >
              ⚠ unsupported
            </span>
          </>
        )}
      </SectionLabel>
      <div className="wr-hypothesis-claim">{String(p.statement ?? '')}</div>
      {unsupported ? (
        <div className="wr-confidence">
          No admitted evidence backs this hypothesis
          {confidence !== null && (
            <span className="wr-confidence-value" style={{ color: 'var(--t3)', textDecoration: 'line-through' }}>
              {confidence}%
            </span>
          )}
        </div>
      ) : (
        confidence !== null && (
          <>
            <div className="wr-confidence">
              Confidence <span className="wr-confidence-value">{confidence}%</span>
            </div>
            <div className="wr-confidence-track">
              <div className="wr-confidence-fill" style={{ width: `${confidence}%` }} />
            </div>
          </>
        )
      )}
      {denied.length > 0 && (
        <div className="wr-evidence">
          {denied.map((d, i) => (
            <Chip key={i}>⛔ denied · {d}</Chip>
          ))}
        </div>
      )}
      {Array.isArray(p.evidence) && p.evidence.length > 0 && (
        <div className="wr-evidence">
          {p.evidence.map((ev, i) => (
            <Chip key={i}>{String(ev)}</Chip>
          ))}
        </div>
      )}
      <div className="wg-provenance" style={{ marginTop: 10 }}>
        ✦ raised by {AGENT_NAME}{latest.occurredAt ? ` · ${fmtTime(latest.occurredAt)}` : ''}
      </div>
    </Card>
  );
}

function AgentActivityCard({
  events,
  investigation,
}: {
  events: IncidentEvent[];
  investigation: 'idle' | 'running' | 'concluded' | 'gaveup';
}): React.ReactElement | null {
  const queries = events.filter((e) => e.type === 'agent.query').slice(-14);
  if (!queries.length) return null;
  // Feature 20260817-095429 (FR-003): "live" is a claim about a run in
  // progress — the label used to be hardcoded, and Landfall 51's canvas said
  // "live" eight hours after the run gave up.
  const live = investigation === 'running';
  return (
    <Card rail={live ? 'success' : undefined} style={{ flex: '1.5 1 360px' }}>
      <SectionLabel>
        Agent activity ·{' '}
        <span style={{ color: live ? 'var(--gn)' : 'var(--t3)' }}>{live ? 'live' : 'ended'}</span>
      </SectionLabel>
      <div className="wr-lane">
        {queries.map((e, i) => {
          const p = e.payload as { denied?: boolean; source?: string; operation?: string; resource?: string };
          return (
            <div
              key={e.seq ?? i}
              className={`wr-lane-line ${p.denied ? 'wr-lane-line--denied' : 'wr-lane-line--ok'}`}
            >
              {p.denied
                ? `⛔ denied ${p.source || p.operation ? `${String(p.source ?? '')}/${String(p.operation ?? '')} · ` : ''}${String(p.resource ?? '')}`
                : `✓ ${String(p.source ?? '')}/${String(p.operation ?? '')} · ${String(p.resource ?? '')}`}
            </div>
          );
        })}
      </div>
    </Card>
  );
}

/** One member's sub-investigation (feature 022): their dashboard + trail. */
export interface SubInvestigation {
  humanActorId: string;
  edgeAgentLabel?: string;
  displayName?: string;
  kind?: 'member' | 'guest' | 'agent';
  /** Widgets THIS member's edge agent contributed (their dashboard). */
  widgets: WidgetVM[];
  /** Their findings/hypotheses/queries, oldest first. */
  trail: IncidentEvent[];
  /** Artifacts THIS member/agent shared into the room (feature 025). */
  artifacts: ArtifactVM[];
}

function trailLine(e: IncidentEvent): string {
  const p = e.payload as Record<string, unknown>;
  switch (e.type) {
    case 'edge.finding': return `${isNote(p) ? '◇ note' : '◆ finding'} — ${String(p.text ?? '')}`;
    case 'edge.hypothesis': return `? hypothesis — ${String(p.statement ?? '')}`;
    case 'edge.query': return `✓ queried ${String(p.source ?? '')}/${String(p.operation ?? '')} · ${String(p.resource ?? '')}`;
    case 'edge.action.proposed': return `◇ suggested — ${String(p.description ?? '')}`;
    case 'edge.widget': return `▦ widget — ${String(p.title ?? '')}`;
    default: return e.type;
  }
}

function SubInvestigationTrail({ sub }: { sub: SubInvestigation }): React.ReactElement {
  return (
    <Card rail="strong" style={{ flex: '1.5 1 360px' }}>
      <SectionLabel>Investigation trail</SectionLabel>
      {sub.trail.length === 0 && <div className="wg-empty">Nothing published yet.</div>}
      <div className="wr-lane">
        {sub.trail.map((e, i) => (
          <div key={e.seq ?? i} className="wr-lane-line wr-lane-line--ok">
            {trailLine(e)}
            {e.occurredAt ? <span style={{ color: 'var(--t3)' }}> · {fmtTime(e.occurredAt)}</span> : null}
          </div>
        ))}
      </div>
    </Card>
  );
}

// feature 115 (US3): OtherInvestigatorGroup + otherInvestigators() now live
// in `./otherInvestigators.ts` — a standalone module with no api-barrel
// dependency, so the decision stays unit-testable without dragging in the
// Vite-only api client (this file itself pulls it in via ArtifactList →
// ArtifactCard → fetchArtifactBlob, matching `shadowBadge.ts`'s own
// established reason for existing separately from `useAdmission`).

/** feature 115 (US3): the "Other investigators found" section — a
 * SEPARATE list from the focused investigator's own trail, never merged
 * into it, so FR-007's "distinguishable from the focused investigator's
 * own contributions" holds by construction. Silent (renders nothing) when
 * there is nothing to cross-reference — Edge Case 3. */
function OtherInvestigatorsSection({ groups }: { groups: OtherInvestigatorGroup[] }): React.ReactElement | null {
  if (groups.length === 0) return null;
  return (
    <Card style={{ flex: '1.5 1 360px' }}>
      <SectionLabel>Other investigators found</SectionLabel>
      {groups.map((g) => {
        const who = attributionLabel(g);
        return (
          <div key={g.humanActorId} className="wr-other-investigator">
            <div className="wr-other-investigator-name">{who}</div>
            <div className="wr-lane">
              {g.trail.map((e, i) => (
                <div key={e.seq ?? i} className="wr-lane-line wr-lane-line--muted">
                  {trailLine(e)}
                </div>
              ))}
            </div>
          </div>
        );
      })}
    </Card>
  );
}

interface CanvasPanelProps {
  /** For the sub-tab strip's links + the empty-state CTA's org context. */
  slug: string;
  incident: string;
  widgets: WidgetVM[];
  events: IncidentEvent[];
  /** Artifacts shared into the room (feature 025), shown on the shared canvas. */
  artifacts?: ArtifactVM[];
  /** When set, the canvas shows this member's sub-investigation instead. */
  sub?: SubInvestigation | null;
  onExitSub?: () => void;
  /** Feature 029: an extra panel (context vetting) shown atop the shared canvas. */
  extra?: React.ReactNode;
  /** Feature 048 — the empty canvas becomes the primary "Start investigation"
   * call to action, wired to the SAME handler/state as the header's button. */
  investigation: 'idle' | 'running' | 'concluded' | 'gaveup';
  /** Feature 20260921-101054 (FR-027): `{ focus }` when a suspicion was
   * typed; a method signature so a `() => void` page handler still fits. */
  onStart(input?: StartInput): void;
  /** #1132: the incident is archived — the empty state must explain that
   * instead of offering "Start investigation" as the next step. */
  archived?: boolean;
  /** #1031: mirrors WarRoomHeader's startError — same handler, same refusal. */
  startError?: string | null;
  /** #1033: seqs flagged wrong and quarantined (feature 029) — passed straight
   * through to WidgetCard so a widget echoing a debunked hypothesis/finding
   * stops claiming "signed ✓ · live". */
  quarantinedSeqs?: Set<number>;
  /** Feature 20260817-095429 (FR-014): edge widgets pinned to the shared
   * canvas (already folded + supersession-resolved by the page). */
  pinnedWidgets?: WidgetVM[];
  onPin?: (sourceSeq: number) => void;
  onUnpin?: (sourceSeq: number) => void;
  /** 20260903-223324 (US1): the Remediation widget's footer — whether the
   * incident is open and how to record a suggestion as applied outside Landfall. */
  incidentOpen?: boolean;
  onMarkApplied?: (sourceSeq: number, remediationId?: string) => void;
  /** An unknown `?sub=` landed here: say so once (FR-013 edge case). */
  subNotice?: string | null;
  /** 20260904-130050: the window + live control row, rendered first in the wall. */
  toolbar?: React.ReactNode;
  /** 20260904-130050: a refresh cycle is in flight (query-backed cards dim). */
  fetching?: boolean;
  /** 20260904-130050: re-query the canvas now (one batched call). */
  onRefresh?: () => void;
}

export function CanvasPanel({
  slug,
  incident,
  widgets,
  events,
  artifacts = [],
  sub,
  onExitSub,
  extra,
  investigation,
  onStart,
  archived = false,
  startError = null,
  quarantinedSeqs,
  pinnedWidgets = [],
  onPin,
  onUnpin,
  incidentOpen,
  onMarkApplied,
  subNotice = null,
  toolbar = null,
  fetching = false,
  onRefresh,
}: CanvasPanelProps): React.ReactElement {
  const flashWidgetId = useWarroomStore((s) => s.flashWidgetId);
  const clearFlash = useWarroomStore((s) => s.clearFlash);

  useEffect(() => {
    if (!flashWidgetId) return;
    document
      .querySelector(`[data-widget-id="${CSS.escape(flashWidgetId)}"]`)
      ?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    const h = setTimeout(clearFlash, 950);
    return () => clearTimeout(h);
  }, [flashWidgetId, clearFlash]);

  // Feature 20260817-095429 (FR-015/FR-016): every card in the wall is a
  // sortable item; expand/pin actions live in the card head.
  const widgetItem = (w: WidgetVM, extra?: React.ReactNode): WallItem => ({
    id: w.id,
    render: (chrome) => (
      <WidgetCard
        key={w.id}
        widget={w}
        flash={flashWidgetId === w.id}
        quarantinedSeqs={quarantinedSeqs}
        chrome={chrome}
        fetching={fetching && Boolean(w.moduleId)}
        onRefresh={onRefresh}
        actions={
          <CardActions title={w.title} expanded={() => <div className="wg-body"><WidgetBody widget={w} /></div>}>
            {extra}
          </CardActions>
        }
        footer={
          w.id === REMEDIATION_WIDGET_ID ? (
            <RemediationFooter events={events} incidentOpen={incidentOpen} onMarkApplied={onMarkApplied} />
          ) : undefined
        }
      />
    ),
  });
  const artifactItem = (a: ArtifactVM): WallItem => ({
    id: `artifact-${a.artifactId}`,
    render: (chrome) => <ArtifactCard key={a.artifactId} artifact={a} chrome={chrome} />,
  });
  const pinAction = (w: WidgetVM): React.ReactNode => {
    if (w.sourceSeq == null) return null;
    if (w.pinned) {
      return onUnpin ? (
        <button type="button" className="wg-action" title="Remove from the shared canvas" onClick={() => onUnpin(w.sourceSeq as number)}>
          unpin
        </button>
      ) : null;
    }
    return onPin ? (
      <button type="button" className="wg-action" title="Show this widget on the shared canvas for everyone" onClick={() => onPin(w.sourceSeq as number)}>
        ⌖ pin to canvas
      </button>
    ) : null;
  };

  // Sub-investigation mode (022): one member's dashboard + trail.
  if (sub) {
    // feature 024: name the investigator, never show the raw humanActorId.
    const who = attributionLabel(sub);
    // feature 115 (US3): everyone else's edge.* activity, cross-referenced
    // on this same focused view — excludes the diagnosis agent by
    // construction (otherInvestigators only reads edge.* events).
    const others = otherInvestigators(events, sub.humanActorId);
    return (
      <main className="wr-canvas">
        {/* Design revision 2026-09-03: the sub-investigation's own line (who,
            artifact count, the back control) sits at the end of the tab strip
            rather than on a header row of its own. */}
        <IncidentSubTabs
          slug={slug}
          incident={incident}
          active="canvas"
          trailing={
            <>
              <SectionLabel>Sub-investigation · {who}</SectionLabel>
              {/* feature 115 (US2): visible BEFORE any scrolling — the immediate
                  indicator the reported gap asked for. Present only when there's
                  something to show (SC-003: no misleading "0 artifacts" badge). */}
              {sub.artifacts.length > 0 && (
                <span className="wr-canvas-count">
                  {sub.artifacts.length} artifact{sub.artifacts.length === 1 ? '' : 's'} shared
                </span>
              )}
              {/* Feature 031 US4: the shared back control, always top-right. */}
              <BackButton onBack={onExitSub} label="Back to the shared canvas" />
            </>
          }
        />
        <CanvasWall
          slug={slug}
          incident={incident}
          scope={`sub:${sub.humanActorId}`}
          items={[...sub.widgets.map((w) => widgetItem(w, pinAction(w))), ...sub.artifacts.map(artifactItem)]}
          before={
            sub.widgets.length === 0 ? (
              <div className="wr-wall-empty">
                <div>
                  No dashboard yet.
                  <small>Their agent adds widgets here with post_widget.</small>
                </div>
              </div>
            ) : null
          }
        >
          <SubInvestigationTrail sub={sub} />
          <OtherInvestigatorsSection groups={others} />
        </CanvasWall>
      </main>
    );
  }

  // A widget being BUILT (agent.widget.requested — fired before it becomes a
  // projected widget) already counts as content, so the "Canvas is empty"
  // placeholder clears the moment the first widget starts (031 follow-up).
  const building = events.some((e) => e.type === 'agent.widget.requested' || e.type === 'agent.widget.executed');
  const hasContent = widgets.length > 0 || artifacts.length > 0 || pinnedWidgets.length > 0 || building;
  const total = widgets.length + pinnedWidgets.length;
  return (
    <main className="wr-canvas">
      {/* Design revision 2026-09-03: the canvas note and the widget count ride
          the tab strip's right end; the canvas used to open with two header
          rows of its own (this note, then the main-context line) under the
          tabs. The main context now lives entirely on the Context tab, whose
          tab badge and the header's "waiting on you" chip carry the signal. */}
      <IncidentSubTabs
        slug={slug}
        incident={incident}
        active="canvas"
        trailing={
          <>
            <span className="wr-canvas-sub">✦ built by the agent · reshape it by prompt</span>
            {hasContent && (
              <span className="wr-canvas-count">
                {total} widget{total === 1 ? '' : 's'}
                {pinnedWidgets.length > 0 ? ` · ${pinnedWidgets.length} pinned` : ''}
              </span>
            )}
          </>
        }
      />
      {subNotice && <div className="wr-sub-notice">{subNotice}</div>}
      <CanvasWall
        slug={slug}
        incident={incident}
        scope="shared"
        items={[
          ...widgets.map((w) => widgetItem(w)),
          ...pinnedWidgets.map((w) => widgetItem(w, pinAction(w))),
          ...artifacts.map(artifactItem),
        ]}
        before={
          <>
            {toolbar}
            {extra}
            {!hasContent && (
              <div className="wr-wall-empty">
                {/* Feature 048 — the empty canvas IS the onboarding surface: it used
                    to just describe what would eventually happen while the one
                    action that makes it happen sat in a collapsed drawer on the
                    other side of the screen. Same handler as the header's button;
                    once an investigation starts this becomes a status line instead
                    of disappearing outright, so the empty wall still explains
                    itself. */}
                <div>
                  <div className="wr-wall-empty-title">
                    {archived && investigation === 'idle' ? 'This incident is archived.' : 'Nothing here yet.'}
                  </div>
                  {archived && investigation === 'idle' ? (
                    // #1132: a skipped guided demo lands here — say what happened
                    // and what to do next instead of offering a CTA on a closed room.
                    <small>
                      {events.some((e) => e.type === 'demo.marked')
                        ? 'The guided demo was skipped or finished — replay it from Home to watch the agent investigate.'
                        : 'Declare a new incident to start an investigation.'}
                    </small>
                  ) : (
                    <small>Start the investigation and the agent builds this as it works.</small>
                  )}
                  {investigation === 'idle' && !archived && (
                    <div className="wr-wall-empty-cta">
                      {/* FR-027: the empty canvas has room for the suspicion
                          line, so the field is open from the start here. */}
                      <StartInvestigation onStart={onStart} variant="primary" label="▶ Start investigation" defaultOpen />
                      {startError && (
                        <div className="wr-start-error" role="alert">
                          {startError}
                        </div>
                      )}
                    </div>
                  )}
                  {investigation === 'running' && (
                    <div className="wr-wall-empty-status">
                      <AgentMark /> Agent investigating…
                    </div>
                  )}
                  {investigation === 'concluded' && (
                    <div className="wr-wall-empty-status">✓ Investigation complete</div>
                  )}
                  {investigation === 'gaveup' && (
                    // #1304: honest ending + the retry the header also offers.
                    <div className="wr-wall-empty-cta">
                      <div className="wr-wall-empty-status">
                        Investigation ended — no root cause found.
                      </div>
                      <StartInvestigation onStart={onStart} variant="outline" label="↻ Investigate again" />
                    </div>
                  )}
                </div>
              </div>
            )}
          </>
        }
      >
        <HypothesisCard events={events} />
        <AgentActivityCard events={events} investigation={investigation} />
      </CanvasWall>
    </main>
  );
}
