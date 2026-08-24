// Event-type → chat-message renderers. The stream is a pure projection over
// the incident timeline; each event type gets its design idiom. Approval-gate
// honesty: only `remediation.proposed` events carry a real remediationId +
// version and get the executing Approve button; `agent.remediation.proposed`
// bubbles are informational (propose-only).
import React from 'react';
import { AgentMark, Button, SourceBadge } from '../../ds';
import { AGENT_NAME, fmtTime, initials, participantName } from '../../lib/format';
import type { IncidentEvent } from '../../api';
import { agentColor } from './agentColor';
import type { AppliedExternally, RemediationStatus } from './remediationStatus';
import { attributionFromPayload, attributionLabel } from '../../lib/attribution';
import { isNote } from '../../lib/findings';
import type { AnswerRef } from './answers';
import type { QueryGroup } from './coalesceQueries';
import { isDirectedAddress } from './isDirectedAddress';

/**
 * Feature 20260818 (T026): a compact, human-readable label for a finding's
 * `codeRef` — `owner/repo` plus, when present, the file path and line range
 * or PR number. The permalink itself (pinned to the commit SHA, not a
 * branch — spec SC-003) is what the badge links to; this text is only what
 * a reader sees before clicking.
 */
export function codeRefLabel(ref: {
  owner: string;
  repo: string;
  path?: string;
  lineStart?: number;
  lineEnd?: number;
  pullRequestNumber?: number;
}): string {
  let label = `${ref.owner}/${ref.repo}`;
  if (ref.path) {
    label += `:${ref.path}`;
    if (ref.lineStart) {
      label += ref.lineEnd && ref.lineEnd !== ref.lineStart ? `#L${ref.lineStart}-${ref.lineEnd}` : `#L${ref.lineStart}`;
    }
  } else if (ref.pullRequestNumber) {
    label += ` #${ref.pullRequestNumber}`;
  }
  return label;
}

/** The server stamps `displayName` from the user's profile, falling back to
 * the email (#1305). For a room line, the local part reads as a name; the
 * domain does not. Never an id. */
export function friendlyName(name: string): string {
  const t = name.trim();
  const at = t.indexOf('@');
  return at > 0 && !/\s/.test(t) ? t.slice(0, at) : t;
}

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
          <b>{AGENT_NAME}</b>
          {time ? ` · ${time}` : ''}
        </div>
        <div className="wr-bubble">{children}</div>
      </div>
    </div>
  );
}

/** Was this item published by the investigator's background bridge?
 *
 * The bridge publishes under the SAME room identity as its investigator
 * (war-room bridge spec D1) — a second identity would let one human corroborate
 * their own claim and silently inflate vetting quorum. So provenance rides the
 * ITEM, and this field is the only thing distinguishing the two. */
function publishedViaBridge(payload: Record<string, unknown>): boolean {
  return payload['publishedVia'] === 'bridge';
}

/** Edge-agent contribution, attributed to the member + their agent (◆), in that
 * participant's color so investigators are visually distinct. */
function EdgeBubble({
  who,
  label,
  time,
  color,
  viaBridge,
  children,
}: {
  who: string;
  label: string;
  time?: string;
  color: string;
  /** Published by this investigator's background bridge rather than by a direct
   * action of their agent (war-room bridge, FR-004 / SC-003). */
  viaBridge?: boolean;
  children: React.ReactNode;
}): React.ReactElement {
  return (
    <div className="wr-msg wr-msg--edge">
      <span className="wr-avatar-edge" style={{ background: `${color}22`, borderColor: color, color }}>◆</span>
      <div className="wr-msg-main">
        <div className="wr-msg-meta">
          <b style={{ color }}>{who}</b> · {label}
          {viaBridge ? (
            // Deliberately quiet. It is the SAME person either way, so this has
            // to read as a qualifier on the item and not as a second
            // participant — anything louder would imply two people where there
            // is one, which is the exact confusion spec D1 avoids by keeping a
            // single room identity.
            <span
              className="wr-via-bridge"
              title="Published by this investigator's background bridge, not by a direct action of their agent"
            >
              {' · via bridge'}
            </span>
          ) : null}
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

/** A human chat message — right-aligned, accent-tinted. Feature
 * 20260817-095429 (FR-022): when a later edge contribution answers this
 * asker by name, "answered by {name}" links to it.
 * 20260822-beacon-core-loop-hardening (Story 4, FR-008/009): `notDirected`
 * renders a small, room-visible (not sender-only — spec.md Clarifications,
 * 2026-08-20) inline cue when this message wasn't addressed to Beacon by
 * name — a client-side-only signal, no new timeline event, no change to
 * whether Beacon actually replies (that gate is untouched). */
function HumanBubble({
  who,
  time,
  answers,
  onJumpTo,
  notDirected,
  children,
}: {
  who: string;
  time?: string;
  answers?: AnswerRef[];
  onJumpTo?: (seq: number) => void;
  notDirected?: boolean;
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
        {notDirected && (
          <div className="wr-not-directed" title="Beacon only replies to a message that starts with &quot;Beacon,&quot; or contains @agent">
            not addressed to Beacon — start with &quot;Beacon,&quot; to ask directly
          </div>
        )}
        {answers && answers.length > 0 && (
          <div className="wr-answered-by">
            {answers.map((a) => (
              <button
                key={a.seq}
                type="button"
                className="wr-answered-link"
                onClick={() => onJumpTo?.(a.seq)}
                title="Jump to the answer"
              >
                ↳ answered by {attributionLabel({ displayName: a.displayName, edgeAgentLabel: a.edgeAgentLabel })}
                {a.occurredAt ? ` · ${fmtTime(a.occurredAt)}` : ''}
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

/** Feature 20260817-095429 (FR-006/FR-021): a reply the system produced from
 * a fixed template with NO model call (`chat-reaction.service.ts` stamps
 * `disclosedAsTemplated: true`). Rendered as a compact automatic line under
 * the question — never as Beacon's own words. */
function AutoReplyLine({ text, provenance, time }: { text: string; provenance: string[]; time?: string }): React.ReactElement {
  return (
    <div className="wr-autoreply" title="Generated from a fixed template — no model was involved">
      <span className="wr-autoreply-tag">auto-reply · no model</span>
      <span className="wr-autoreply-text">{text}</span>
      {(provenance.length > 0 || time) && (
        <span className="wr-autoreply-meta">
          {provenance.length > 0 ? `based on: ${provenance.join(', ')}` : ''}
          {time ? `${provenance.length > 0 ? ' · ' : ''}${time}` : ''}
        </span>
      )}
    </div>
  );
}

/** One denied/allowed query line — source/operation named (spec 079 carries the
 * triple), so a denial reads "cloudwatch/filterLogEvents · logs" and not just
 * the model's guessed resource. */
function queryLine(p: Record<string, unknown>): React.ReactNode {
  const src = String(p.source ?? '');
  const op = String(p.operation ?? '');
  const res = String(p.resource ?? '');
  const via = src || op ? `${src}${op ? `/${op}` : ''}` : '';
  if (p.denied) {
    return (
      <>
        ⛔ denied {via ? <span className="wr-mono">{via}</span> : null}{via ? ' · ' : ''}
        <span className="wr-mono">{res}</span>
      </>
    );
  }
  return (
    <>
      🔎 Investigating <b>{res}</b>{' '}
      <span className="ds-muted">via {via}</span>
    </>
  );
}

/** Feature 20260817-095429 (FR-005): a run of consecutive agent.query events
 * as ONE expandable row. Native <details>: no state, keyboard-friendly. */
export function renderQueryGroup(group: QueryGroup<IncidentEvent>): React.ReactElement {
  const allDenied = group.denied === group.total;
  return (
    <details key={`qg-${group.firstSeq}`} className={`wr-querygroup${allDenied ? ' wr-querygroup--denied' : ''}`}>
      <summary>
        {allDenied ? '⛔' : '🔎'} {group.total} {group.total === 1 ? 'query' : 'queries'}
        {group.denied > 0 ? ` · ${group.denied} denied` : ''}
        <span className="wr-querygroup-hint">show</span>
      </summary>
      <div className="wr-querygroup-body">
        {group.events.map((e, i) => {
          const p = e.payload as Record<string, unknown>;
          return (
            <div key={e.seq ?? i} data-seq={e.seq} className={`wr-queryline${p.denied ? ' wr-queryline--denied' : ''}`}>
              <SourceBadge sourceId={p.denied ? undefined : (p.source as string)} />
              {queryLine(p)}
            </div>
          );
        })}
      </div>
    </details>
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
  /** Feature 20260817-095429: sourceSeq → applied-externally record (FR-018). */
  appliedExternally?: Map<number, AppliedExternally>;
  /** Record that a proposal was applied outside the room (human only). */
  onMarkApplied?: (sourceSeq: number) => void;
  /** questionSeq → answers addressed to the asker by name (FR-022). */
  answers?: Map<number, AnswerRef[]>;
  onJumpTo?: (seq: number) => void;
  /** 20260822-beacon-core-loop-hardening (Story 4): whether the incident's
   * lifecycle status is open (not resolved/closed/archived) — sourced from
   * data the page already loads for its own status badge, no new API call.
   * Gates the "not directed at Beacon" indicator: shown only where a reply
   * was ever actually possible in the first place. */
  incidentOpen?: boolean;
}

/** "Mark applied externally" control + the resulting label, shared by the three
 * proposal bubble shapes. */
function AppliedExternallyMark({
  seq,
  ctx,
}: {
  seq: number | undefined;
  ctx: RenderContext;
}): React.ReactElement | null {
  if (seq == null) return null;
  const rec = ctx.appliedExternally?.get(seq);
  if (rec) {
    return (
      <div className="wr-applied-externally">
        ✓ applied externally by <b>{rec.by}</b>
        {rec.note ? `: ${rec.note}` : ''}
        {rec.at ? ` · ${fmtTime(rec.at)}` : ''}
      </div>
    );
  }
  if (!ctx.onMarkApplied) return null;
  return (
    <button
      type="button"
      className="wr-mark-applied"
      onClick={() => ctx.onMarkApplied?.(seq)}
      title="Record that this was applied outside the war room (for example by hand, or with another tool)"
    >
      Mark applied externally
    </button>
  );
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
      const who = friendlyName(stamped ?? (/^[0-9a-f-]{20,}$/i.test(actor) ? `member ${actor.slice(0, 8)}` : actor));
      const text = String(p.text ?? '');
      // 20260822-beacon-core-loop-hardening (Story 4, FR-008/009): a plain,
      // undirected HUMAN message in an OPEN incident gets a room-visible
      // client-side cue. Agent/edge-authored chat.message rows (a real,
      // distinct case — opening-context.ts's own actorType==='human' filter
      // exists for exactly this reason) and closed/resolved/archived
      // incidents show no indicator — mirrors shouldReact's own gates
      // exactly, without touching that gate at all.
      const notDirected = e.actorType === 'human' && ctx.incidentOpen === true && !isDirectedAddress(text);
      return (
        <HumanBubble key={key} who={who} time={time} answers={ctx.answers?.get(e.seq ?? -1)} onJumpTo={ctx.onJumpTo} notDirected={notDirected}>
          {text}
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
        <div key={key} data-seq={e.seq} className={`wr-queryline${p.denied ? ' wr-queryline--denied' : ''}`}>
          <SourceBadge sourceId={p.denied ? undefined : (p.source as string)} />
          {queryLine(p as Record<string, unknown>)}
        </div>
      );

    case 'agent.message': {
      // feature 026: the system agent's chat reply to a human question.
      const prov = (p.provenance as string[] | undefined) ?? [];
      // Feature 20260817-095429 (FR-006): a template-built reply is disclosed
      // as such, in a compact line, not dressed as the agent's own words.
      if (p.disclosedAsTemplated === true) {
        return <AutoReplyLine key={key} text={String(p.text ?? '')} provenance={prov} time={time} />;
      }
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

    case 'agent.finding': {
      // Feature 20260818 (T026, FR-015): a finding carrying a `codeRef`
      // (source-control provenance, distinct from `resource`'s telemetry
      // pointer) gets its own badge + a permalink to the exact commit/file/
      // line the agent cites — so "somewhere in the repo" is always a link
      // you can open, never a description to go re-find yourself.
      const codeRef = p.codeRef as unknown as
        | { owner: string; repo: string; ref: string; path?: string; lineStart?: number; lineEnd?: number; pullRequestNumber?: number; permalink: string }
        | undefined;
      return (
        <AgentBubble key={key} time={time}>
          <b>✦ Finding</b> <span className="wr-mono">[{String(p.resource)}]</span> {String(p.text)}
          {codeRef && (
            <div style={{ marginTop: 6 }}>
              <a
                className="wr-mono wr-coderef-badge"
                href={codeRef.permalink}
                target="_blank"
                rel="noopener noreferrer"
                title={`${codeRef.owner}/${codeRef.repo} @ ${codeRef.ref.slice(0, 12)}`}
              >
                <SourceBadge sourceId="github" /> {codeRefLabel(codeRef)}
              </a>
            </div>
          )}
        </AgentBubble>
      );
    }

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
          <AppliedExternallyMark seq={e.seq} ctx={ctx} />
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
      const externally = e.seq != null && ctx.appliedExternally?.has(e.seq);
      const mine = externally ? 'applied-externally' : current && current.version === ver ? current.stage : null;
      return (
        <AgentBubble key={key} time={time}>
          <div className="wr-proposal-label">
            Remediation proposed{' '}
            {mine === 'applied-externally' ? (
              <span className="ds-muted">· applied externally</span>
            ) : (
              <span className="needs">· needs human approval</span>
            )}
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
          {(mine === null || mine === 'applied-externally') && <AppliedExternallyMark seq={e.seq} ctx={ctx} />}
        </AgentBubble>
      );
    }

    // Feature 20260817-095429 (FR-018): the record itself, as a system line.
    case 'remediation.applied-externally': {
      const by = typeof p.displayName === 'string' && p.displayName ? friendlyName(p.displayName) : 'a member';
      const src = typeof p.sourceSeq === 'number' ? p.sourceSeq : null;
      return (
        <SystemLine key={key} tone="accent">
          ✓ {by} recorded that {src != null ? `proposal #${src}` : 'a proposal'} was applied externally
          {p.note ? `: ${String(p.note)}` : ''}
          {time ? ` · ${time}` : ''}
        </SystemLine>
      );
    }

    // Feature 20260817-095429 (FR-009): resolution / reopen as a system line,
    // so the room's own record shows who ended it and why.
    case 'status.changed': {
      const by = typeof p.displayName === 'string' && p.displayName ? p.displayName : null;
      const status = String(p.status ?? '');
      if (!status) return null;
      const verb = /^(resolved|closed|mitigated|recovered|done)$/i.test(status)
        ? `marked this incident ${status}`
        : status === 'open'
          ? 'reopened this incident'
          : `set the status to ${status}`;
      return (
        <SystemLine key={key} tone={status === 'open' ? 'warning' : 'success'}>
          {status === 'open' ? '↺' : '✓'} {by ? `${friendlyName(by)} ` : ''}{verb}
          {p.note ? `: ${String(p.note)}` : ''}
          {time ? ` · ${time}` : ''}
        </SystemLine>
      );
    }

    // Feature 20260817-095429 (FR-014): pin / unpin as system lines.
    case 'widget.pinned':
    case 'widget.unpinned': {
      const by = typeof p.displayName === 'string' && p.displayName ? friendlyName(p.displayName) : 'a member';
      const src = typeof p.sourceSeq === 'number' ? p.sourceSeq : null;
      return (
        <SystemLine key={key} tone="accent">
          ▦ {by} {e.type === 'widget.pinned' ? 'pinned' : 'unpinned'} widget{src != null ? ` #${src}` : ''}{' '}
          {e.type === 'widget.pinned' ? 'to' : 'from'} the shared canvas{time ? ` · ${time}` : ''}
        </SystemLine>
      );
    }

    // Feature 20260818 (incident-lifecycle-workflows, senior review M4): a
    // human-advanced lifecycle stage as a system line, same shape as
    // status.changed above.
    case 'stage.changed': {
      const stage = String(p.stage ?? '');
      if (!stage) return null;
      const label = stage === 'landfall' ? 'Landfall' : stage.charAt(0).toUpperCase() + stage.slice(1);
      return (
        <SystemLine key={key} tone="accent">
          → Advanced to {label}
          {/* User Story 4 (research.md R3): the postmortem draft is already
              on-demand/pull-based — this only points at the existing
              Postmortem tab, not a new generation call. */}
          {stage === 'landfall' && ' — see the Postmortem tab for a draft'}
          {time ? ` · ${time}` : ''}
        </SystemLine>
      );
    }

    // Feature 20260818 (incident-lifecycle-workflows, senior review M4/S10):
    // a workflow-configured query step's outcome — deliberately its own
    // event type, not agent.finding/edge.finding (findings.ts).
    case 'workflow.finding': {
      const raw = e.payload as { stage?: string; integrationId?: string; operation?: string; error?: string; unavailable?: boolean };
      const where = raw.integrationId ? `${raw.integrationId} · ${raw.operation ?? ''}` : String(raw.operation ?? '');
      if (raw.unavailable) {
        return (
          <SystemLine key={key} tone="warning">
            ⚠ Workflow step ({where}) skipped — not connected{time ? ` · ${time}` : ''}
          </SystemLine>
        );
      }
      if (raw.error) {
        return (
          <SystemLine key={key} tone="danger">
            Workflow step ({where}) failed: {raw.error}
            {time ? ` · ${time}` : ''}
          </SystemLine>
        );
      }
      return (
        <SystemLine key={key} tone="success">
          ⚡ Workflow step ({where}) ran{time ? ` · ${time}` : ''}
        </SystemLine>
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

    // Feature 056 (epic #191 "P0-2", FR-011b/research.md R13): the escalation
    // loop's own events. Before this, every `oncall.*` type fell all the way
    // through to `return null` below — User Story 3's "loud, never silent"
    // was true of the raw timeline but invisible to a human reading the room.
    case 'oncall.escalation.paged': {
      const level = typeof p.level === 'number' ? p.level : null;
      const responderIds = Array.isArray(p.responderIds) ? (p.responderIds as string[]) : [];
      if (level == null || responderIds.length === 0) return null;
      return (
        <SystemLine key={key} tone="warning">
          ↗ Escalated to Level {level} ({responderIds.join(', ')}) — no answer at the prior level
          {time ? ` · ${time}` : ''}
        </SystemLine>
      );
    }

    case 'oncall.escalation.exhausted': {
      const levelsTried = Array.isArray(p.levelsTried) ? (p.levelsTried as unknown as number[]) : [];
      return (
        <SystemLine key={key} tone="danger">
          ⚠ Escalation chain exhausted — every level tried ({levelsTried.join(', ') || '—'}), still no answer.
          A human needs to step in.
          {time ? ` · ${time}` : ''}
        </SystemLine>
      );
    }

    case 'oncall.escalation.refused': {
      const reason = String(p.reason ?? '');
      const label =
        reason === 'no-approval'
          ? 'no standing approval is granted for automatic escalation'
          : reason === 'approval-revoked'
            ? 'the standing approval for automatic escalation was revoked'
            : reason === 'approval-version-mismatch'
              ? 'the escalation configuration changed since it was last approved'
              : reason || 'no valid standing approval';
      return (
        <SystemLine key={key} tone="danger">
          ⚠ Escalation refused — {label}. An admin can grant approval in on-call settings.
          {time ? ` · ${time}` : ''}
        </SystemLine>
      );
    }

    default:
      break;
  }

  // feature 006 — edge-agent contributions (colored per participant, 022)
  if (e.type.startsWith('edge.')) {
    // feature 024: attribute by the resolved display name — never the raw id.
    // Feature 20260817-095429 (FR-001): through the ONE shared helper.
    const attr = attributionFromPayload(p as Record<string, unknown>);
    const name = participantName(attr);
    const guestTag = p.kind === 'guest' ? ' (guest)' : '';
    const who = attributionLabel(attr);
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
      // Feature 20260817-095429 (FR-020): a note is a note, not a finding.
      const note = isNote(p as Record<string, unknown>);
      return (
        <EdgeBubble
          key={key}
          who={who}
          label={note ? 'note' : 'finding'}
          time={time}
          color={color}
          viaBridge={publishedViaBridge(p as Record<string, unknown>)}
        >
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
        <EdgeBubble
          key={key}
          who={who}
          label={e.seq != null && ctx.appliedExternally?.has(e.seq) ? 'proposed remediation · applied externally' : 'proposed remediation · needs approval'}
          time={time}
          color={color}
        >
          <div style={{ marginBottom: 6 }}>{String(p.description)}</div>
          {!(e.seq != null && ctx.appliedExternally?.has(e.seq)) && (
            <div className="wr-approval-note">
              Propose-only — promote to a remediation proposal to approve + execute. ◆
            </div>
          )}
          <AppliedExternallyMark seq={e.seq} ctx={ctx} />
        </EdgeBubble>
      );
    }
  }

  return null;
}
