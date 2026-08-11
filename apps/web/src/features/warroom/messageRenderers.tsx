// Event-type → chat-message renderers. The stream is a pure projection over
// the incident timeline; each event type gets its design idiom. Approval-gate
// honesty: only `remediation.proposed` events carry a real remediationId +
// version and get the executing Approve button; `agent.remediation.proposed`
// bubbles are informational (propose-only).
import React from 'react';
import { AgentMark, Button, SourceBadge } from '../../ds';
import { fmtTime, initials, participantName } from '../../lib/format';
import type { IncidentEvent } from '../../api';
import { agentColor } from './agentColor';
import type { RemediationStatus } from './remediationStatus';

/** Wraps agent-authored content: ✦ avatar, meta line, well bubble. */
export function AgentBubble({
  time,
  children,
}: {
  time?: string;
  children: React.ReactNode;
}): React.ReactElement {
  return (
    <div className="wr-msg">
      <AgentMark avatar />
      <div className="wr-msg-main">
        <div className="wr-msg-meta">
          <b>Diagnosis Agent</b>
          {time ? ` · ${time}` : ''}
        </div>
        <div className="wr-bubble">{children}</div>
      </div>
    </div>
  );
}

/** Edge-agent contribution, attributed to the member + their agent (◆), in that
 * participant's color so investigators are visually distinct. */
function EdgeBubble({
  who,
  label,
  time,
  color,
  children,
}: {
  who: string;
  label: string;
  time?: string;
  color: string;
  children: React.ReactNode;
}): React.ReactElement {
  return (
    <div className="wr-msg wr-msg--edge">
      <span className="wr-avatar-edge" style={{ background: `${color}22`, borderColor: color, color }}>◆</span>
      <div className="wr-msg-main">
        <div className="wr-msg-meta">
          <b style={{ color }}>{who}</b> · {label}
          {time ? ` · ${time}` : ''}
        </div>
        <div className="wr-bubble" style={{ borderLeft: `3px solid ${color}` }}>{children}</div>
      </div>
    </div>
  );
}

/** A prominent, colored "X joined the investigation" line (feature 022). */
function JoinLine({ who, color, time }: { who: string; color: string; time?: string }): React.ReactElement {
  return (
    <div className="wr-joinline" style={{ borderColor: `${color}55`, background: `${color}14` }}>
      <span className="wr-joinline-dot" style={{ background: color }} />
      <span className="wr-joinline-badge" style={{ background: `${color}22`, color, borderColor: color }}>◆</span>
      <span>
        <b style={{ color }}>{who}</b> joined the investigation
      </span>
      {time ? <span className="wr-joinline-time">{time}</span> : null}
    </div>
  );
}

/** A human chat message — right-aligned, accent-tinted. */
function HumanBubble({
  who,
  time,
  children,
}: {
  who: string;
  time?: string;
  children: React.ReactNode;
}): React.ReactElement {
  return (
    <div className="wr-msg wr-msg--human">
      <span className="wr-avatar-human">{initials(who)}</span>
      <div className="wr-msg-main">
        <div className="wr-msg-meta">
          {who}
          {time ? ` · ${time}` : ''}
        </div>
        <div className="wr-bubble wr-bubble--human">{children}</div>
      </div>
    </div>
  );
}

function SystemLine({
  tone,
  children,
}: {
  tone?: 'success' | 'warning' | 'danger' | 'accent';
  children: React.ReactNode;
}): React.ReactElement {
  return <div className={`wr-sysline${tone ? ` wr-sysline--${tone}` : ''}`}>{children}</div>;
}

interface RenderContext {
  /** #1034: two distinct steps, not one combined action. */
  onApprove: (remediationId: string, version: string) => void;
  onExecute: (remediationId: string) => void;
  approvePendingId: string | null;
  /** Latest lifecycle stage per remediationId, folded from the timeline. */
  remediationStatus: Map<string, RemediationStatus>;
  onFlashWidget: (widgetId: string) => void;
}

/** Renders one timeline event as a chat entry (null = not part of the stream). */
export function renderMessage(
  e: IncidentEvent,
  key: number,
  ctx: RenderContext,
): React.ReactElement | null {
  const p = e.payload as Record<string, string | number | boolean | string[]>;
  const time = fmtTime(e.occurredAt);

  switch (e.type) {
    case 'chat.message': {
      // #1305: the append path stamps the sender's displayName onto the
      // payload — prefer it, and fall back to a compact id handle only for
      // events that genuinely carry no name (pre-fix history).
      const stamped = typeof p.displayName === 'string' && p.displayName.trim() ? p.displayName.trim() : null;
      const actor = String(e.actorId ?? 'you');
      const who = stamped ?? (/^[0-9a-f-]{20,}$/i.test(actor) ? `member ${actor.slice(0, 8)}` : actor);
      return (
        <HumanBubble key={key} who={who} time={time}>
          {String(p.text ?? '')}
        </HumanBubble>
      );
    }

    case 'agent.run.started':
      return (
        <SystemLine key={key}>Agent started · resolving {String(p.entity ?? 'entity')}…</SystemLine>
      );

    case 'agent.query':
      // #1045: named as a DECISION ("investigating X"), not just a completed-
      // action log — with the source badge so which integration it relies on
      // is visible at a glance, same as a widget's own badge.
      return (
        <div key={key} className={`wr-queryline${p.denied ? ' wr-queryline--denied' : ''}`}>
          <SourceBadge sourceId={p.denied ? undefined : (p.source as string)} />
          {p.denied ? (
            <>⛔ denied · {String(p.resource)}</>
          ) : (
            <>
              🔎 Investigating <b>{String(p.resource)}</b>{' '}
              <span className="ds-muted">via {String(p.source)}/{String(p.operation)}</span>
            </>
          )}
        </div>
      );

    case 'agent.message': {
      // feature 026: the system agent's chat reply to a human question.
      const prov = (p.provenance as string[] | undefined) ?? [];
      return (
        <AgentBubble key={key} time={time}>
          {String(p.text)}
          {prov.length > 0 && (
            <div style={{ marginTop: 6, fontSize: 11, color: 'var(--t3)' }}>
              based on: {prov.join(', ')}
            </div>
          )}
        </AgentBubble>
      );
    }

    case 'agent.finding':
      return (
        <AgentBubble key={key} time={time}>
          <b>✦ Finding</b> <span className="wr-mono">[{String(p.resource)}]</span> {String(p.text)}
        </AgentBubble>
      );

    // feature 034: an ADMITTED claim. It only reaches the feed at all once it has
    // earned admission (ChatStream filters on the admitted set) — so by the time
    // this renders, the gate has already been passed. Rendered as an ordinary
    // room contribution: admission changed its VISIBILITY, not its authority.
    case 'claim.staged':
      return (
        <AgentBubble key={key} time={time}>
          <b>✦ Claim</b> <span className="wr-mono">[{String(p.claimClass ?? 'claim')}]</span>{' '}
          {String(p.statement ?? '')}
          {p.displayName ? <span className="ds-muted"> — {String(p.displayName)}</span> : null}
        </AgentBubble>
      );

    case 'agent.hypothesis.raised':
      return (
        <AgentBubble key={key} time={time}>
          <b style={{ color: 'var(--ac)' }}>
            Root-cause hypothesis ({Math.round(Number(p.confidence) * 100)}%):
          </b>{' '}
          {String(p.statement)}
          <div style={{ marginTop: 6, fontSize: 12, color: 'var(--ac)' }}>
            evidence: {((p.evidence as string[]) ?? []).join(', ')}
          </div>
        </AgentBubble>
      );

    case 'agent.widget.requested':
      // feature 024 (US5): narrate the build as it starts — a skeleton widget
      // appears on the canvas in parallel. Text is drawn only from real event
      // fields (title/resource), never fabricated code.
      // #1045: source badge when this build names one (w-status/w-remediation
      // are aggregate across the whole investigation and legitimately don't).
      return (
        <div key={key} className="wr-widget-building">
          <SourceBadge sourceId={p.source as string | undefined} />
          <span className="wr-building-spinner" aria-hidden="true">✦</span> building{' '}
          <b>{String(p.title ?? p.widgetId ?? 'widget')}</b>
          {p.resource ? <> — running <span className="wr-mono">{String(p.resource)}</span>…</> : '…'}
        </div>
      );

    case 'agent.widget.executed':
      return (
        <button
          key={key}
          type="button"
          className="wr-widget-chip"
          onClick={() => ctx.onFlashWidget(String(p.widgetId ?? ''))}
          title="Show on the canvas"
        >
          ✦ Added {String(p.type ?? 'widget')} → {String(p.title ?? p.widgetId ?? '')}
        </button>
      );

    case 'agent.remediation.proposed':
      return (
        <AgentBubble key={key} time={time}>
          <div className="wr-proposal-label">
            Proposed remediation <span className="needs">· needs approval</span>
          </div>
          <div style={{ margin: '5px 0' }}>{String(p.description)}</div>
          <div className="wr-dryrun">$ dry-run · {String(p.dryRunPreview ?? '')}</div>
          <div className="wr-approval-note">
            Propose-only — promoted proposals appear below as approvable remediations. The agent
            never executes unattended. ✦
          </div>
        </AgentBubble>
      );

    case 'agent.run.concluded':
      return (
        <SystemLine key={key} tone="success">
          ✓ Investigation complete
        </SystemLine>
      );

    case 'agent.run.gaveup':
      return (
        <SystemLine key={key} tone="warning">
          Investigation ended: {String(p.error ?? '')}
        </SystemLine>
      );

    case 'remediation.proposed': {
      const rid = String(p.remediationId ?? '');
      const ver = String(p.version ?? '');
      const pending = ctx.approvePendingId === rid;
      // #1304: an insufficient-evidence / "(no action)" proposal is a status,
      // not a decision — an Approve button on a no-op wears needs-human-approval
      // urgency while approving it does nothing. Render it informational.
      const noAction =
        p.insufficientEvidence === true || String(p.dryRunPreview ?? '') === '(no action)';
      if (noAction) {
        return (
          <AgentBubble key={key} time={time}>
            <div className="wr-proposal-label">Remediation status</div>
            <div style={{ margin: '5px 0' }}>{String(p.description)}</div>
            <div className="wr-approval-note">
              Nothing to approve yet — the agent has no evidence-backed action to propose. ✦
            </div>
          </AgentBubble>
        );
      }
      // Feature 027's dual-track tag ('fast-stabilization' |
      // 'production-mitigation', absent on the older feature-007 single-track
      // path) used to be read here purely to attach to an analytics event.
      // Feature 102 moved that event to the server, which reads the tag off the
      // proposal itself rather than off what a button happened to be rendering.
      // #1034: THIS bubble's own version decides what it shows — a
      // re-proposal (new version, same remediationId) must show a fresh
      // "Approve" again, never inherit an older version's status.
      const current = ctx.remediationStatus.get(rid);
      const mine = current && current.version === ver ? current.stage : null;
      return (
        <AgentBubble key={key} time={time}>
          <div className="wr-proposal-label">
            Remediation proposed <span className="needs">· needs human approval</span>
          </div>
          <div style={{ margin: '5px 0' }}>{String(p.description)}</div>
          <div className="wr-dryrun">$ dry-run · {String(p.dryRunPreview ?? '')}</div>
          {mine === null && (
            <>
              <div style={{ display: 'flex', gap: 8 }}>
                <Button
                  variant="primary"
                  small
                  disabled={pending}
                  onClick={() => {
                    // `agent_action.approved` is emitted by the server
                    // (feature 102). The `dry_run: true` written here was a
                    // literal, so the property could never report a real
                    // execution even once live execution is enabled — and it
                    // fired on click rather than on success, counting
                    // approvals that failed.
                    ctx.onApprove(rid, ver);
                  }}
                >
                  {pending ? 'Approving…' : 'Approve'}
                </Button>
                <Button variant="outline" small>
                  Not yet
                </Button>
              </div>
              <div className="wr-approval-note">Approving does not run it — that is a separate step. ✦</div>
            </>
          )}
          {(mine === 'approved' || mine === 'executing') && (
            <>
              <div style={{ display: 'flex', gap: 8 }}>
                <Button
                  variant="primary"
                  small
                  disabled={pending || mine === 'executing'}
                  onClick={() => ctx.onExecute(rid)}
                >
                  {pending || mine === 'executing' ? 'Running…' : 'Run now (dry-run)'}
                </Button>
              </div>
              <div className="wr-approval-note">
                Approved — nothing has run yet. Execution is dry-run/simulated. ✦
              </div>
            </>
          )}
          {mine === 'executed' && <div className="wr-approval-note">✓ Approved and executed — see below.</div>}
          {mine === 'failed' && <div className="wr-approval-note">Approved, but execution failed — see below.</div>}
        </AgentBubble>
      );
    }

    case 'remediation.approved':
      return (
        <SystemLine key={key} tone="accent">
          ✓ Remediation approved by {String(p.approvedBy ?? 'a human')}
        </SystemLine>
      );

    case 'remediation.executed':
      return (
        <SystemLine key={key} tone="success">
          ✓ Remediation executed {p.simulated ? '(simulated)' : ''} — {String(p.output ?? '')}
        </SystemLine>
      );

    case 'remediation.failed':
      return (
        <SystemLine key={key} tone="danger">
          Remediation failed: {String(p.reason ?? '')}
        </SystemLine>
      );

    default:
      break;
  }

  // feature 006 — edge-agent contributions (colored per participant, 022)
  if (e.type.startsWith('edge.')) {
    // feature 024: attribute by the resolved display name — never the raw id.
    const name = participantName({
      displayName: p.displayName != null ? String(p.displayName) : undefined,
      edgeAgentLabel: p.edgeAgentLabel != null ? String(p.edgeAgentLabel) : undefined,
      kind: p.kind != null ? String(p.kind) : undefined,
    });
    const guestTag = p.kind === 'guest' ? ' (guest)' : '';
    const who = `${name}${guestTag}${
      p.edgeAgentLabel ? ` · ${String(p.edgeAgentLabel)}` : ''
    }`;
    const color = agentColor(p.humanActorId ? String(p.humanActorId) : undefined);
    if (e.type === 'edge.participant.joined') {
      return <JoinLine key={key} who={`${name}${guestTag}`} color={color} time={time} />;
    }
    if (e.type === 'edge.query') {
      return (
        <EdgeBubble key={key} who={who} label="query" time={time} color={color}>
          <span className="wr-mono">
            ✓ {String(p.source)}/{String(p.operation)} · {String(p.resource)}
          </span>
        </EdgeBubble>
      );
    }
    if (e.type === 'edge.finding') {
      return (
        <EdgeBubble key={key} who={who} label="finding" time={time} color={color}>
          {String(p.text)}
        </EdgeBubble>
      );
    }
    if (e.type === 'edge.hypothesis') {
      return (
        <EdgeBubble key={key} who={who} label="hypothesis" time={time} color={color}>
          {String(p.statement)}
        </EdgeBubble>
      );
    }
    if (e.type === 'edge.widget') {
      return (
        <EdgeBubble key={key} who={who} label="sub-investigation widget" time={time} color={color}>
          <span className="wr-mono">▦ {String(p.title ?? 'widget')}</span> — added to their
          sub-investigation dashboard (click their tile to view).
        </EdgeBubble>
      );
    }
    if (e.type === 'edge.action.proposed') {
      return (
        <EdgeBubble key={key} who={who} label="proposed remediation · needs approval" time={time} color={color}>
          <div style={{ marginBottom: 6 }}>{String(p.description)}</div>
          <div className="wr-approval-note">
            Propose-only — promote to a remediation proposal to approve + execute. ◆
          </div>
        </EdgeBubble>
      );
    }
  }

  return null;
}
