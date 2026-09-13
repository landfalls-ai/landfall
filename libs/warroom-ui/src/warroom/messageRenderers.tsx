// Event-type → chat-message renderers. The stream is a pure projection over
// the incident timeline; each event type gets its design idiom. Approval-gate
// honesty: only `remediation.proposed` events carry a real remediationId +
// version and get the executing Approve button; `agent.remediation.proposed`
// bubbles are informational (propose-only).
import React from 'react';
import { AgentMark, SourceBadge } from '../ds';
import { AGENT_NAME, fmtTime, initials, participantName } from '../lib/format';
import type { IncidentEvent } from '../api/incidents';
import { agentColor } from './agentColor';
import type { AppliedExternally } from './remediationStatus';
import { REMEDIATION_WIDGET_ID } from './suggestions';
import { attributionFromPayload, attributionLabel } from '../lib/attribution';
import { isNote } from '../lib/findings';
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
      label +=
        ref.lineEnd && ref.lineEnd !== ref.lineStart
          ? `#L${ref.lineStart}-${ref.lineEnd}`
          : `#L${ref.lineStart}`;
    }
  } else if (ref.pullRequestNumber) {
    label += ` #${ref.pullRequestNumber}`;
  }
  return label;
}

/** The server stamps `displayName` from the user's profile, falling back to
 * the email (#1305). For a room line, the local part reads as a name; the
 * domain does not. Never an id. */
/** Display name of an alert provider (20260904-090804). */
export function providerLabel(source: string): string {
  switch (source) {
    case 'datadog':
      return 'Datadog';
    case 'cloudwatch':
      return 'CloudWatch';
    case 'alertmanager':
      return 'Alertmanager';
    case 'pagerduty':
      return 'PagerDuty';
    case 'opsgenie':
      return 'Opsgenie';
    case 'coralogix':
      return 'Coralogix';
    case 'sentry':
      return 'Sentry';
    case 'github':
      return 'GitHub';
    default:
      return source || 'The alert source';
  }
}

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
      <span
        className="wr-avatar-edge"
        style={{ background: `${color}22`, borderColor: color, color }}
      >
        ◆
      </span>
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
        <div className="wr-bubble" style={{ borderLeft: `3px solid ${color}` }}>
          {children}
        </div>
      </div>
    </div>
  );
}

/** A prominent, colored "X joined the investigation" line (feature 022). */
function JoinLine({
  who,
  color,
  time,
}: {
  who: string;
  color: string;
  time?: string;
}): React.ReactElement {
  return (
    <div className="wr-joinline" style={{ borderColor: `${color}55`, background: `${color}14` }}>
      <span className="wr-joinline-dot" style={{ background: color }} />
      <span
        className="wr-joinline-badge"
        style={{ background: `${color}22`, color, borderColor: color }}
      >
        ◆
      </span>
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
          <div
            className="wr-not-directed"
            title='Beacon only replies to a message that starts with "Beacon," or contains @agent'
          >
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
                ↳ answered by{' '}
                {attributionLabel({ displayName: a.displayName, edgeAgentLabel: a.edgeAgentLabel })}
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
function AutoReplyLine({
  text,
  provenance,
  time,
}: {
  text: string;
  provenance: string[];
  time?: string;
}): React.ReactElement {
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
        ⛔ denied {via ? <span className="wr-mono">{via}</span> : null}
        {via ? ' · ' : ''}
        <span className="wr-mono">{res}</span>
      </>
    );
  }
  return (
    <>
      🔎 Investigating <b>{res}</b> <span className="ds-muted">via {via}</span>
    </>
  );
}

/** Feature 20260817-095429 (FR-005), widened 2026-09-13: a run of routine
 * activity — Beacon's queries AND companions' queries — as ONE expandable
 * row that names who was busy. Native <details>: no state, keyboard-friendly. */
export function renderQueryGroup(group: QueryGroup<IncidentEvent>): React.ReactElement {
  const allDenied = group.denied === group.total;
  const by = group.by.length > 0 ? ` · ${group.by.join(', ')}` : '';
  return (
    <details
      key={`qg-${group.firstSeq}`}
      className={`wr-querygroup${allDenied ? ' wr-querygroup--denied' : ''}`}
    >
      <summary>
        {allDenied ? '⛔' : '🔎'} {group.total} {group.total === 1 ? 'query' : 'queries'}
        {by}
        {group.denied > 0 ? ` · ${group.denied} denied` : ''}
        <span className="wr-querygroup-hint">show</span>
      </summary>
      <div className="wr-querygroup-body">
        {group.events.map((e, i) => {
          const p = e.payload as Record<string, unknown>;
          if (e.type === 'edge.query') {
            const attr = attributionFromPayload(p);
            return (
              <div key={e.seq ?? i} data-seq={e.seq} className="wr-queryline">
                <span className="wr-mono">
                  ✓ {String(p.source)}/{String(p.operation)} · {String(p.resource)}
                </span>
                <span className="ds-muted"> · {attributionLabel(attr)}</span>
              </div>
            );
          }
          return (
            <div
              key={e.seq ?? i}
              data-seq={e.seq}
              className={`wr-queryline${p.denied ? ' wr-queryline--denied' : ''}`}
            >
              <SourceBadge sourceId={p.denied ? undefined : (p.source as string)} />
              {queryLine(p)}
            </div>
          );
        })}
      </div>
    </details>
  );
}

/** 2026-09-13: one final transcript segment from the voice room, under the
 * speaker's name. The text is what STT heard: shown as data, never trusted. */
function VoiceLine({
  speaker,
  text,
  time,
}: {
  speaker: string;
  text: string;
  time?: string;
}): React.ReactElement {
  return (
    <div className="wr-msg wr-voiceline">
      <span className="wr-voiceline-mic" aria-hidden="true">
        🎙
      </span>
      <div className="wr-voiceline-body">
        <div className="wr-msg-meta">
          <b>{speaker}</b>
          <span className="wr-voiceline-tag">voice</span>
          {time ? <span className="wr-msg-time">{time}</span> : null}
        </div>
        <div className="wr-voiceline-text">{text}</div>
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
  onFlashWidget: (widgetId: string) => void;
  /** Feature 20260817-095429: sourceSeq → applied-externally record (FR-018).
   * 20260903-223324: read here only to suffix a suggestion line; the control
   * itself lives on the Remediation widget's footer (RemediationFooter). */
  appliedExternally?: Map<number, AppliedExternally>;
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

/**
 * 20260903-223324 (US1): a remediation is a SUGGESTION. One system line per
 * suggestion, pointing at the Remediation widget; no approve, no run, no
 * dry-run — Landfall never executes (constitution v2.0.0, Principle V).
 */
function SuggestionLine({
  mark,
  who,
  label,
  description,
  seq,
  time,
  ctx,
}: {
  mark: string;
  who: string;
  label?: string;
  description: string;
  seq: number | undefined;
  time: string;
  ctx: RenderContext;
}): React.ReactElement {
  const applied = seq != null ? ctx.appliedExternally?.get(seq) : undefined;
  return (
    <div className="wr-sysline wr-sysline--accent wr-suggestion-line">
      {mark} <b>{who}</b> suggests{label ? ` (${label})` : ''}: {description}
      {' · '}
      <button
        type="button"
        className="wr-suggestion-link"
        onClick={() => ctx.onFlashWidget(REMEDIATION_WIDGET_ID)}
        title="Show the Remediation widget on the canvas"
      >
        Remediation widget
      </button>
      {applied ? <span className="ds-muted"> · applied externally by {applied.by}</span> : null}
      {time ? <span className="ds-muted"> · {time}</span> : null}
    </div>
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
    // 2026-09-13: the voice room in the feed. Start and stop are system
    // moments; each final segment is a line under its speaker.
    case 'voice.recording_started':
      return (
        <SystemLine key={key} tone="accent">
          🎙 Voice recording started, with consent{time ? ` · ${time}` : ''}
        </SystemLine>
      );
    case 'voice.recording_stopped': {
      const chunks = typeof p.chunkCount === 'number' ? p.chunkCount : null;
      return (
        <SystemLine key={key}>
          🎙 Voice recording stopped
          {chunks != null ? ` · ${chunks} audio chunk${chunks === 1 ? '' : 's'} kept` : ''}
          {time ? ` · ${time}` : ''}
        </SystemLine>
      );
    }
    case 'voice.segment': {
      const text = typeof p.text === 'string' ? p.text.trim() : '';
      if (!text) return null;
      const speaker =
        typeof p.speaker === 'string' && p.speaker ? friendlyName(p.speaker) : 'Someone';
      return <VoiceLine key={key} speaker={speaker} text={text} time={time} />;
    }
    case 'chat.message': {
      // #1305: the append path stamps the sender's displayName onto the
      // payload — prefer it, and fall back to a compact id handle only for
      // events that genuinely carry no name (pre-fix history).
      const stamped =
        typeof p.displayName === 'string' && p.displayName.trim() ? p.displayName.trim() : null;
      const actor = String(e.actorId ?? 'you');
      const who = friendlyName(
        stamped ?? (/^[0-9a-f-]{20,}$/i.test(actor) ? `member ${actor.slice(0, 8)}` : actor),
      );
      const text = String(p.text ?? '');
      // 2026-09-13 (operator directive): Beacon answers every message in an
      // open room, so the 20260822 "not addressed to Beacon" cue would now be
      // false. `isDirectedAddress` stays exported and sync-tested for the
      // `CHAT_REACTION_ALWAYS_REPLY=false` deployment that keeps the old gate.
      void isDirectedAddress;
      void ctx.incidentOpen;
      return (
        <HumanBubble
          key={key}
          who={who}
          time={time}
          answers={ctx.answers?.get(e.seq ?? -1)}
          onJumpTo={ctx.onJumpTo}
        >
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
        <div
          key={key}
          data-seq={e.seq}
          className={`wr-queryline${p.denied ? ' wr-queryline--denied' : ''}`}
        >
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
        return (
          <AutoReplyLine key={key} text={String(p.text ?? '')} provenance={prov} time={time} />
        );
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
        | {
            owner: string;
            repo: string;
            ref: string;
            path?: string;
            lineStart?: number;
            lineEnd?: number;
            pullRequestNumber?: number;
            permalink: string;
          }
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
    case 'claim.staged': {
      // 2026-09-13: an admitted claim is rendered under ITS AUTHOR. A human's
      // (or their agent's) claim used to render under Beacon's mark with the
      // author demoted to a trailing suffix, so the same finding appeared twice
      // with two authors. Only the central agent's own claims are Beacon's.
      const human = typeof p.humanActorId === 'string' ? p.humanActorId : '';
      const stampedName = typeof p.displayName === 'string' ? p.displayName : '';
      const isCentralAgent =
        !human || stampedName === 'Diagnosis Agent' || stampedName === 'diagnosis-agent';
      if (isCentralAgent) {
        return (
          <AgentBubble key={key} time={time}>
            <b>✦ Claim</b> <span className="wr-mono">[{String(p.claimClass ?? 'claim')}]</span>{' '}
            {String(p.statement ?? '')}
          </AgentBubble>
        );
      }
      const attr = attributionFromPayload(p as Record<string, unknown>);
      return (
        <EdgeBubble
          key={key}
          who={attributionLabel(attr)}
          label={`claim · ${String(p.claimClass ?? 'claim')}`}
          time={time}
          color={agentColor(human)}
        >
          {String(p.statement ?? '')}
        </EdgeBubble>
      );
    }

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

    // 20260903-223324 (US2): `agent.widget.requested` / `agent.widget.executed`
    // are no longer chat rows — see WidgetBuildIndicator.
    // 20260903-223324 (US1): `agent.remediation.proposed` is not a chat row. Its
    // text already reaches the room on the status widget ("Suggested fix") and
    // in the record; the promoted `remediation.proposed` below is the one line.
    case 'agent.remediation.proposed':
      return null;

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
      const noAction =
        p.insufficientEvidence === true ||
        p.kind === 'none' ||
        String(p.dryRunPreview ?? '') === '(no action)';
      const who =
        p.origin === 'workflow' ? 'A workflow step' : p.humanActorId ? 'A member' : AGENT_NAME;
      if (noAction) {
        return (
          <SystemLine key={key}>
            ✦ {who} has no evidence-backed fix to suggest yet{time ? ` · ${time}` : ''}
          </SystemLine>
        );
      }
      const label =
        p.track === 'fast-stabilization'
          ? 'fast fix'
          : p.track === 'production-mitigation'
            ? 'durable fix'
            : undefined;
      return (
        <SuggestionLine
          key={key}
          mark="✦"
          who={who}
          label={label}
          description={String(p.description ?? '')}
          seq={e.seq}
          time={time}
          ctx={ctx}
        />
      );
    }

    // Feature 20260817-095429 (FR-018): the record itself, as a system line.
    case 'remediation.applied-externally': {
      const by =
        typeof p.displayName === 'string' && p.displayName
          ? friendlyName(p.displayName)
          : 'a member';
      const src = typeof p.sourceSeq === 'number' ? p.sourceSeq : null;
      return (
        <SystemLine key={key} tone="accent">
          ✓ {by} recorded that {src != null ? `suggestion #${src}` : 'a suggestion'} was applied
          externally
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
          {status === 'open' ? '↺' : '✓'} {by ? `${friendlyName(by)} ` : ''}
          {verb}
          {p.note ? `: ${String(p.note)}` : ''}
          {time ? ` · ${time}` : ''}
        </SystemLine>
      );
    }

    // Feature 20260817-095429 (FR-014): pin / unpin as system lines.
    case 'widget.pinned':
    case 'widget.unpinned': {
      const by =
        typeof p.displayName === 'string' && p.displayName
          ? friendlyName(p.displayName)
          : 'a member';
      const src = typeof p.sourceSeq === 'number' ? p.sourceSeq : null;
      return (
        <SystemLine key={key} tone="accent">
          ▦ {by} {e.type === 'widget.pinned' ? 'pinned' : 'unpinned'} widget
          {src != null ? ` #${src}` : ''} {e.type === 'widget.pinned' ? 'to' : 'from'} the shared
          canvas{time ? ` · ${time}` : ''}
        </SystemLine>
      );
    }

    // Feature 20260818 (incident-lifecycle-workflows, senior review M4): a
    // human-advanced lifecycle stage as a system line, same shape as
    // status.changed above.
    case 'stage.changed': {
      const stage = String(p.stage ?? '');
      if (!stage) return null;
      const label =
        stage === 'landfall' ? 'Landfall' : stage.charAt(0).toUpperCase() + stage.slice(1);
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
      const raw = e.payload as {
        stage?: string;
        integrationId?: string;
        operation?: string;
        error?: string;
        unavailable?: boolean;
      };
      const where = raw.integrationId
        ? `${raw.integrationId} · ${raw.operation ?? ''}`
        : String(raw.operation ?? '');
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

    // 20260903-223324 (US1): `remediation.approved` / `.executing` / `.executed` /
    // `.failed` are historical (never produced since suggest-only remediation
    // shipped) and are not chat rows; the post-incident record keeps them.

    // Feature 056 (epic #191 "P0-2", FR-011b/research.md R13): the escalation
    // loop's own events. Before this, every `oncall.*` type fell all the way
    // through to `return null` below — User Story 3's "loud, never silent"
    // was true of the raw timeline but invisible to a human reading the room.
    // 20260904-090804 (alert dedup and recovery): a provider's repeat or
    // recovery for an alert whose room is already open. One system line each;
    // a recovery never changes the room's status (resolution stays human).
    case 'trigger.repeated': {
      const provider = providerLabel(String(p.source ?? ''));
      const msg = String(p.message ?? '');
      return (
        <SystemLine key={key}>
          ⟳ {provider} {p.kind === 'no-data' ? 'reports no data' : 'notified again'}
          {msg ? ` · ${msg}` : ''}
          {time ? ` · ${time}` : ''}
        </SystemLine>
      );
    }
    case 'trigger.recovered': {
      const provider = providerLabel(String(p.source ?? ''));
      const msg = String(p.message ?? '');
      return (
        <SystemLine key={key} tone="success">
          ✓ {provider} reports the alert recovered{msg ? ` · ${msg}` : ''}
          {time ? ` · ${time}` : ''} · room still open until a human resolves it
        </SystemLine>
      );
    }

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
      const levelsTried = Array.isArray(p.levelsTried)
        ? (p.levelsTried as unknown as number[])
        : [];
      return (
        <SystemLine key={key} tone="danger">
          ⚠ Escalation chain exhausted — every level tried ({levelsTried.join(', ') || '—'}), still
          no answer. A human needs to step in.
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
    // 20260903-223324 (US2): `edge.widget` is folded into the widget-build indicator.
    if (e.type === 'edge.action.proposed') {
      // 20260903-223324 (US1): an edge companion's suggestion is one line, like
      // the agent's; the Remediation widget footer lists it with the control.
      return (
        <SuggestionLine
          key={key}
          mark="◆"
          who={`${who}'s agent`}
          description={String(p.description ?? '')}
          seq={e.seq}
          time={time}
          ctx={ctx}
        />
      );
    }
  }

  return null;
}
