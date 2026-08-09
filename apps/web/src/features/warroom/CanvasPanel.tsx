// The right canvas column: the agent-built widget wall plus the hypothesis
// card and the live agent-activity lane, all folded from real timeline events.
import React, { useEffect } from 'react';
import { AgentMark, Button, Card, Chip, SectionLabel, BackButton } from '../../ds';
import { WidgetCard, type WidgetVM, type ArtifactVM } from '../../widgets';
import type { IncidentEvent } from '../../api';
import { fmtTime, participantName } from '../../lib/format';
import { href } from '../../app/routes';
import { ArtifactList } from './ArtifactList';
import { useWarroomStore } from './state/warroomStore';

/**
 * Feature 048 — `Status page` / `Postmortem` / `Comms` used to be nav links
 * inside the now-deleted side menu, which framed them as places you LEAVE the
 * incident to reach. They are views OF this incident, so they render as
 * ordinary sub-tabs beside the canvas instead. `Integrations` is dropped
 * entirely here — it is org-scoped and now lives under the persistent rail's
 * Settings destination, not on any one incident. No `Timeline` tab: there is
 * no timeline surface yet to link to (a dead tab is worse than no tab).
 */
function CanvasSubTabs({ slug, incident }: { slug: string; incident: string }): React.ReactElement {
  return (
    <nav className="wr-subtabs" aria-label="Incident views">
      <span className="wr-subtab wr-subtab--active" aria-current="page">
        Canvas
      </span>
      <a className="wr-subtab" href={href.postmortem(slug, incident)}>
        Postmortem
      </a>
      <a className="wr-subtab" href={href.comms(slug, incident)}>
        Comms
      </a>
      <a className="wr-subtab" href={href.status(slug, incident)}>
        Status
      </a>
    </nav>
  );
}

function HypothesisCard({ events }: { events: IncidentEvent[] }): React.ReactElement | null {
  const latest = [...events].reverse().find((e) => e.type === 'agent.hypothesis.raised');
  if (!latest) return null;
  const p = latest.payload as { statement?: string; confidence?: number; evidence?: string[] };
  const confidence = typeof p.confidence === 'number' ? Math.round(p.confidence * 100) : null;
  return (
    <Card rail="strong" style={{ flex: '1 1 300px' }}>
      <SectionLabel>Root-cause hypothesis</SectionLabel>
      <div className="wr-hypothesis-claim">{String(p.statement ?? '')}</div>
      {confidence !== null && (
        <>
          <div className="wr-confidence">
            Confidence <span className="wr-confidence-value">{confidence}%</span>
          </div>
          <div className="wr-confidence-track">
            <div className="wr-confidence-fill" style={{ width: `${confidence}%` }} />
          </div>
        </>
      )}
      {Array.isArray(p.evidence) && p.evidence.length > 0 && (
        <div className="wr-evidence">
          {p.evidence.map((ev, i) => (
            <Chip key={i}>{String(ev)}</Chip>
          ))}
        </div>
      )}
      <div className="wg-provenance" style={{ marginTop: 10 }}>
        ✦ raised by the Diagnosis Agent{latest.occurredAt ? ` · ${fmtTime(latest.occurredAt)}` : ''}
      </div>
    </Card>
  );
}

function AgentActivityCard({ events }: { events: IncidentEvent[] }): React.ReactElement | null {
  const queries = events.filter((e) => e.type === 'agent.query').slice(-14);
  if (!queries.length) return null;
  return (
    <Card rail="success" style={{ flex: '1.5 1 360px' }}>
      <SectionLabel>
        Agent activity · <span style={{ color: 'var(--gn)' }}>live</span>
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
                ? `⛔ denied ${String(p.resource ?? '')}`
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
    case 'edge.finding': return `◆ finding — ${String(p.text ?? '')}`;
    case 'edge.hypothesis': return `? hypothesis — ${String(p.statement ?? '')}`;
    case 'edge.query': return `✓ queried ${String(p.source ?? '')}/${String(p.operation ?? '')} · ${String(p.resource ?? '')}`;
    case 'edge.action.proposed': return `◇ proposed — ${String(p.description ?? '')} (needs approval)`;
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
  investigation: 'idle' | 'running' | 'concluded';
  onStart: () => void;
  /** #1031: mirrors WarRoomHeader's startError — same handler, same refusal. */
  startError?: string | null;
  /** #1033: seqs flagged wrong and quarantined (feature 029) — passed straight
   * through to WidgetCard so a widget echoing a debunked hypothesis/finding
   * stops claiming "signed ✓ · live". */
  quarantinedSeqs?: Set<number>;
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
  startError = null,
  quarantinedSeqs,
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

  // Sub-investigation mode (022): one member's dashboard + trail.
  if (sub) {
    // feature 024: name the investigator, never show the raw humanActorId.
    const who = `${participantName(sub)}${sub.kind === 'guest' ? ' (guest)' : ''}${sub.edgeAgentLabel ? ` · ${sub.edgeAgentLabel}` : ''}`;
    return (
      <main className="wr-canvas">
        <CanvasSubTabs slug={slug} incident={incident} />
        <div className="wr-canvas-head">
          <SectionLabel>Sub-investigation · {who}</SectionLabel>
          <span className="wr-canvas-sub">▦ dashboard + trail published by this investigator</span>
          {/* Feature 031 US4: the shared back control, always top-right. */}
          <BackButton onBack={onExitSub} label="Back to the shared canvas" />
        </div>
        <div className="wr-wall">
          {sub.widgets.length === 0 && (
            <div className="wr-wall-empty">
              <div>
                No dashboard yet.
                <small>Their agent adds widgets here with post_widget.</small>
              </div>
            </div>
          )}
          {sub.widgets.map((w) => (
            <WidgetCard key={w.id} widget={w} quarantinedSeqs={quarantinedSeqs} />
          ))}
          <ArtifactList artifacts={sub.artifacts} title="Artifacts shared by this investigator" />
          <SubInvestigationTrail sub={sub} />
        </div>
      </main>
    );
  }

  // A widget being BUILT (agent.widget.requested — fired before it becomes a
  // projected widget) already counts as content, so the "Canvas is empty"
  // placeholder clears the moment the first widget starts (031 follow-up).
  const building = events.some((e) => e.type === 'agent.widget.requested' || e.type === 'agent.widget.executed');
  const hasContent = widgets.length > 0 || artifacts.length > 0 || building;
  return (
    <main className="wr-canvas">
      <CanvasSubTabs slug={slug} incident={incident} />
      <div className="wr-canvas-head">
        <span className="wr-canvas-sub">
          ✦ built by the agent from this conversation · reshape it by prompt
        </span>
        {hasContent && (
          <span className="wr-canvas-count">
            {widgets.length} widget{widgets.length === 1 ? '' : 's'}
          </span>
        )}
      </div>
      <div className="wr-wall">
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
              <div className="wr-wall-empty-title">Nothing here yet.</div>
              <small>Start the investigation and the agent builds this as it works.</small>
              {investigation === 'idle' && (
                <div className="wr-wall-empty-cta">
                  <Button variant="primary" onClick={onStart}>
                    ▶ Start investigation
                  </Button>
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
            </div>
          </div>
        )}
        {widgets.map((w) => (
          <WidgetCard key={w.id} widget={w} flash={flashWidgetId === w.id} quarantinedSeqs={quarantinedSeqs} />
        ))}
        <ArtifactList artifacts={artifacts} />
        <HypothesisCard events={events} />
        <AgentActivityCard events={events} />
      </div>
    </main>
  );
}
