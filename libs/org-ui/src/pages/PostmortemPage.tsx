// PostmortemPage: the read-only postmortem draft (feature 008) as a document in
// the room's Postmortem tab.
//
// specs/20261018-ui-overhaul T077 (FR-009, FR-010, FR-011, FR-019): the room's own
// header already shows the incident's title, severity and status, so this page
// no longer prints them again, nor a strip note, nor a centred footer. The record
// is grouped by what a reader needs first: Summary (always open: the summary,
// root cause, established findings, learning review, follow-ups, suggested fixes
// and business impact), Record (collapsed: timeline, people, lines of
// investigation, what was ruled out, widgets, files, on-call, voice) and
// Governance trail (collapsed: decisions, wrong context, claims that were not
// admitted, shared context, pinned rows). Section subtitles are one InfoTip per
// group. Every section still renders only what the projection actually contains.
import React from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { exportPostmortem, getPostmortem, savePostmortem, type Postmortem } from '../api';
import { AgentMark, Badge, Button, Card, InfoTip, READ_ONLY_HINT, SectionLabel, Tooltip, Well } from '@landfall/warroom-ui';
import { FindingText, isRichFinding } from '@landfall/warroom-ui';
import { DocShell } from '../features/shared/DocShell';
import { participantName } from '@landfall/warroom-ui';
import { groupParticipantsByHuman } from '../lib/groupParticipants';
import { friendlyTime } from '../lib/friendlyTime';
import { mainContextStateLabel } from '../lib/plainLabels';
import { useMyRole } from '../hooks/useMyRole';
import { useViewOnce } from '../hooks/useViewOnce';
import { LearningReviewSection } from '../features/grandbo/LearningReviewSection';
import { FollowUpsSection } from '../features/follow-ups/FollowUpsSection';

// ── 2026-09-28 readable record ────────────────────────────────────────────
//
// The timeline printed `#seq`, a raw entry kind and, for every responder's
// entry, their raw user id; established findings printed `#<seq>`, a raw
// claim class and a raw ISO time; "Widgets built" listed only Beacon's. The
// fold (`@landfall/scribe`) now stamps each timeline entry with a reader-facing
// name and a plain description, and attributes every widget; this page prints
// those and nothing machine-shaped. It holds scribe as a type-only dependency,
// so the three strings below mirror scribe's `UNNAMED_ACTOR`,
// `GENERIC_TIMELINE_DESCRIPTION` and `claimClassLabel` word for word, and both
// specs pin them.

/** Where an actor's name is unknown: never an id. */
export const UNNAMED_ACTOR = 'a teammate';

/** An entry a server older than this page sent without a description. */
export const GENERIC_TIMELINE_DESCRIPTION = 'recorded an update';

const CLAIM_CLASS_LABELS: Readonly<Record<string, string>> = {
  observation: 'Observation',
  correlation: 'Correlation',
  causal: 'Causal claim',
  directive: 'Directive',
};

/** A claim's class as a reader says it ("observation" reads "Observation"). */
export function claimClassLabel(claimClass: string | undefined): string {
  const key = (claimClass ?? '').trim().toLowerCase();
  if (!key) return 'Finding';
  return CLAIM_CLASS_LABELS[key] ?? key.charAt(0).toUpperCase() + key.slice(1);
}

type TimelineRow = Postmortem['timeline'][number];
type WidgetRow = Postmortem['widgets'][number];

/** Who acted, as one phrase: "Dana Ops (Claude Code)", "Beacon", or
 * "a teammate". Reads only the reader-facing fields, never `actor`, which may
 * be a raw id. */
export function whoLine(who: { name?: string; agentLabel?: string }): string {
  const name = who.name?.trim() || UNNAMED_ACTOR;
  const label = who.agentLabel?.trim();
  return label && label !== name ? `${name} (${label})` : name;
}

/** What happened, in plain words, with the entry's own text after it. Never
 * the raw kind: an entry without a description reads generically. */
export function timelineWhat(t: Pick<TimelineRow, 'description' | 'text'>): string {
  const what = t.description?.trim() || GENERIC_TIMELINE_DESCRIPTION;
  const text = t.text?.trim();
  return text ? `${what}: ${text}` : what;
}

/** A widget's state, when it is not simply built. */
function widgetStatusNote(status: string): string {
  return status === 'no-data' ? 'no data' : status === 'failed' ? 'failed to build' : status === 'requested' ? 'not finished' : '';
}

/**
 * The root-cause wording when no hypothesis entered the shared context but
 * findings did (2026-09-28 room-trust fixes). Mirrors `@landfall/scribe`'s
 * `noRootCauseWithFindingsText` word for word; this package holds scribe as a
 * type-only dependency, so it cannot import the function, and both specs pin
 * the same sentence instead.
 */
export function noRootCauseWithFindingsText(findingCount: number): string {
  return `No root cause established yet: no hypothesis entered the shared context. ${findingCount} finding${findingCount === 1 ? '' : 's'} did; see Established findings.`;
}

/**
 * The part of the record that follows the root cause: when no hypothesis was
 * admitted but findings were, a Root cause section pointing at them, then the
 * Established findings themselves. Before this, a room that admitted real
 * findings but no hypothesis read as an empty record, with the findings only
 * visible far down in Main context.
 */
export function EstablishedFindingsSections({
  post,
}: {
  post: Pick<Postmortem, 'rootCause' | 'rootCauseEstablished' | 'establishedFindings'>;
}): React.ReactElement | null {
  const findings = post.establishedFindings ?? [];
  if (findings.length === 0) return null;
  return (
    <>
      {!post.rootCause && post.rootCauseEstablished === false && (
        <div>
          <div className="doc-section-title">Root cause</div>
          <p className="doc-prose">{noRootCauseWithFindingsText(findings.length)}</p>
        </div>
      )}
      <div>
        <div className="doc-section-title">Established findings</div>
        <div className="doc-rows">
          {/* 2026-09-28 readable record: the seq stays out of the text (it is
              on the row's tooltip, for whoever needs to find it on the
              timeline), the class reads as a word and the time as a time. */}
          {findings.map((f) => {
            const when = friendlyTime(f.at);
            // Spec 20260929-230000 (FR-017): a list-shaped or timed finding reads
            // as the same brief and timeline as in the room; a short one stays a
            // quoted sentence.
            const words = f.statementText || f.statement;
            const rich = isRichFinding(words);
            return (
              <div key={f.seq} className="doc-row" style={{ flexWrap: 'wrap', gap: 6 }} title={`Timeline entry #${f.seq}`}>
                <span style={{ flex: 1, minWidth: 200 }}>
                  {rich ? <FindingText text={words} dateHint={f.at} /> : <>“{f.statement}”</>}
                  <span style={{ flexBasis: '100%', color: 'var(--t2)' }}>
                    {' '}
                    by {f.by} · {claimClassLabel(f.claimClass)}
                    {f.admittedBy.length > 0 ? ` · admitted by ${f.admittedBy.join(', ')}` : ''}
                    {when ? ` · ${when}` : ''}
                  </span>
                </span>
                <Badge small tone="success">
                  established
                </Badge>
              </div>
            );
          })}
        </div>
      </div>
    </>
  );
}

type LedgerEntry = Postmortem['remediations'][number];

/** A ledger row whose suggestion carried no words. Mirrors scribe's
 * `UNDESCRIBED_SUGGESTION`: never the row's `rem-<uuid>` key. */
export const UNDESCRIBED_SUGGESTION = 'A suggestion with no description';

/** The ledger row's status, in suggest-only words. `executed`/`failed` only
 * exist on a record written before Landfall stopped running fixes. */
function ledgerStatus(r: LedgerEntry): string {
  if (r.status === 'proposed') return 'suggested';
  if (r.status === 'applied-externally') return 'applied outside Landfall';
  return r.status;
}

/**
 * The Remediation ledger (2026-09-28): every suggestion the room held, Beacon's
 * and any responder's agent's, with who suggested it and when, and, once a
 * person recorded it as applied outside Landfall, who recorded it, when, and
 * what was done ("recorded by": the record may be of someone else's work).
 * Landfall never runs a fix, so there is no "executed by" on a new record.
 * An earlier version of a Beacon lane that was recorded as applied is its own
 * row beside the lane's current one, so rows are keyed by suggestion seq too.
 * Names and times read as the rest of the record does (readable record): the
 * fold resolves `suggestedBy`/`appliedBy` to names, and a recorder nobody
 * named reads as {@link UNNAMED_ACTOR}. Who suggested a fix is printed with
 * {@link whoLine}, the timeline's own convention, so a responder's agent's
 * suggestion reads "Ravi IC (Claude Code)" in both sections (it read "Ravi
 * IC's agent" here beside "Ravi IC (Claude Code) suggested a fix" there).
 */
export function RemediationLedgerSection({ remediations }: { remediations: readonly LedgerEntry[] }): React.ReactElement | null {
  if (remediations.length === 0) return null;
  return (
    <div>
      <div className="doc-section-title">
        Remediation ledger{' '}
        <span className="ds-muted" style={{ fontSize: 12, fontWeight: 400 }}>
          · suggested here, applied outside Landfall
        </span>
      </div>
      <div className="doc-rows">
        {remediations.map((r) => {
          const suggestedAt = friendlyTime(r.suggestedAt);
          const appliedAt = friendlyTime(r.appliedAt);
          return (
            <div key={`${r.remediationId}:${r.sourceSeq ?? ''}`} className="doc-row" data-ledger-status={r.status}>
              <span style={{ flex: 1, minWidth: 200 }}>{r.description || UNDESCRIBED_SUGGESTION}</span>
              <Badge
                small
                tone={r.status === 'failed' ? 'danger' : r.status === 'executed' || r.status === 'applied-externally' ? 'success' : 'neutral'}
              >
                {ledgerStatus(r)}
                {r.simulated ? ' · simulated' : ''}
              </Badge>
              {r.suggestedBy && (
                <span className="ds-muted" style={{ flexBasis: '100%' }}>
                  Suggested by {whoLine({ name: r.suggestedBy, agentLabel: r.suggestedByAgentLabel })}
                  {suggestedAt ? ` · ${suggestedAt}` : ''}
                </span>
              )}
              {r.status === 'applied-externally' && (
                <span style={{ flexBasis: '100%', color: 'var(--t2)' }}>
                  Recorded by {r.appliedBy || UNNAMED_ACTOR}
                  {appliedAt ? ` · ${appliedAt}` : ''}
                  {r.appliedAction ? `: ${r.appliedAction}` : ''}
                  {r.appliedNote ? ` (${r.appliedNote})` : ''}
                </span>
              )}
              {r.approvedBy && <span className="ds-muted">approved by {r.approvedBy}</span>}
              {r.executor && <span className="ds-muted">executed by {r.executor}</span>}
            </div>
          );
        })}
      </div>
    </div>
  );
}

/**
 * Every widget built in the room, Beacon's and each responder's agent's, with
 * who built it (2026-09-28 readable record). The list used to hold Beacon's
 * alone, so a room whose responders' agents shared widgets read as if none
 * had been built.
 */
export function WidgetsBuiltSection({ widgets }: { widgets: readonly WidgetRow[] }): React.ReactElement | null {
  if (widgets.length === 0) return null;
  const byBeacon = widgets.filter((w) => w.builtBy === 'Beacon').length;
  const byResponders = widgets.length - byBeacon;
  const split = [
    ...(byBeacon ? [`${byBeacon} by Beacon`] : []),
    ...(byResponders ? [`${byResponders} by responders`] : []),
  ].join(', ');
  return (
    <div>
      <div className="doc-section-title">
        Widgets built{' '}
        <span className="ds-muted" style={{ fontSize: 12, fontWeight: 400 }}>
          · {split}
        </span>
      </div>
      <div className="doc-rows">
        {widgets.map((w) => {
          const note = widgetStatusNote(w.status);
          return (
            <div key={w.widgetId} className="doc-row" style={{ flexWrap: 'wrap', gap: 6 }}>
              <span style={{ flex: 1, minWidth: 200 }}>{w.title}</span>
              <span className="ds-muted">built by {whoLine({ name: w.builtBy, agentLabel: w.agentLabel })}</span>
              {note && (
                <Badge small tone={w.status === 'failed' ? 'danger' : 'neutral'}>
                  {note}
                </Badge>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}

const PEAK_TEXT: Record<'degraded' | 'partial' | 'full', string> = { degraded: 'Degraded', partial: 'Partial outage', full: 'Full outage' };

/**
 * What the business went through (specs/20261017-business-impact-v2 slice 3): each affected process with how bad it
 * got, for how long and against its recovery target; what was at risk but never hurt; what was hurt without a link.
 * Present only when business impact is on and the incident reached a process.
 */
export function BusinessImpactRecordView({ section }: { section: NonNullable<Postmortem['businessImpact']> }): React.ReactElement {
  return (
    <div>
      <div className="doc-section-title">Business impact</div>
      {section.affected.length > 0 && (
        <div className="doc-rows">
          {section.affected.map((e) => (
            <div key={e.title} className="doc-row" style={{ flexWrap: 'wrap', gap: 6 }}>
              <b style={{ minWidth: 160 }}>{e.title}</b>
              <Badge small tone={e.established ? 'danger' : 'warning'}>
                {(e.peakLevel ? PEAK_TEXT[e.peakLevel] : 'Affected') + (e.established ? '' : ' (working theory)')}
              </Badge>
              {typeof e.durationMinutes === 'number' && <span className="ds-muted">affected for {e.durationMinutes} min</span>}
              {e.startedAt && typeof e.durationMinutes !== 'number' && <span className="ds-muted">still affected when this record was built</span>}
              {typeof e.rtoMinutes === 'number' && e.recovery && e.recovery !== 'open' && (
                <Badge small tone={e.recovery === 'met' ? 'success' : 'danger'}>
                  {e.recovery === 'met' ? `within ${e.rtoMinutes} min target` : `past ${e.rtoMinutes} min target`}
                </Badge>
              )}
              {typeof e.detectedAfterMinutes === 'number' && e.detectedAfterMinutes > 0 && <span className="ds-muted">noticed {e.detectedAfterMinutes} min after it began</span>}
              {!e.mapped && <span className="ds-muted">not linked to the systems this incident touched</span>}
              {e.evidence.length > 0 && (
                <span className="ds-muted" style={{ flexBasis: '100%' }}>
                  {e.evidence.join('; ')}
                </span>
              )}
            </div>
          ))}
        </div>
      )}
      {section.predictedNotHurt.length > 0 && <div className="doc-prose ds-muted">At risk but never reported affected: {section.predictedNotHurt.join(', ')}.</div>}
      {section.unmapped.length > 0 && (
        <div className="doc-prose ds-muted">
          Reported affected without a link to what the incident touched, so the map may be missing a dependency: {section.unmapped.join(', ')}.
        </div>
      )}
    </div>
  );
}

/**
 * The timeline as a reader reads it (2026-09-28 readable record): when, who,
 * and what happened in plain words. It printed `#seq`, the raw entry kind and,
 * for every responder, their raw user id. The seq stays on the row's tooltip.
 */
export function TimelineSection({ entries }: { entries: readonly TimelineRow[] }): React.ReactElement | null {
  if (entries.length === 0) return null;
  return (
    <div>
      <div className="doc-section-title">Timeline</div>
      <Well style={{ marginTop: 8, maxHeight: 320, overflowY: 'auto' }}>
        {entries.map((t, i) => {
          const when = friendlyTime(t.at);
          const name = t.actorName?.trim() || UNNAMED_ACTOR;
          const label = t.agentLabel?.trim();
          return (
            <div
              key={`${t.seq ?? 'x'}-${i}`}
              className="wr-voice-line"
              {...(t.seq != null ? { title: `Timeline entry #${t.seq}` } : {})}
            >
              {when && <span className="ds-mono ds-muted">{when}</span>} <b>{name}</b>
              {label && label !== name ? <span className="ds-muted"> ({label})</span> : null} {timelineWhat(t)}
            </div>
          );
        })}
      </Well>
    </div>
  );
}


// ── Counters and group summaries (specs/20261018-ui-overhaul T077) ─────────

function plural(n: number, one: string, many = `${one}s`): string {
  return `${n} ${n === 1 ? one : many}`;
}

function peopleIn(post: Pick<Postmortem, 'participants'>): number {
  // 2026-09-13: people, not sessions. The record keeps one section per agent
  // session, so three sessions of one person counted as three participants.
  return new Set(post.participants.map((pt) => pt.humanActorId)).size;
}

/** The one counters line under the tab strip: "3 participants · 2 suggested fixes · 1 widget built". */
export function postmortemCounters(post: Pick<Postmortem, 'participants' | 'remediations' | 'widgets'>): string {
  return [
    plural(peopleIn(post), 'participant'),
    plural(post.remediations.length, 'suggested fix', 'suggested fixes'),
    plural(post.widgets.length, 'widget built', 'widgets built'),
  ].join(' · ');
}

/** What the collapsed Record group holds, as a count line ("12 timeline entries · 3 people"). Empty parts are left out. */
export function recordCounts(post: Postmortem): string {
  const parts: string[] = [];
  if (post.timeline.length > 0) parts.push(plural(post.timeline.length, 'timeline entry', 'timeline entries'));
  if (post.participants.length > 0) parts.push(plural(peopleIn(post), 'person', 'people'));
  const lines = post.ownership?.entries.length ?? 0;
  if (lines > 0) parts.push(plural(lines, 'line of investigation', 'lines of investigation'));
  const ruledOut = post.ruledOut?.entries.length ?? 0;
  if (ruledOut > 0) parts.push(`${ruledOut} ruled out`);
  return parts.join(' · ');
}

/** What the collapsed Governance trail group holds, as a count line. Empty parts are left out. */
export function governanceCounts(post: Postmortem): string {
  const parts: string[] = [];
  const decisions = post.decisions?.entries.length ?? 0;
  if (decisions > 0) parts.push(plural(decisions, 'decision'));
  const flagged = post.wrongContext?.entries.length ?? 0;
  if (flagged > 0) parts.push(`${flagged} flagged`);
  const notAdmitted = post.consideredNotAdmitted?.entries.length ?? 0;
  if (notAdmitted > 0) parts.push(`${notAdmitted} not admitted`);
  const shared = post.mainContext?.entries.length ?? 0;
  if (shared > 0) parts.push(plural(shared, 'shared context item'));
  const pinned = post.pinned?.entries.length ?? 0;
  if (pinned > 0) parts.push(`${pinned} pinned`);
  return parts.join(' · ');
}

/** Whether the Record group has anything to hold. */
export function hasRecord(post: Postmortem): boolean {
  return (
    post.timeline.length > 0 ||
    post.participants.length > 0 ||
    Boolean(post.ownership) ||
    Boolean(post.ruledOut) ||
    post.widgets.length > 0 ||
    post.artifacts.length > 0 ||
    Boolean(post.onCall) ||
    Boolean(post.voice && post.voice.segmentCount > 0)
  );
}

/** Whether the Governance trail group has anything to hold. */
export function hasGovernance(post: Postmortem): boolean {
  return (
    Boolean(post.decisions) ||
    Boolean(post.wrongContext) ||
    Boolean(post.consideredNotAdmitted) ||
    Boolean(post.mainContext) ||
    Boolean(post.pinned && post.pinned.entries.length > 0)
  );
}

export const SUMMARY_INFO = 'Established findings are claims the room admitted to the shared context. A root cause appears once one was admitted.';
export const RECORD_INFO = 'The timeline, who was chasing which line of investigation, and the lines the room ruled out.';
export const GOVERNANCE_INFO = 'Every proposal and vote, context the room flagged, claims that never earned shared context, and rows it pinned.';
export const REDACTION_INFO = "Removed under the same ruleset applied to live capture on every investigator's machine.";

/** A collapsed group of the record: a one-line summary with counts, the group's InfoTip beside it. */
function Group({
  id,
  title,
  counts,
  info,
  children,
}: {
  id: string;
  title: string;
  counts: string;
  info: string;
  children: React.ReactNode;
}): React.ReactElement {
  // The InfoTip sits beside the <details>, not inside its <summary>: a click in
  // the open bubble would otherwise fold the group.
  return (
    <div className="pm-group" data-testid={`pm-group-${id}`}>
      <details className="pm-group-details">
        <summary className="pm-group-summary">
          <span className="pm-group-title">{title}</span>
          {counts && <span className="pm-group-counts">{counts}</span>}
        </summary>
        <div className="pm-group-body">{children}</div>
      </details>
      <span className="pm-group-info">
        <InfoTip label={`About ${title}`}>{info}</InfoTip>
      </span>
    </div>
  );
}

function ParticipantsSection({ post }: { post: Postmortem }): React.ReactElement | null {
  if (!(post.participants.length > 0)) return null;
  return (
    <div>
      <div className="doc-section-title">Participants</div>
      <div className="doc-rows">
        {/* 2026-09-13: one row per PERSON, their agent sessions listed
            beside the name, contributions summed — the record's per-session
            sections were rendering (and keying) one row per session. */}
        {groupParticipantsByHuman(post.participants).map((pt) => (
          <div key={pt.humanActorId} className="doc-row">
            <b>{participantName(pt)}{pt.kind === 'guest' ? ' (guest)' : ''}</b>
            {pt.agentLabels.length > 0 && <span className="ds-mono ds-muted">· {pt.agentLabels.join(', ')}</span>}
            <span className="ds-muted">{pt.contributions} contribution(s)</span>
            <span style={{ flexBasis: '100%', color: 'var(--t2)' }}>{pt.items.join('; ')}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

function VoiceSection({ post }: { post: Postmortem }): React.ReactElement | null {
  if (!(post.voice && post.voice.segmentCount > 0)) return null;
  return (
    <div>
      <div className="doc-section-title">
        Voice summary{' '}
        <span className="ds-muted" style={{ fontSize: 12, fontWeight: 400 }}>
          · {post.voice.segmentCount} segments · {Math.round(post.voice.totalTalkMs / 1000)}s ·{' '}
          {post.voice.languages.join('/')}
        </span>
      </div>
      {post.voice.speakers.map((sp) => (
        <div key={sp.speaker} className="doc-prose">
          <b>{sp.speaker}</b> — {sp.utterances} utterance(s), {Math.round(sp.talkMs / 1000)}s
        </div>
      ))}
      <Well style={{ marginTop: 8, maxHeight: 180, overflowY: 'auto' }}>
        {post.voice.digest.map((d, i) => (
          <div key={i} className="wr-voice-line">
            {d}
          </div>
        ))}
      </Well>
    </div>
  );
}

function DecisionsSection({ post }: { post: Postmortem }): React.ReactElement | null {
  if (!(post.decisions)) return null;
  return (
    <div>
      <div className="doc-section-title">
        Decisions
      </div>
      {post.decisions.entries.length === 0 ? (
        <p className="doc-prose">{post.decisions.note ?? 'No proposals were opened.'}</p>
      ) : (
        post.decisions.entries.map((d) => (
          <Card key={d.proposalId} style={{ marginTop: 8 }}>
            <div className="doc-row" style={{ flexWrap: 'wrap', gap: 6 }}>
              <b style={{ flex: 1, minWidth: 200 }}>{d.statement}</b>
              <Badge
                small
                tone={d.verdict === 'accepted' ? 'success' : d.verdict === 'rejected' ? 'danger' : 'neutral'}
              >
                {d.verdict}
              </Badge>
              <span className="ds-mono ds-muted">{d.subject}</span>
            </div>
            <div className="ds-muted" style={{ fontSize: 12 }}>
              opened by {d.openedBy} ({d.openedByKind})
              {d.snapshot
                ? ` · decided against ${d.snapshot.joinedHumanCount} joined human(s); ${d.snapshot.required} needed; ${d.snapshot.humanFor} for / ${d.snapshot.humanAgainst} against`
                : ''}
            </div>
            {d.snapshotConsistent === false && (
              <p className="doc-prose" style={{ color: 'var(--rd)' }}>
                The recorded verdict does not match a replay of its own snapshot (replay says
                {' '}{d.verdictReproduced}). This is a finding.
              </p>
            )}
            {d.excludedNonHumanVotes > 0 && (
              <p className="doc-prose" style={{ color: 'var(--rd)' }}>
                {d.excludedNonHumanVotes} vote(s) cast under an agent actor were excluded from the tally.
              </p>
            )}

            <SectionLabel>Human votes — the people who decided</SectionLabel>
            {d.humanVotes.length === 0 ? (
              <p className="doc-prose">No human votes were cast.</p>
            ) : (
              <div className="doc-rows">
                {d.humanVotes.map((v) => (
                  <div key={`${d.proposalId}-v-${v.seq}`} className="doc-row" style={{ flexWrap: 'wrap', gap: 6 }}>
                    <b>{v.voter}</b>
                    <span className="ds-muted">{v.voterKind}</span>
                    <Badge small tone={v.position === 'support' ? 'success' : 'danger'}>
                      {v.position}
                    </Badge>
                    {v.castVia && <span className="ds-mono ds-muted">via {v.castVia}</span>}
                    {v.reason && (
                      <span style={{ flexBasis: '100%', color: 'var(--t2)' }}>{v.reason}</span>
                    )}
                  </div>
                ))}
              </div>
            )}

            <SectionLabel>Agent signals — evidence only, never counted</SectionLabel>
            {d.agentSignals.length === 0 ? (
              <p className="doc-prose">No agent signals were filed.</p>
            ) : (
              <div className="doc-rows">
                {d.agentSignals.map((sig) => (
                  <div key={`${d.proposalId}-s-${sig.seq}`} className="doc-row" style={{ flexWrap: 'wrap', gap: 6 }}>
                    <AgentMark />
                    <b>{sig.agent}</b>
                    {/* neutral whichever way it points — see the comment above */}
                    <Badge small tone="neutral">
                      {sig.position} · {Math.round(sig.confidence * 100)}%
                    </Badge>
                    {sig.examinedArtifacts.length > 0 && (
                      <span className="ds-mono ds-muted">examined {sig.examinedArtifacts.join(', ')}</span>
                    )}
                    {sig.reason && (
                      <span style={{ flexBasis: '100%', color: 'var(--t2)' }}>{sig.reason}</span>
                    )}
                  </div>
                ))}
              </div>
            )}
          </Card>
        ))
      )}
    </div>
  );
}

function RuledOutSection({ post }: { post: Postmortem }): React.ReactElement | null {
  if (!(post.ruledOut)) return null;
  return (
    <div>
      <div className="doc-section-title">
        Ruled out
      </div>
      {post.ruledOut.entries.length === 0 ? (
        <p className="doc-prose">{post.ruledOut.note ?? 'Nothing was ruled out.'}</p>
      ) : (
        <div className="doc-rows">
          {post.ruledOut.entries.map((r) => (
            <div key={r.lineKey} className="doc-row" style={{ flexWrap: 'wrap', gap: 6 }}>
              <span style={{ flex: 1, minWidth: 200 }}>
                <b>{r.statement}</b>
                <span style={{ flexBasis: '100%', color: 'var(--t2)' }}>
                  ruled out by {r.ruledOutBy} ({r.basis}) ·{' '}
                  {r.pursued
                    ? `pursued from #${r.pursued.fromSeq} to #${r.pursued.toSeq}`
                    : 'never claimed by anyone'}
                  {r.reclaimedAtSeq != null ? ` · claimed again at #${r.reclaimedAtSeq}` : ''}
                </span>
              </span>
              <span className="ds-mono ds-muted">{r.lineKey}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function OwnershipSection({ post }: { post: Postmortem }): React.ReactElement | null {
  if (!(post.ownership)) return null;
  return (
    <div>
      <div className="doc-section-title">
        Lines of investigation
      </div>
      {post.ownership.entries.length === 0 ? (
        <p className="doc-prose">{post.ownership.note ?? 'No lines of investigation were claimed.'}</p>
      ) : (
        <>
          <div className="doc-rows">
            {post.ownership.entries.map((o) => (
              <div key={o.claimId} className="doc-row" style={{ flexWrap: 'wrap', gap: 6 }}>
                <span style={{ flex: 1, minWidth: 200 }}>
                  <b>{o.label}</b>
                  <span style={{ flexBasis: '100%', color: 'var(--t2)' }}>
                    {o.holder} ({o.holderKind}) · #{o.window.fromSeq}
                    {o.window.open ? ' → still held at close' : ` → #${o.window.toSeq}`}
                    {o.transferredTo ? ` · handed to ${o.transferredTo}` : ''}
                  </span>
                </span>
                <Badge small tone={o.outcome === 'lease-expired' ? 'danger' : 'neutral'}>
                  {o.outcome}
                </Badge>
              </div>
            ))}
          </div>
          {post.ownership.leaseExpiredCount > 0 && (
            <p className="ds-muted" style={{ fontSize: 12, marginTop: 4 }}>
              {post.ownership.leaseExpiredCount} line(s) were released because a presence lease expired,
              not by a hand-off.
            </p>
          )}
        </>
      )}
    </div>
  );
}

function ArtifactsSection({ post }: { post: Postmortem }): React.ReactElement | null {
  if (!(post.artifacts.length > 0)) return null;
  return (
    <div>
      <div className="doc-section-title">Shared artifacts</div>
      <div className="doc-rows">
        {post.artifacts.map((a) => (
          <div key={a.artifactId} className="doc-row">
            <span style={{ flex: 1, minWidth: 200 }}>{a.filename}</span>
            <span className="ds-mono ds-muted">{a.contentType}</span>
            <span className="ds-muted">shared by {a.sharer.displayName}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

function OnCallSection({ post }: { post: Postmortem }): React.ReactElement | null {
  if (!(post.onCall)) return null;
  return (
    <div>
      <div className="doc-section-title">
        On-call{' '}
        <span className="ds-muted" style={{ fontSize: 12, fontWeight: 400 }}>
          · {post.onCall.outcome} · {post.onCall.pagedCount} paged ·{' '}
          {post.onCall.channelMirrored} message(s) mirrored
        </span>
      </div>
      <div className="doc-rows">
        {post.onCall.responders.map((r) => (
          <div key={r.responderId} className="doc-row">
            <b>{r.displayName}</b>
            <span className="ds-muted">{r.role}</span>
            <Badge small tone={r.paged ? 'accent' : 'neutral'}>{r.paged ? 'paged' : 'not paged'}</Badge>
            <Badge small tone={r.engaged ? 'success' : 'neutral'}>
              {r.engaged ? 'engaged' : 'did not engage'}
            </Badge>
          </div>
        ))}
      </div>
    </div>
  );
}

function WrongContextSection({ post }: { post: Postmortem }): React.ReactElement | null {
  if (!(post.wrongContext)) return null;
  return (
    <div>
      <div className="doc-section-title">
        Wrong-context review
      </div>
      {post.wrongContext.entries.length === 0 ? (
        <p className="doc-prose">{post.wrongContext.note ?? 'No context was flagged.'}</p>
      ) : (
        <div className="doc-rows">
          {post.wrongContext.entries.map((e) => (
            <div key={e.targetSeq} className="doc-row" style={{ flexWrap: 'wrap', gap: 6 }}>
              <span style={{ flex: 1, minWidth: 200 }}>
                <b>#{e.targetSeq}</b> “{e.what}”
                <span style={{ flexBasis: '100%', color: 'var(--t2)' }}>
                  posted by {e.postedBy} · {e.rejectionReason}
                </span>
              </span>
              <Badge
                small
                tone={e.outcome === 'quarantined' ? 'danger' : e.outcome === 'restored' ? 'success' : 'neutral'}
              >
                {e.outcome}
                {e.contested ? ' · contested' : ''}
              </Badge>
              <span className="ds-mono ds-muted">{e.voteOutcome}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function NotAdmittedSection({ post }: { post: Postmortem }): React.ReactElement | null {
  if (!(post.consideredNotAdmitted)) return null;
  return (
    <div>
      <div className="doc-section-title">
        Considered, not admitted{' '}
        <span className="pm-not-findings">NOT findings</span>
      </div>
      {post.consideredNotAdmitted.entries.length === 0 ? (
        <p className="doc-prose">{post.consideredNotAdmitted.note ?? 'No claims were left unadmitted.'}</p>
      ) : (
        <div
          className="doc-rows"
          style={{ border: '1px dashed var(--bd)', borderRadius: 6, padding: 8, opacity: 0.85 }}
        >
          {post.consideredNotAdmitted.entries.map((e) => (
            <div key={e.claimSeq} className="doc-row" style={{ flexWrap: 'wrap', gap: 6 }}>
              <span style={{ flex: 1, minWidth: 200 }}>
                <b>#{e.claimSeq}</b> “{e.statement}”
                <span style={{ flexBasis: '100%', color: 'var(--t2)' }}>
                  {e.authoredBy} · {e.class}
                  {e.finalShortfall ? ` · ${e.finalShortfall.text}` : ''}
                </span>
              </span>
              <Badge small tone="neutral">
                not admitted · {e.finalLevel}
              </Badge>
            </div>
          ))}
        </div>
      )}
      {post.consideredNotAdmitted.withdrawnCount > 0 && (
        <p className="ds-muted" style={{ fontSize: 12, marginTop: 4 }}>
          {post.consideredNotAdmitted.withdrawnCount} further claim
          {post.consideredNotAdmitted.withdrawnCount === 1 ? ' was' : 's were'} withdrawn by their author; the
          content is not reproduced here.
        </p>
      )}
    </div>
  );
}

function SharedContextSection({ post }: { post: Postmortem }): React.ReactElement | null {
  if (!(post.mainContext)) return null;
  return (
    <div>
      <div className="doc-section-title">
        Shared context
      </div>
      {post.mainContext.entries.length === 0 ? (
        <p className="doc-prose">{post.mainContext.note ?? 'No item entered the shared context.'}</p>
      ) : (
        post.mainContext.entries.map((e, i) => (
          <Card key={`mc-${i}`} style={{ marginTop: 8 }}>
            <div className="doc-row" style={{ flexWrap: 'wrap', gap: 6 }}>
              <b style={{ flex: 1, minWidth: 200 }}>{e.statement}</b>
              <Badge small tone="neutral">
                {e.kind}
              </Badge>
              <Badge
                small
                tone={e.finalState === 'in-context' ? 'success' : e.finalState === 'removed' || e.finalState === 'rejected' ? 'danger' : 'neutral'}
              >
                {mainContextStateLabel(e.finalState)}
              </Badge>
            </div>
            <div className="ds-muted" style={{ fontSize: 12 }}>
              proposed by {e.proposedBy} ({e.proposedByKind}) at {e.proposedAt}
            </div>

            <SectionLabel>Entry</SectionLabel>
            {e.entry ? (
              <div className="doc-rows">
                <div className="doc-row" style={{ flexWrap: 'wrap', gap: 6 }}>
                  <span>entered at {e.entry.at}</span>
                  <span className="ds-mono ds-muted">{e.entry.reason}</span>
                  {e.entry.overriddenBy && <span className="ds-muted">overridden by {e.entry.overriddenBy}</span>}
                </div>
                {e.entry.votedBy.length === 0 ? (
                  <div className="doc-row ds-muted">No votes were recorded.</div>
                ) : (
                  e.entry.votedBy.map((v, j) => (
                    <div key={`mc-${i}-v-${j}`} className="doc-row" style={{ flexWrap: 'wrap', gap: 6 }}>
                      <b>{v.by}</b>
                      <span className="ds-muted">{v.kind}</span>
                      <Badge small tone={v.position === 'support' ? 'success' : 'danger'}>
                        {v.position}
                      </Badge>
                      {v.reason && <span style={{ flexBasis: '100%', color: 'var(--t2)' }}>{v.reason}</span>}
                    </div>
                  ))
                )}
                {e.entry.verifiedBy.length > 0 && (
                  <div className="doc-row ds-muted" style={{ flexWrap: 'wrap', gap: 6 }}>
                    verified: {e.entry.verifiedBy.map((v) => `${v.outcome} at ${v.at}`).join('; ')}
                  </div>
                )}
              </div>
            ) : (
              <p className="doc-prose">Never entered the shared context.</p>
            )}

            <SectionLabel>Pulled by</SectionLabel>
            {e.pulledBy.length === 0 ? (
              <p className="doc-prose">No member's agent pulled this item.</p>
            ) : (
              <div className="doc-rows">
                {e.pulledBy.map((p, j) => (
                  <div key={`mc-${i}-p-${j}`} className="doc-row" style={{ flexWrap: 'wrap', gap: 6 }}>
                    <b>{p.by}</b>
                    <span className="ds-mono ds-muted">via {p.channel}</span>
                    <span className="ds-muted">{p.at}</span>
                  </div>
                ))}
              </div>
            )}

            {e.removals.length > 0 && (
              <>
                <SectionLabel>Removals</SectionLabel>
                <div className="doc-rows">
                  {e.removals.map((r, j) => (
                    <div key={`mc-${i}-r-${j}`} className="doc-row" style={{ flexWrap: 'wrap', gap: 6 }}>
                      <span>
                        removed at {r.at} — flagged by <b>{r.flaggedBy}</b>: {r.reason}
                      </span>
                      <span style={{ flexBasis: '100%', color: 'var(--t2)' }}>
                        voted out by{' '}
                        {r.votedOutBy.length === 0
                          ? 'no one'
                          : r.votedOutBy.map((v) => `${v.by} (${v.kind})${v.reason ? ` — ${v.reason}` : ''}`).join('; ')}
                      </span>
                      {r.restored && (
                        <span className="ds-muted" style={{ flexBasis: '100%' }}>
                          restored by {r.restored.by} at {r.restored.at}
                        </span>
                      )}
                    </div>
                  ))}
                </div>
              </>
            )}
          </Card>
        ))
      )}
      {post.mainContext.withdrawnCount > 0 && (
        <p className="ds-muted" style={{ fontSize: 12, marginTop: 4 }}>
          {post.mainContext.withdrawnCount} item{post.mainContext.withdrawnCount === 1 ? ' was' : 's were'} withdrawn
          by their author; the content is not reproduced here.
        </p>
      )}
    </div>
  );
}

function PinnedSection({ post }: { post: Postmortem }): React.ReactElement | null {
  if (!(post.pinned && post.pinned.entries.length > 0)) return null;
  return (
    <div>
      <div className="doc-section-title">
        Pinned
      </div>
      <div className="doc-rows">
        {post.pinned.entries.map((p) => (
          <div key={p.targetSeq} className="doc-row" style={{ flexWrap: 'wrap', gap: 6 }}>
            <span style={{ flex: 1, minWidth: 200 }}>
              <b>#{p.targetSeq}</b> “{p.text}”
              <span style={{ flexBasis: '100%', color: 'var(--t2)' }}>
                {p.author ? `${p.author} · ` : ''}pinned by {p.pinnedBy}
                {p.pinnedAt ? ` at ${p.pinnedAt}` : ''}
              </span>
            </span>
            {p.gated && (
              <Badge small tone="neutral">
                gated
              </Badge>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}

export function PostmortemPage({
  slug,
  incident,
}: {
  slug: string;
  incident: string;
}): React.ReactElement {
  const queryClient = useQueryClient();
  // A viewer reads the record and saves or shares nothing: the server refuses both
  // (landfalls-ai/landfall#2408). The two buttons stay in view, disabled, with the reason.
  const { isReadOnly: readOnly } = useMyRole(slug);
  const { data: post } = useQuery({
    queryKey: ['postmortem', slug, incident],
    queryFn: () => getPostmortem(slug, incident),
  });
  const save = useMutation({
    mutationFn: () => savePostmortem(slug, incident),
    onSettled: () => queryClient.invalidateQueries({ queryKey: ['postmortem', slug, incident] }),
  });
  // Landfall Edge T190. Export is an ADD-ON to this page, not the record: the
  // live view above is the record of reference, and the file is a copy taken at
  // a moment. It shares into the room as an ordinary artifact (feature 025), so
  // the artifact list is invalidated too.
  const exportFile = useMutation({
    mutationFn: () => exportPostmortem(slug, incident),
    onSettled: () => queryClient.invalidateQueries({ queryKey: ['artifacts', slug, incident] }),
  });

  // Feature 102 (FR-011). The other browser-owned war-room fact: reading a
  // postmortem leaves no timeline event, so the server cannot see it. It
  // carries no properties — see the canon for why.
  useViewOnce('postmortem', incident, Boolean(post));

  return (
    <DocShell
      slug={slug}
      incident={incident}
      tab="postmortem"
      actions={
        <>
          {/* The label says what happens: a copy of the record goes into the room, where everyone there sees it. */}
          <Tooltip content="Share a copy of this record into the room as a file">
            <Button
              small
              onClick={() => {
                if (!readOnly) exportFile.mutate();
              }}
              disabled={readOnly || !post}
              title={readOnly ? READ_ONLY_HINT : undefined}
              busy={exportFile.isPending}
            >
              {exportFile.isSuccess ? '✓ Shared to room' : exportFile.isPending ? 'Sharing…' : 'Share to room'}
            </Button>
          </Tooltip>
          <Badge tone="accent">Draft</Badge>
          <Button
            variant="primary"
            small
            onClick={() => {
              if (!readOnly) save.mutate();
            }}
            disabled={readOnly}
            title={readOnly ? READ_ONLY_HINT : undefined}
            busy={save.isPending}
          >
            {save.isSuccess ? '✓ Draft saved' : save.isPending ? 'Saving…' : 'Save draft'}
          </Button>
        </>
      }
    >
      {/*
        The counters share one line with the redaction count. FR-009's
        counted-and-surfaced discipline, at the record's own redaction boundary
        (T187/T188): the reader is TOLD that values were removed and how many, so
        an over-aggressive detector is visible rather than a mystery about why a
        teammate's finding reads oddly. What was removed is never shown.
      */}
      {post && (
        <div className="pm-meta">
          <span className="pm-counters">{postmortemCounters(post)}</span>
          {post.redaction?.redacted && (
            <span className="pm-redacted">
              {plural(post.redaction.redactionCount, 'value was', 'values were')} redacted from this record
              <InfoTip label="About redaction">{REDACTION_INFO}</InfoTip>
            </span>
          )}
        </div>
      )}

      <section className="pm-summary" aria-labelledby="pm-summary-title">
        <div className="pm-summary-head">
          <h2 className="pm-group-title" id="pm-summary-title">
            Summary
          </h2>
          <InfoTip label="About the summary">{SUMMARY_INFO}</InfoTip>
        </div>
        <div className="pm-group-body pm-group-body--open">
          {post?.summary && (
            <Card className="doc-exec">
              <p className="doc-prose" style={{ margin: 0 }}>
                {post.summary}
              </p>
            </Card>
          )}

          {post?.rootCause && (
            <div>
              <div className="doc-section-title">
                {/* #1301: an unsupported hypothesis never headlines as "Root cause". */}
                {post.rootCause.unsupported ? 'Leading hypothesis — unsupported' : 'Root cause'}
              </div>
              <p className="doc-prose">
                {post.rootCause.statement}
                {post.rootCause.unsupported ? (
                  <span className="ds-mono" style={{ color: 'var(--rd)' }}>
                    {' '}
                    (unsupported — cited evidence was denied
                    {post.rootCause.evidenceDenied?.length
                      ? `: ${post.rootCause.evidenceDenied.join(', ')}`
                      : ''}
                    )
                  </span>
                ) : (
                  post.rootCause.confidence != null && (
                    <span className="ds-mono" style={{ color: 'var(--ac)' }}>
                      {' '}
                      ({Math.round(post.rootCause.confidence * 100)}% confidence)
                    </span>
                  )
                )}
              </p>
            </div>
          )}

          {post && <EstablishedFindingsSections post={post} />}

          {/*
            Feature 20261002-second-brain-learning-cycle (FR-024): what the second
            brain learned from this incident, read from the learning pass that runs
            when it is resolved. Its own read, so the draft above never waits on it
            and a failure there leaves the record standing.
          */}
          <LearningReviewSection slug={slug} incident={incident} />

          {/* Feature 20261017-120818-jira-follow-ups: what somebody does next, and
              the Jira ticket for each. Mounted whether or not the incident is
              resolved: follow-ups are worth capturing while it is still open. */}
          <FollowUpsSection slug={slug} incident={incident} />

          {/* The suggest-only label stays visible: these were suggested here and
              applied by people outside Landfall. */}
          {post && <RemediationLedgerSection remediations={post.remediations} />}

          {post?.businessImpact && <BusinessImpactRecordView section={post.businessImpact} />}

          {!post && <div className="doc-prose">Loading the postmortem draft…</div>}
        </div>
      </section>

      {post && hasRecord(post) && (
        <Group id="record" title="Record" counts={recordCounts(post)} info={RECORD_INFO}>
          {/* US7 AS1's timeline. Projected since feature 008 and, like the lines
              and ruled-out sections, never rendered until the mirror was removed. */}
          <TimelineSection entries={post.timeline} />
          <ParticipantsSection post={post} />
          {/* Landfall Edge T183 (US7 AS3, FR-006): who owned which line, for how long,
              and whether it ended in a hand-off or an expired presence lease. */}
          <OwnershipSection post={post} />
          {/* Landfall Edge T182 (US7 AS3, FR-006): what was ruled out, and the window
              during which each line was still an open line of investigation. */}
          <RuledOutSection post={post} />
          <WidgetsBuiltSection widgets={post.widgets} />
          {/* Feature 113 and feature 028, projected since they shipped and never
              rendered until the hand-maintained api mirror was removed (T189). */}
          <ArtifactsSection post={post} />
          <OnCallSection post={post} />
          <VoiceSection post={post} />
        </Group>
      )}

      {post && hasGovernance(post) && (
        <Group id="governance" title="Governance trail" counts={governanceCounts(post)} info={GOVERNANCE_INFO}>
          {/*
            Landfall Edge T181 (US7 AS2, FR-050). The structural separation between a
            human vote and an agent signal is preserved VISUALLY as well, and that is
            a requirement rather than styling: a green agent signal beside a green
            human vote is false consensus DRAWN rather than counted. Every agent
            signal is toned `neutral` whichever way it points.
          */}
          <DecisionsSection post={post} />
          <WrongContextSection post={post} />
          {/* feature 034: the SEGREGATED "considered, not admitted" appendix, styled
              apart from the findings and labelled NOT findings: these claims FAILED
              to earn shared context and are never fed to an agent. Rejection is not
              deletion: a near-miss is exactly what a postmortem should look at. */}
          <NotAdmittedSection post={post} />
          {/* Shared-context governance T071 (FR-026): every item ever proposed for
              the shared context, with its entry, pull and removal trails. Names only. */}
          <SharedContextSection post={post} />
          {/* Research R15 / war-room-chat-context: rows the room pinned and never
              un-pinned. Rendered only when non-empty. */}
          <PinnedSection post={post} />
        </Group>
      )}
    </DocShell>
  );
}
