// Event-type → chat-message renderers. The stream is a pure projection over
// the incident timeline; each event type gets its design idiom. Suggest-only
// remediation (constitution v2.0.0): a suggestion row (`remediation.proposed`,
// or an agent's `edge.action.proposed`) never approves or runs anything; a
// person applies it outside Landfall and records that from the row itself.
//
// 20260921-101054-war-room-chat-context (T017/T018, FR-004..FR-008): one
// left-aligned row anatomy for every author — a 26px avatar column and a main
// column. Humans: round initials in their participant hue. Beacon: a square
// mark on `--ac`, a colour nobody else uses. External agents: a square ◆ in
// their owner's hue, named "<owner>'s <agent>" with a "via <host>" qualifier.
// A finding is a headline, a confidence chip from the fixed ladder (never a
// percentage), citation chips, and a fold past about twelve lines. Markdown
// renders through `markdownNodes.tsx` (a restricted node tree, no innerHTML).
import React from 'react';
import { AgentMark, SourceBadge, severityTone } from '../ds';
import { AGENT_NAME, fmtTime, initials, participantName } from '../lib/format';
import { severityLabel } from '../lib/severity';
import type { IncidentEvent } from '../api/incidents';
import type { CatchUpView } from '../api/catchUp';
import { CatchUpSections } from './CatchUpSections';
import { agentColor } from './agentColor';
import { isCentralAgentClaim } from './authorKey';
import type { AppliedExternally } from './remediationStatus';
import { SUGGESTIONS_SECTION_ID, type SuggestionState } from './suggestions';
import { ApplyExternallyForm, RecordAppliedButton, useApplyForm, type AppliedRecord } from './ApplyExternallyForm';
import { AppliedLine } from './SuggestionsCard';
import type { MarkAppliedHandler } from './hooks/useMarkApplied';
import { attributionFromPayload, attributionLabel } from '../lib/attribution';
import { handleLinkClick, href } from '../navigation';
import { isNote } from '../lib/findings';
import type { AnswerRef } from './answers';
import type { QueryGroup } from './coalesceQueries';
import { isDirectedAddress } from './isDirectedAddress';
import { CONFIDENCE_LABELS, confidenceLevel, type ConfidenceLevel } from '../lib/confidence';
import { estimateLines, renderMarkdown, splitHeadline } from './markdownNodes';
import { externalViewOf, RoomLinkAnchor, RoomLinkList, triggerLinksOf } from './roomLinks';
import { MemoryProposalCard, type MemoryDecisionInfo, type MemoryFact } from './cards/MemoryProposalCard';
import { LearnedCard, type MemoryLearnedPayload } from './cards/LearnedCard';
import { ClusterInvolvedCard, type ClusterInvolvedPayload } from './cards/ClusterInvolvedCard';
import {
  RelatedIncidentsCard,
  type OfferedBelief,
  type RelatedCandidate,
  type RelatedJudgeInput,
  type RelatedJudgmentInfo,
} from './cards/RelatedIncidentsCard';
import {
  ChangeCard,
  type ChangeCommit,
  type ChangePull,
  type ConfirmMappingInput,
  type MappingStatus,
  type RepoMappingConfirmedInfo,
} from './cards/ChangeCard';
import { StagedPlaceholder } from './cards/StagedPlaceholder';
import { FindingText, findingLead, findingSummary, isRichFinding } from '../findingText/FindingText';
import { Marked } from '../findingText/Tokens';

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

/**
 * 2026-09-28 (room copy and declare): whether an `incident.opened` is worth a
 * row. A declaration made through the Declare dialog carries a title and the
 * declarer's name; a legacy bare one (`payload: {}` plus the stamped number)
 * says nothing a reader needs, so it stays out of the feed, and out of the
 * "is the room empty?" check.
 *
 * Only the seq-0 row is the declaration (PR review). The server writes it in
 * the same transaction that creates the incident, with the declarer's name
 * read from their profile. A later `incident.opened` is somebody re-titling
 * the room through the raw API, not the moment it was declared, so it is
 * never shown as "declared this incident".
 */
export function isDeclarationRow(e: {
  type: string;
  seq?: number;
  payload?: Record<string, unknown> | null;
}): boolean {
  if (e.type !== 'incident.opened' || e.seq !== 0) return false;
  const p = e.payload ?? {};
  const title = typeof p['title'] === 'string' ? p['title'].trim() : '';
  const name = typeof p['displayName'] === 'string' ? p['displayName'].trim() : '';
  return title.length > 0 || name.length > 0;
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

/** A translucent fill of a participant hue (`var(--hue-N)`), theme-resolved
 * by the browser. Replaces the old `${hex}22` alpha suffix, which cannot be
 * appended to a `var()` reference. */
export function hueTint(hue: string, pct = 14): string {
  return `color-mix(in srgb, ${hue} ${pct}%, transparent)`;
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

// ---------------------------------------------------------------------------
// Row anatomy (FR-004)
// ---------------------------------------------------------------------------

/** The name-and-time line above a row's body. `hue` colours the name; the
 * qualifier (a kind, a "via <host>") sits after it in the muted colour. */
function RowMeta({
  name,
  hue,
  qualifier,
  time,
  title,
}: {
  name: string;
  hue?: string;
  qualifier?: React.ReactNode;
  time?: string;
  title?: string;
}): React.ReactElement {
  return (
    <div className="wr-msg-meta wr-row-meta">
      <b className="wr-row-name" style={hue ? { color: hue } : undefined} title={title}>
        {name}
      </b>
      {qualifier ? <span className="wr-row-qualifier"> · {qualifier}</span> : null}
      {time ? <span className="wr-row-time"> · {time}</span> : null}
    </div>
  );
}

/** The confidence ladder chip (FR-006, research R4). Five words, never a
 * number; the level is computed by the caller from `confidenceLevel`. */
export function ConfidenceChip({ level }: { level: ConfidenceLevel }): React.ReactElement {
  return (
    <span
      className={`wr-chip wr-chip--conf wr-chip--conf-${level}`}
      title={`Confidence: ${CONFIDENCE_LABELS[level]}`}
    >
      {CONFIDENCE_LABELS[level]}
    </span>
  );
}

/** An organization-memory citation for a row (research R4:
 * `org_memory_citations`); the host resolves the link. */
export interface MemoryRef {
  id?: string;
  title: string;
  href?: string;
}

interface CodeRef {
  owner: string;
  repo: string;
  ref: string;
  path?: string;
  lineStart?: number;
  lineEnd?: number;
  pullRequestNumber?: number;
  permalink: string;
}

function codeRefOf(p: Record<string, unknown>): CodeRef | undefined {
  const c = p['codeRef'];
  if (!c || typeof c !== 'object') return undefined;
  const r = c as Partial<CodeRef>;
  if (typeof r.owner !== 'string' || typeof r.repo !== 'string' || typeof r.permalink !== 'string')
    return undefined;
  return { ...r, ref: typeof r.ref === 'string' ? r.ref : '' } as CodeRef;
}

/** The `agent.query` / `edge.query` row that produced a cited resource, when
 * the caller handed the run's queries in. */
function matchingQuery(
  resource: string,
  queries: readonly IncidentEvent[] | undefined,
): IncidentEvent | undefined {
  return queries?.find(
    (q) =>
      (q.type === 'agent.query' || q.type === 'edge.query') &&
      String((q.payload as Record<string, unknown>)['resource'] ?? '') === resource,
  );
}

function queryTitle(resource: string, q: IncidentEvent | undefined): string {
  if (!q) return resource;
  const qp = q.payload as Record<string, unknown>;
  const src = String(qp['source'] ?? '');
  const op = String(qp['operation'] ?? '');
  const via = src || op ? `${src}${op ? `/${op}` : ''}` : '';
  return via ? `${via} · ${resource}` : resource;
}

/**
 * Citation chips (FR-006/FR-007, T018): one per query resource (hover shows
 * the query, click focuses it on the canvas), one per code reference (a
 * permalink), one per evidence resource, one per memory entry. Renders null
 * when the event cites nothing.
 */
export function CitationChips({
  event,
  queries,
  memoryRefs,
  onFocusQuery,
}: {
  event: IncidentEvent;
  /** The run's `agent.query` rows, for the hover title and `data-seq`. */
  queries?: readonly IncidentEvent[];
  memoryRefs?: readonly MemoryRef[];
  onFocusQuery?: (resource: string) => void;
}): React.ReactElement | null {
  const p = event.payload as Record<string, unknown>;
  const chips: React.ReactNode[] = [];
  const seen = new Set<string>();

  const queryChip = (resource: string, kind: 'query' | 'evidence'): void => {
    const r = resource.trim();
    if (!r || seen.has(r)) return;
    seen.add(r);
    const q = matchingQuery(r, queries);
    chips.push(
      <button
        key={`${kind}:${r}`}
        type="button"
        className={`wr-chip wr-chip--cite wr-chip--${kind}`}
        title={queryTitle(r, q)}
        data-seq={q?.seq}
        onClick={onFocusQuery ? () => onFocusQuery(r) : undefined}
      >
        <span className="wr-chip-glyph" aria-hidden="true">
          {kind === 'query' ? '🔎' : '≡'}
        </span>
        {r}
      </button>,
    );
  };

  if (typeof p['resource'] === 'string') queryChip(p['resource'], 'query');
  const codeRef = codeRefOf(p);
  if (codeRef) {
    chips.push(
      <a
        key="code"
        className="wr-chip wr-chip--cite wr-chip--code wr-mono"
        href={codeRef.permalink}
        target="_blank"
        rel="noopener noreferrer"
        title={`${codeRef.owner}/${codeRef.repo}${codeRef.ref ? ` @ ${codeRef.ref.slice(0, 12)}` : ''}`}
      >
        <SourceBadge sourceId="github" /> {codeRefLabel(codeRef)}
      </a>,
    );
  }
  if (Array.isArray(p['evidence'])) {
    for (const ev of p['evidence'] as unknown[]) {
      if (typeof ev === 'string') queryChip(ev, 'evidence');
    }
  }
  for (const m of memoryRefs ?? []) {
    const key = `mem:${m.id ?? m.title}`;
    chips.push(
      m.href ? (
        <a
          key={key}
          className="wr-chip wr-chip--cite wr-chip--memory"
          href={m.href}
          title={`Organization memory: ${m.title}`}
        >
          <span className="wr-chip-glyph" aria-hidden="true">
            ◎
          </span>
          {m.title}
        </a>
      ) : (
        <span
          key={key}
          className="wr-chip wr-chip--cite wr-chip--memory"
          title="Organization memory"
        >
          <span className="wr-chip-glyph" aria-hidden="true">
            ◎
          </span>
          {m.title}
        </span>
      ),
    );
  }
  if (chips.length === 0) return null;
  return <div className="wr-chips">{chips}</div>;
}

export const FOLD_LINES = 12;

/** Where to cut a long message for the fold: the last blank line at or before
 * `FOLD_LINES` source lines, so the preview ends on a paragraph; never inside
 * a fenced block. Falls back to a plain line cut when there is no paragraph
 * boundary that early. */
function foldSplit(text: string): { head: string; tail: string } {
  const lines = text.split('\n');
  let cut = -1;
  let fence = 0;
  let count = 0;
  for (let i = 0; i < lines.length; i += 1) {
    if (/^\s*(```|~~~)/.test(lines[i])) fence ^= 1;
    count += Math.max(1, Math.ceil(lines[i].length / 90));
    if (count > FOLD_LINES) break;
    if (fence === 0 && lines[i].trim() === '') cut = i;
  }
  if (cut <= 0) {
    // No paragraph boundary early enough: cut at the line count, but not
    // inside a fence.
    fence = 0;
    count = 0;
    for (let i = 0; i < lines.length; i += 1) {
      if (/^\s*(```|~~~)/.test(lines[i])) fence ^= 1;
      count += Math.max(1, Math.ceil(lines[i].length / 90));
      if (count >= FOLD_LINES && fence === 0) {
        cut = i + 1;
        break;
      }
    }
  }
  if (cut <= 0 || cut >= lines.length) return { head: text, tail: '' };
  return { head: lines.slice(0, cut).join('\n'), tail: lines.slice(cut).join('\n') };
}

/**
 * Markdown body that folds past about twelve lines (FR-008): the first
 * paragraphs stay visible, the rest sits in a native `<details>` with a
 * "show more" summary. No state, no measurement, so it string-renders.
 */
export function Fold({ text }: { text: string }): React.ReactElement | null {
  const src = (text ?? '').trim();
  if (!src) return null;
  if (estimateLines(src) <= FOLD_LINES) return <div className="wr-md">{renderMarkdown(src)}</div>;
  const { head, tail } = foldSplit(src);
  if (!tail) return <div className="wr-md">{renderMarkdown(src)}</div>;
  return (
    <div className="wr-fold">
      <div className="wr-md">{renderMarkdown(head)}</div>
      <details className="wr-fold-more">
        <summary>
          <span className="wr-fold-label--more">show more</span>
          <span className="wr-fold-label--less">show less</span>
        </summary>
        <div className="wr-md">{renderMarkdown(tail)}</div>
      </details>
    </div>
  );
}

/** A finding's body (FR-006): headline, chips, the rest folded, and the
 * collapsed "how I got here" trace when the caller supplied one. */
/** A claim's words as its author wrote them when the server kept them
 * (`statementText`, spec 20260929-230000), else the one-line statement. */
function claimText(p: Record<string, unknown>): string {
  return typeof p['statementText'] === 'string' && p['statementText'] ? (p['statementText'] as string) : String(p['statement'] ?? '');
}

function FindingBody({
  text,
  level,
  chips,
  trace,
  footer,
  structured = false,
}: {
  text: string;
  level?: ConfidenceLevel;
  chips?: React.ReactNode;
  trace?: React.ReactNode;
  footer?: React.ReactNode;
  /** A finding, claim or hypothesis (never a chat answer): when its text has a
   * list or a timeline, the headline stays in the row and the brief with its
   * timeline opens from the fold (spec 20260929-230000, FR-016). */
  structured?: boolean;
}): React.ReactElement {
  if (structured && isRichFinding(text)) {
    return (
      <>
        <div className="wr-headline">
          <Marked text={findingLead(text)} />
        </div>
        {level || chips ? (
          <div className="wr-chips wr-chips--finding">
            {level ? <ConfidenceChip level={level} /> : null}
            {chips}
          </div>
        ) : null}
        <details className="wr-fold-more wr-finding-detail" data-testid="finding-detail">
          <summary>
            <span className="wr-fold-label--more">
              show more <span className="wr-fold-meta">· {findingSummary(text)}</span>
            </span>
            <span className="wr-fold-label--less">show less</span>
          </summary>
          <FindingText text={text} showLead={false} />
        </details>
        {trace}
        {footer}
      </>
    );
  }
  const { head, rest } = splitHeadline(text);
  return (
    <>
      {head ? <div className="wr-headline wr-md">{renderMarkdown(head)}</div> : null}
      {level || chips ? (
        <div className="wr-chips wr-chips--finding">
          {level ? <ConfidenceChip level={level} /> : null}
          {chips}
        </div>
      ) : null}
      {rest ? <Fold text={rest} /> : null}
      {trace}
      {footer}
    </>
  );
}

/** A human chat message (FR-004): left-aligned, round initials in the
 * member's hue, name in the same hue, markdown body. Feature
 * 20260817-095429 (FR-022): when a later edge contribution answers this
 * asker by name, "answered by {name}" links to it. The continuation (`cont`)
 * treatment — avatar hidden, meta line gone — is CSS on `.wr-row--cont`,
 * applied by ChatStream. */
export function HumanRow({
  who,
  actorId,
  time,
  text,
  answers,
  onJumpTo,
  notDirected,
  children,
}: {
  who: string;
  /** Hue key: the verified session subject, never the display name. */
  actorId?: string | null;
  time?: string;
  /** Markdown source; rendered through `markdownNodes`. */
  text?: string;
  answers?: AnswerRef[];
  onJumpTo?: (seq: number) => void;
  /**
   * 20260822-beacon-core-loop-hardening (Story 4, FR-008/009), restored
   * 2026-09-21: a room-visible cue that this message wasn't addressed to
   * Beacon by name. `CHAT_REACTION_ALWAYS_REPLY` defaults to `false` again as
   * of 2026-09-21 (reversal of the 2026-09-13 "Beacon answers everything"
   * directive — `libs/config/src/config.schema.ts`), so the directed-address
   * gate is live in the default deployment; the cue had been left dead here
   * (computed and discarded via `void isDirectedAddress`/`void
   * ctx.incidentOpen` in `renderMessage`'s `chat.message` case) since this
   * component's FR-004 rewrite dropped the prop that rendered it.
   */
  notDirected?: boolean;
  /** Pre-rendered body, for callers that already have nodes. */
  children?: React.ReactNode;
}): React.ReactElement {
  // 2026-09-21 review (non-blocking): `agentColor` itself falls back to
  // `--hue-1` for a falsy id and its own doc comment is explicit that hue is
  // keyed by `humanActorId`, never a display name — a name fallback here
  // defeated that (two same-named people would get the same hue by name
  // rather than each their own by id). An absent `actorId` now gets the
  // default hue directly instead.
  const hue = agentColor(actorId);
  return (
    <div className="wr-msg wr-msg--human">
      <span className="wr-avatar wr-avatar--round" style={{ background: hue }} aria-hidden="true">
        {initials(who)}
      </span>
      <div className="wr-msg-main">
        <RowMeta name={who} hue={hue} time={time} />
        <div className="wr-msg-body">{children ?? <Fold text={text ?? ''} />}</div>
        {notDirected && (
          <div
            className="wr-not-directed"
            title='Beacon only replies to a message that starts with "Beacon," or contains @agent'
          >
            not addressed to Beacon. Start with &quot;Beacon,&quot; to ask directly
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

/** Beacon's row (FR-004/FR-006): the square mark on `--ac`, the name in
 * `--ac`, an optional kind qualifier, then either a finding body (headline,
 * confidence chip, citations, fold, trace) or plain children. */
export function AgentRow({
  time,
  qualifier,
  text,
  level,
  chips,
  trace,
  footer,
  children,
  structured,
}: {
  /** Render a list-shaped or timed finding as a brief (FindingBody). */
  structured?: boolean;
  time?: string;
  /** "finding", "hypothesis", "claim · causal" — after the name. */
  qualifier?: React.ReactNode;
  /** Markdown source of the message; the first paragraph is the headline. */
  text?: string;
  level?: ConfidenceLevel;
  chips?: React.ReactNode;
  trace?: React.ReactNode;
  footer?: React.ReactNode;
  children?: React.ReactNode;
}): React.ReactElement {
  return (
    <div className="wr-msg wr-msg--agent">
      <span className="wr-avatar wr-avatar--square wr-avatar--beacon" aria-hidden="true">
        <AgentMark avatar />
      </span>
      <div className="wr-msg-main">
        <RowMeta name={AGENT_NAME} hue="var(--ac)" qualifier={qualifier} time={time} />
        <div className="wr-msg-body">
          {text !== undefined ? (
            <FindingBody text={text} level={level} chips={chips} trace={trace} footer={footer} structured={structured} />
          ) : (
            children
          )}
        </div>
      </div>
    </div>
  );
}

/** An external agent's row (FR-004): a square ◆ in the owner's hue, named
 * "<owner>'s <agent label>" in that hue, "via <host>" as a quiet qualifier.
 * It is the SAME person's contribution either way, so the qualifier must
 * read as a note on the item, never as a second participant (bridge spec D1). */
export function ExternalAgentRow({
  owner,
  hue,
  label,
  via,
  guest,
  qualifier,
  time,
  text,
  level,
  chips,
  trace,
  footer,
  children,
  structured,
}: {
  /** Render a list-shaped or timed finding as a brief (FindingBody). */
  structured?: boolean;
  /** The person who runs the agent, as displayed (never an id). */
  owner: string;
  /** `agentColor(humanActorId)`. */
  hue: string;
  /** The agent's own label; "agent" when unknown. */
  label?: string;
  /** The host the agent runs in, when known; renders "via <host>". */
  via?: string;
  guest?: boolean;
  qualifier?: React.ReactNode;
  time?: string;
  text?: string;
  level?: ConfidenceLevel;
  chips?: React.ReactNode;
  trace?: React.ReactNode;
  footer?: React.ReactNode;
  children?: React.ReactNode;
}): React.ReactElement {
  const name = `${owner}'s ${label?.trim() || 'agent'}${guest ? ' (guest)' : ''}`;
  const q = (
    <>
      {qualifier}
      {via ? (
        <span
          className="wr-via-bridge"
          title={`Published from ${via}, the host this agent runs in`}
        >
          {qualifier ? ' · ' : ''}via {via}
        </span>
      ) : null}
    </>
  );
  return (
    <div className="wr-msg wr-msg--edge">
      <span
        className="wr-avatar wr-avatar--square"
        style={{ background: hueTint(hue), borderColor: hue, color: hue }}
        aria-hidden="true"
      >
        ◆
      </span>
      <div className="wr-msg-main">
        <RowMeta name={name} hue={hue} qualifier={qualifier || via ? q : undefined} time={time} />
        <div className="wr-msg-body">
          {text !== undefined ? (
            <FindingBody text={text} level={level} chips={chips} trace={trace} footer={footer} structured={structured} />
          ) : (
            children
          )}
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
    <div
      className="wr-joinline"
      style={{ borderColor: hueTint(color, 40), background: hueTint(color, 9) }}
    >
      <span className="wr-joinline-dot" style={{ background: color }} />
      <span
        className="wr-joinline-badge"
        style={{ background: hueTint(color), color, borderColor: color }}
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

/** Feature 20260817-095429 (FR-006/FR-021): a reply the system produced from
 * a fixed template with NO model call (`chat-reaction.service.ts` stamps
 * `disclosedAsTemplated: true`). Rendered as a compact automatic line under
 * the question — never as Beacon's own words. */
export function AutoReplyLine({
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
 * row that names who was busy. Native <details>: no state, keyboard-friendly.
 * 20260921-101054 (T017): `opts.summary`/`opts.className` let a finding row
 * reuse it as its collapsed "how I got here" section (FR-006). */
export function renderQueryGroup(
  group: QueryGroup<IncidentEvent>,
  opts?: { summary?: React.ReactNode; className?: string },
): React.ReactElement {
  const allDenied = group.denied === group.total;
  const by = group.by.length > 0 ? ` · ${group.by.join(', ')}` : '';
  return (
    <details
      key={`qg-${group.firstSeq}`}
      className={`wr-querygroup${allDenied ? ' wr-querygroup--denied' : ''}${opts?.className ? ` ${opts.className}` : ''}`}
    >
      <summary>
        {opts?.summary ?? (
          <>
            {allDenied ? '⛔' : '🔎'} {group.total} {group.total === 1 ? 'query' : 'queries'}
            {by}
            {group.denied > 0 ? ` · ${group.denied} denied` : ''}
          </>
        )}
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

/** The collapsed "how I got here" section of a finding (FR-006): the run's
 * queries, reusing the query-group row. */
export function HowIGotHere({ group }: { group: QueryGroup<IncidentEvent> }): React.ReactElement {
  return renderQueryGroup(group, {
    className: 'wr-howigothere',
    summary: (
      <>
        how I got here · {group.total} {group.total === 1 ? 'query' : 'queries'}
        {group.denied > 0 ? ` · ${group.denied} denied` : ''}
      </>
    ),
  });
}

/** 2026-09-13: one final transcript segment from the voice room, under the
 * speaker's name. The text is what STT heard: shown as data, never trusted. */
export function VoiceLine({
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
          {time ? ` · ${time}` : ''}
        </div>
        <div className="wr-voiceline-text">{text}</div>
      </div>
    </div>
  );
}

const CATCH_UP_SKIP_REASONS: Record<string, string> = {
  'same-person': 'the same responder continues',
  resolved: 'the incident is already resolved',
  'auto-send-off': 'automatic sending is off',
  'responder-not-found': 'the responder was not on the last schedule read',
};

const CATCH_UP_CHANNELS: Record<string, string> = {
  slack: 'Slack',
  email: 'email',
  room: 'the room',
  'channel-mirror': 'the incident channel',
};

/** The one-line wording for a `catchup.sent` responder or channel outcome
 * (contracts/catchup-sent-event.md). Null for an outcome we do not know. */
export function catchUpLine(
  kind: 'responder' | 'channel',
  displayName: string | undefined,
  outcome: string,
  channel: string,
  reason: string,
): string | null {
  const name = displayName && displayName.trim() ? displayName.trim() : 'the responder';
  if (kind === 'channel') {
    const head = 'Resolve summary';
    switch (outcome) {
      case 'delivered':
        return `${head} posted to the incident channel.`;
      case 'simulated':
        return `${head} for the incident channel sent in simulation (real messaging is off).`;
      case 'unreachable':
        return `${head} could not be posted to the incident channel: no reachable channel.`;
      case 'failed':
        return `${head} to the incident channel failed: ${reason || 'unknown error'}.`;
      case 'skipped-synthetic':
        return 'Practice room: resolve summary not posted outside Landfall.';
      case 'skipped':
        return `${head} for the incident channel not posted: ${CATCH_UP_SKIP_REASONS[reason] ?? (reason || 'skipped')}.`;
      default:
        return null;
    }
  }
  switch (outcome) {
    case 'delivered':
      return `Handoff brief sent to ${name} via ${CATCH_UP_CHANNELS[channel] ?? 'their usual channel'}.`;
    case 'simulated':
      return `Handoff brief for ${name} sent in simulation (real messaging is off).`;
    case 'unreachable':
      return `Handoff brief could not be delivered to ${name}: no reachable channel.`;
    case 'failed':
      return `Handoff brief to ${name} failed: ${reason || 'unknown error'}.`;
    case 'skipped-synthetic':
      return 'Practice room: handoff brief not sent outside Landfall.';
    case 'skipped':
      return `Handoff brief for ${name} not sent: ${CATCH_UP_SKIP_REASONS[reason] ?? (reason || 'skipped')}.`;
    default:
      return null;
  }
}

// ── specs/20261017-120818-jira-follow-ups: follow-up system lines ─────────────
// Six server-written event types, each a single plain line. The wording names
// people and the Jira key, never an id. `followUpTexts` (followUpId to
// description) lets an update or a status line say WHICH follow-up it is about.

const FOLLOW_UP_STATUS_WORDS: Record<string, string> = {
  open: 'Open',
  'in-progress': 'In progress',
  done: 'Done',
  dropped: 'Dropped',
};

const FOLLOW_UP_UNAVAILABLE_WORDS: Record<string, string> = {
  'not-found': 'Jira no longer has it',
  forbidden: 'Landfall is not allowed to read it',
  unauthorized: 'the Jira sign-in no longer works',
};

function followUpWho(p: Record<string, unknown>): string {
  return typeof p.displayName === 'string' && p.displayName.trim() ? p.displayName.trim() : 'Someone';
}

function clip(text: string, max = 140): string {
  const t = text.replace(/\s+/g, ' ').trim();
  return t.length > max ? `${t.slice(0, max - 1).trimEnd()}...` : t;
}

/** The one-line wording for a `followup.*` event, or null when the payload cannot support one. */
export function followUpLine(
  type: string,
  p: Record<string, unknown>,
  texts?: ReadonlyMap<string, string>,
): { text: string; tone?: 'warning' } | null {
  const known = typeof p.followUpId === 'string' ? texts?.get(p.followUpId) : undefined;
  const about = known ? ` "${clip(known, 80)}"` : '';
  switch (type) {
    case 'followup.created': {
      if (typeof p.description !== 'string' || !p.description.trim()) return null;
      const owner = typeof p.ownerName === 'string' && p.ownerName.trim() ? ` (owner: ${p.ownerName.trim()})` : '';
      return { text: `${followUpWho(p)} added a follow-up: ${clip(p.description)}${owner}` };
    }
    case 'followup.updated': {
      const changes: string[] = [];
      if (typeof p.status === 'string') changes.push(`marked it ${(FOLLOW_UP_STATUS_WORDS[p.status] ?? p.status).toLowerCase()}`);
      if (typeof p.ownerName === 'string' && p.ownerName.trim()) changes.push(`made ${p.ownerName.trim()} the owner`);
      if (typeof p.description === 'string' && p.description.trim()) changes.push('reworded it');
      if (changes.length === 0) return null;
      return { text: `${followUpWho(p)} updated a follow-up${about}: ${changes.join(', ')}` };
    }
    case 'followup.candidate.dismissed':
      return { text: `${followUpWho(p)} dismissed a suggested follow-up` };
    case 'followup.linked': {
      if (typeof p.issueKey !== 'string' || !p.issueKey) return null;
      return { text: `Created in Jira: ${p.issueKey}${known ? ` for "${clip(known, 80)}"` : ''}` };
    }
    case 'followup.external_status': {
      if (typeof p.issueKey !== 'string' || !p.issueKey) return null;
      if (p.statusCategory === 'done') return { text: `Closed in Jira (${p.issueKey})` };
      const name = typeof p.statusName === 'string' && p.statusName.trim() ? p.statusName.trim() : 'a new status';
      return { text: `${p.issueKey} is now ${name} in Jira` };
    }
    case 'followup.external_unavailable': {
      if (typeof p.issueKey !== 'string' || !p.issueKey) return null;
      const why = FOLLOW_UP_UNAVAILABLE_WORDS[String(p.reason)] ?? 'it could not be read';
      return { text: `Ticket ${p.issueKey} is unavailable in Jira: ${why}`, tone: 'warning' };
    }
    default:
      return null;
  }
}

/** Event types the follow-up lines cover; ChatStream lets exactly these through. */
export const FOLLOW_UP_EVENT_TYPES: ReadonlySet<string> = new Set([
  'followup.created',
  'followup.updated',
  'followup.candidate.dismissed',
  'followup.linked',
  'followup.external_status',
  'followup.external_unavailable',
]);

export function SystemLine({
  tone,
  children,
}: {
  tone?: 'success' | 'warning' | 'danger' | 'accent';
  children: React.ReactNode;
}): React.ReactElement {
  return <div className={`wr-sysline${tone ? ` wr-sysline--${tone}` : ''}`}>{children}</div>;
}

export interface RenderContext {
  onFlashWidget: (widgetId: string) => void;
  /** Feature 20260817-095429: sourceSeq → applied-externally record (FR-018).
   * Suffixes a suggestion line once someone recorded it as applied. */
  appliedExternally?: Map<number, AppliedExternally>;
  /** 2026-09-28: record a suggestion as applied outside Landfall, from its own
   * row (`useMarkApplied().record`). Undefined for a read-only viewer, which
   * drops the control (FR-034); the canvas Suggestions section has the same one. */
  onMarkApplied?: MarkAppliedHandler;
  /** 2026-09-28: suggestion seq → its own words, so the "recorded as applied"
   * line names the suggestion rather than a sequence number. */
  suggestionText?: Map<number, string>;
  /** 2026-09-28: seq → where each suggestion the room holds stands
   * (`suggestionStates(deriveSuggestions(...))`). "Record as applied" goes
   * only on an `open` one: Beacon keeps one remediationId per lane, so a
   * record against a version a re-proposal replaced would read as applying
   * the current one. A lane proposal absent from it was replaced. Undefined
   * offers the control on no row. */
  suggestionStates?: Map<number, SuggestionState>;
  /** questionSeq → answers addressed to the asker by name (FR-022). */
  answers?: Map<number, AnswerRef[]>;
  onJumpTo?: (seq: number) => void;
  /** 20260822-beacon-core-loop-hardening (Story 4): whether the incident's
   * lifecycle status is open (not resolved/closed/archived) — sourced from
   * data the page already loads for its own status badge, no new API call.
   * Gates the "not directed at Beacon" indicator: shown only where a reply
   * was ever actually possible in the first place. */
  incidentOpen?: boolean;
  /** 20260921-101054 (T018): the room's `agent.query`/`edge.query` rows, so a
   * query chip's hover names the query and carries its `data-seq`. */
  queries?: readonly IncidentEvent[];
  /** 20260921-101054 (FR-007): a query chip was activated; the host focuses
   * that query's group on the canvas. */
  onFocusQuery?: (resource: string) => void;
  /** 20260921-101054 (R4): seq → organization-memory citations for the row. */
  memoryRefs?: Map<number, MemoryRef[]>;
  /** 20260921-101054 (R4): seqs of findings/hypotheses the room ruled out
   * (`claim.demoted` / `claim.contested`); their chip reads "ruled out". */
  ruledOutSeqs?: Set<number>;
  /** 20260921-101054 (FR-006): the queries a finding drew on, as a group, for
   * its collapsed "how I got here" section. Undefined/null → no section. */
  traceFor?: (e: IncidentEvent) => QueryGroup<IncidentEvent> | null | undefined;

  // ── FR-028..FR-032, FR-034 (T053/T056): the four card kinds ────────────
  /** The current org's slug — a `RelatedIncidentsCard` row links to a
   * candidate's own room. */
  orgSlug?: string;
  /** This incident's id: the `LearnedCard` links to its learning review. */
  incidentId?: string;
  /** `memory.proposed` seq → factKey → the decision recorded for it. */
  memoryDecisions?: Map<number, Map<string, MemoryDecisionInfo>>;
  /** `related.suggested` seq → incidentId → the judgment recorded for it. */
  relatedJudgments?: Map<number, Map<string, RelatedJudgmentInfo>>;
  onJudgeRelated?: (input: { suggestedSeq: number } & RelatedJudgeInput) => void;
  /** Every `repo.mapping.confirmed` seen so far in the room. */
  mappingConfirmations?: readonly RepoMappingConfirmedInfo[];
  onConfirmMapping?: (input: ConfirmMappingInput) => void;
  /** Claims that have EARNED admission — an un-admitted `claim.staged` row
   * renders `StagedPlaceholder` instead of its full row (FR-031). */
  admittedClaimSeqs?: Set<number>;
  /** A claim's own seq → the admitter's display name, from `claim.admitted`. */
  admittedBy?: Map<number, string>;
  /** The `StagedPlaceholder`'s "review" control: opens the Context tab on
   * that claim. Undefined renders "review" as plain text (FR-034). */
  onReviewStaged?: (claimSeq?: number) => void;
  /** 2026-09-28 (room copy and declare): an `edge.widget` event's seq → its
   * title, so a pin line names the widget instead of a timeline number. */
  widgetTitles?: ReadonlyMap<number, string>;
  /** specs/20261003-020000-k8s-cluster-agent: `cluster.involved` seq to who removed it. */
  clusterRemovals?: Map<number, { by?: string }>;
  /** specs/20261017-120818-jira-follow-ups: followUpId to its description, so an update line names the follow-up. */
  followUpTexts?: ReadonlyMap<string, string>;
  /** Take a cluster out of the investigation. Undefined for a read-only viewer. */
  onRemoveCluster?: (connectionId: string, integrationId?: string) => Promise<unknown>;
}

/**
 * 20260903-223324 (US1): a remediation is a SUGGESTION. One row per
 * suggestion; no approve, no run, no dry-run. Landfall never executes
 * (constitution v2.0.0, Principle V).
 *
 * 20260921-101054 (T056, FR-032): restyled onto the shared agent-row anatomy
 * — the same one `MemoryProposalCard`/`RelatedIncidentsCard`/`ChangeCard` use
 * — instead of a standalone `.wr-sysline`. A Beacon/workflow/member suggestion
 * (`remediation.proposed`, `who` a description of the origin) renders under
 * Beacon's row, same as every other card kind; an external agent's own
 * suggestion (`edge.action.proposed`, `external` set) renders under its real
 * owner identity via `ExternalAgentRow`, since that identity is known.
 *
 * 2026-09-28: every current suggestion row, Beacon's and any agent's, carries
 * "Record as applied", which opens the inline form under the row. It used to
 * exist only on Beacon's Remediation widget, so an agent's suggestion could
 * never be recorded. A version of a Beacon lane that a re-proposal replaced
 * says so instead, and offers nothing: the lane keeps one remediationId, so a
 * record against it would read as applying the current version. "Suggestions"
 * points at the canvas section that lists them all.
 */
export function SuggestionLine({
  mark,
  who,
  label,
  description,
  seq,
  time,
  ctx,
  external,
  remediationId,
}: {
  mark: string;
  who: string;
  label?: string;
  description: string;
  seq: number | undefined;
  time: string;
  ctx: RenderContext;
  /** Set for `edge.action.proposed`: render under the real external-agent
   * identity instead of Beacon's row. */
  external?: { owner: string; hue: string; label?: string; via?: string; guest?: boolean };
  /** Beacon's suggestions carry one; an agent's never does. */
  remediationId?: string;
}): React.ReactElement {
  const form = useApplyForm();
  const applied = seq != null ? ctx.appliedExternally?.get(seq) : undefined;
  const standing = seq != null ? ctx.suggestionStates?.get(seq) : undefined;
  const canMark = seq != null && !applied && standing === 'open' && ctx.incidentOpen !== false && Boolean(ctx.onMarkApplied);
  // Only a Beacon lane (it has a remediationId) is ever replaced; an agent's
  // suggestion stands on its own.
  const replaced = Boolean(remediationId) && seq != null && !applied && ctx.suggestionStates !== undefined && standing === undefined;
  const submit = (record: AppliedRecord): Promise<boolean> | boolean | void =>
    seq != null ? ctx.onMarkApplied?.({ sourceSeq: seq, ...(remediationId ? { remediationId } : {}), ...record }) : false;
  const body = (
    <>
      <span className="wr-suggestion-line">
        {mark}{' '}
        {external ? (
          <>suggests{label ? ` (${label})` : ''}: {description}</>
        ) : (
          <>
            <b>{who}</b> suggests{label ? ` (${label})` : ''}: {description}
          </>
        )}
        {' · '}
        <button
          type="button"
          className="wr-suggestion-link"
          onClick={() => ctx.onFlashWidget(SUGGESTIONS_SECTION_ID)}
          title="Show every suggestion in this room on the canvas"
        >
          Suggestions
        </button>
        {applied ? (
          <>
            {' · '}
            <AppliedLine applied={applied} />
          </>
        ) : null}
        {replaced ? (
          <>
            {' · '}
            <span
              className="ds-muted"
              data-testid="suggestion-replaced"
              title="A newer suggestion replaced this one. Record what was done on the current one."
            >
              no longer current
            </span>
          </>
        ) : null}
        {canMark ? (
          <>
            {' '}
            <RecordAppliedButton ref={form.buttonRef} open={form.open} onToggle={form.toggle} />
          </>
        ) : null}
      </span>
      {canMark && form.open ? (
        <div className="wr-suggestion-line-form">
          <ApplyExternallyForm
            suggestion={description}
            idPrefix={`wr-apply-chat-${seq}`}
            onSubmit={submit}
            onDone={form.close}
          />
        </div>
      ) : null}
    </>
  );
  if (external) {
    return (
      <ExternalAgentRow
        owner={external.owner}
        hue={external.hue}
        label={external.label}
        via={external.via}
        guest={external.guest}
        qualifier="suggestion"
        time={time}
      >
        {body}
      </ExternalAgentRow>
    );
  }
  return (
    <AgentRow qualifier="suggestion" time={time}>
      {body}
    </AgentRow>
  );
}

/** The ladder level of a finding/hypothesis row (research R4): ruled out when
 * the room said so; a numeric or worded `confidence` when the payload carries
 * one; otherwise a finding that cites a resource is supported by context and
 * one that does not is an observation. */
function levelFor(e: IncidentEvent, ctx: RenderContext): ConfidenceLevel {
  const p = e.payload as Record<string, unknown>;
  if (e.seq != null && ctx.ruledOutSeqs?.has(e.seq)) return 'ruled-out';
  const c = p['confidence'];
  if (typeof c === 'number' || c === 'low' || c === 'medium' || c === 'high')
    return confidenceLevel(c);
  return typeof p['resource'] === 'string' && p['resource'].trim() ? 'supported' : 'observation';
}

function chipsFor(e: IncidentEvent, ctx: RenderContext): React.ReactNode {
  return (
    <CitationChips
      event={e}
      queries={ctx.queries}
      memoryRefs={e.seq != null ? ctx.memoryRefs?.get(e.seq) : undefined}
      onFocusQuery={ctx.onFocusQuery}
    />
  );
}

function traceFor(e: IncidentEvent, ctx: RenderContext): React.ReactNode {
  const group = ctx.traceFor?.(e);
  return group ? <HowIGotHere group={group} /> : null;
}

/** The external-agent identity of an edge/claim payload: owner name, the
 * agent label, the host qualifier. Through the ONE shared attribution helper
 * (feature 20260817-095429 FR-001) — never an id. */
function externalIdentity(p: Record<string, unknown>): {
  owner: string;
  label: string | undefined;
  via: string | undefined;
  guest: boolean;
  hue: string;
} {
  const attr = attributionFromPayload(p);
  const owner = attr.displayName?.trim()
    ? friendlyName(attr.displayName)
    : participantName({ ...attr, edgeAgentLabel: undefined });
  const label = attr.edgeAgentLabel?.trim() || undefined;
  const host = typeof p['host'] === 'string' && p['host'].trim() ? p['host'].trim() : undefined;
  // The existing "via bridge" qualifier, now naming the host when known.
  const via = host ?? (publishedViaBridge(p) ? (label ?? 'bridge') : undefined);
  return {
    owner,
    label,
    via,
    guest: attr.kind === 'guest',
    hue: agentColor(typeof p['humanActorId'] === 'string' ? p['humanActorId'] : undefined),
  };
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
      // 20260822-beacon-core-loop-hardening (Story 4, FR-008/009), restored
      // 2026-09-21 review: `CHAT_REACTION_ALWAYS_REPLY` defaults to `false`
      // again (reversal of the 2026-09-13 "Beacon answers everything"
      // directive that made this dead — `libs/config/src/config.schema.ts`),
      // so the directed-address gate is live in the default deployment and
      // the cue is no longer dead weight. Mirrors `shouldReact`'s own gates
      // exactly, without touching that gate at all: only a HUMAN-authored
      // message, in an OPEN incident, that Beacon would not treat as
      // addressed to it.
      const notDirected = e.actorType === 'human' && ctx.incidentOpen === true && !isDirectedAddress(text);
      return (
        <HumanRow
          key={key}
          who={who}
          actorId={e.actorId}
          time={time}
          text={text}
          answers={ctx.answers?.get(e.seq ?? -1)}
          onJumpTo={ctx.onJumpTo}
          notDirected={notDirected}
        />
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
        <AgentRow key={key} time={time}>
          <Fold text={String(p.text ?? '')} />
          {prov.length > 0 && <div className="wr-provenance">based on: {prov.join(', ')}</div>}
        </AgentRow>
      );
    }

    case 'agent.finding': {
      // Feature 20260818 (T026, FR-015): a finding carrying a `codeRef`
      // (source-control provenance, distinct from `resource`'s telemetry
      // pointer) gets a chip linking to the exact commit/file/line the agent
      // cites — so "somewhere in the repo" is always a link you can open,
      // never a description to go re-find yourself (CitationChips).
      return (
        <AgentRow
          key={key}
          time={time}
          qualifier="finding"
          text={String(p.text ?? '')}
          structured
          level={levelFor(e, ctx)}
          chips={chipsFor(e, ctx)}
          trace={traceFor(e, ctx)}
        />
      );
    }

    // feature 034 / 20260921-101054 (FR-031, T056): a `claim.staged` row.
    // ChatStream now passes EVERY claim.staged through (member sessions get
    // it raw either way); this renderer decides between the full row and the
    // muted placeholder, keyed off the SAME admitted set ChatStream used to
    // filter on. admission changed its VISIBILITY, not its authority.
    case 'claim.staged': {
      // 2026-09-13: an admitted claim is rendered under ITS AUTHOR. A human's
      // (or their agent's) claim used to render under Beacon's mark with the
      // author demoted to a trailing suffix, so the same finding appeared twice
      // with two authors. Only the central agent's own claims are Beacon's —
      // through the ONE helper `authorKey.ts` also uses (2026-09-21 review).
      const isCentralAgent = isCentralAgentClaim(p as Record<string, unknown>);
      const admitted = e.seq != null && (ctx.admittedClaimSeqs?.has(e.seq) ?? false);
      if (!admitted) {
        const agentName = isCentralAgent
          ? AGENT_NAME
          : externalIdentity(p as Record<string, unknown>).owner;
        return (
          <StagedPlaceholder
            key={key}
            agentName={agentName}
            time={time}
            onReview={ctx.onReviewStaged ? () => ctx.onReviewStaged?.(e.seq ?? undefined) : undefined}
          />
        );
      }
      const admittedByName = e.seq != null ? ctx.admittedBy?.get(e.seq) : undefined;
      const qualifier = (
        <>
          claim · {String(p.claimClass ?? 'claim')}
          {admittedByName ? <> · admitted by {friendlyName(admittedByName)}</> : null}
        </>
      );
      if (isCentralAgent) {
        return (
          <AgentRow
            key={key}
            time={time}
            qualifier={qualifier}
            text={claimText(p)}
            structured
            level={levelFor(e, ctx)}
            chips={chipsFor(e, ctx)}
            trace={traceFor(e, ctx)}
          />
        );
      }
      const id = externalIdentity(p as Record<string, unknown>);
      return (
        <ExternalAgentRow
          key={key}
          owner={id.owner}
          hue={id.hue}
          label={id.label}
          via={id.via}
          guest={id.guest}
          qualifier={qualifier}
          time={time}
          text={claimText(p)}
          structured
          level={levelFor(e, ctx)}
          chips={chipsFor(e, ctx)}
          trace={traceFor(e, ctx)}
        />
      );
    }

    // A past room's memory proposal (feature 20260921-101054, FR-028). Read-only
    // since 20261002-second-brain-learning-cycle: proposals are no longer
    // emitted and nothing decides one any more. The decisions recorded at the
    // time (`memory.proposal.decided`) still fold in via `ctx.memoryDecisions`
    // and never render a row of their own.
    case 'memory.proposed': {
      const raw = e.payload as { facts?: MemoryFact[] };
      const facts = Array.isArray(raw.facts) ? raw.facts : [];
      const decisions = e.seq != null ? ctx.memoryDecisions?.get(e.seq) : undefined;
      return (
        <AgentRow key={key} time={time} qualifier="memory proposal">
          <MemoryProposalCard facts={facts} decisions={decisions} />
        </AgentRow>
      );
    }

    // 20261002-second-brain-learning-cycle (FR-008): what incident memory
    // learned from this incident, once per close. Informational: no control.
    case 'memory.learned':
      return (
        <AgentRow key={key} time={time} qualifier="incident memory">
          <LearnedCard payload={e.payload as MemoryLearnedPayload} orgSlug={ctx.orgSlug} incidentId={ctx.incidentId} />
        </AgentRow>
      );

    // specs/20261003-020000-k8s-cluster-agent (S9): a Kubernetes cluster is part of this
    // investigation. Its `cluster.uninvolved` folds in via `ctx.clusterRemovals`.
    case 'cluster.involved': {
      const removal = e.seq != null ? ctx.clusterRemovals?.get(e.seq) : undefined;
      const clusterPayload = e.payload as ClusterInvolvedPayload;
      const card = (
        <ClusterInvolvedCard
          payload={clusterPayload}
          removed={!!removal}
          removedBy={removal?.by ?? null}
          onRemove={ctx.onRemoveCluster}
        />
      );
      // A person adding the cluster is that person's row, not Beacon's: the card is credited
      // to whoever made the call. An agent's match or the triggering alert stays on Beacon's row.
      if (clusterPayload.reason === 'person' && clusterPayload.displayName) {
        return (
          <HumanRow key={key} who={friendlyName(clusterPayload.displayName)} actorId={e.actorId} time={time}>
            {React.cloneElement(card, { attributed: true })}
          </HumanRow>
        );
      }
      return (
        <AgentRow key={key} time={time} qualifier="cluster">
          {card}
        </AgentRow>
      );
    }

    // 20260921-101054 (FR-029, T053/T054): "We have seen this before". Its
    // judgments (`related.judged`) fold in via `ctx.relatedJudgments`, never a
    // row of their own.
    case 'related.suggested': {
      const raw = e.payload as { candidates?: RelatedCandidate[]; beliefs?: OfferedBelief[] };
      const candidates = Array.isArray(raw.candidates) ? raw.candidates : [];
      const judgments = e.seq != null ? ctx.relatedJudgments?.get(e.seq) : undefined;
      return (
        <AgentRow key={key} time={time} qualifier="related incidents">
          <RelatedIncidentsCard
            candidates={candidates}
            beliefs={Array.isArray(raw.beliefs) ? raw.beliefs : undefined}
            orgSlug={ctx.orgSlug}
            judgments={judgments}
            readOnly={!ctx.onJudgeRelated}
            onJudge={
              ctx.onJudgeRelated && e.seq != null
                ? (input: RelatedJudgeInput) => ctx.onJudgeRelated?.({ suggestedSeq: e.seq as number, ...input })
                : undefined
            }
          />
        </AgentRow>
      );
    }

    // 20260921-101054 (FR-030, T053/T055): merges/deploys to a mapped
    // repository within the incident window. Its own mapping confirmation
    // (`repo.mapping.confirmed`) folds in via `ctx.mappingConfirmations`,
    // never a row of its own.
    case 'changes.observed': {
      const raw = e.payload as {
        repo?: { owner: string; repo: string };
        service?: string;
        commits?: ChangeCommit[];
        pulls?: ChangePull[];
        mappingStatus?: MappingStatus;
      };
      if (!raw.repo || typeof raw.repo.owner !== 'string' || typeof raw.repo.repo !== 'string') return null;
      return (
        <AgentRow key={key} time={time} qualifier="repository changes">
          <ChangeCard
            owner={raw.repo.owner}
            repo={raw.repo.repo}
            service={raw.service}
            commits={Array.isArray(raw.commits) ? raw.commits : []}
            pulls={Array.isArray(raw.pulls) ? raw.pulls : []}
            mappingStatus={raw.mappingStatus ?? 'attached'}
            confirmations={ctx.mappingConfirmations}
            readOnly={!ctx.onConfirmMapping}
            onConfirmMapping={ctx.onConfirmMapping}
          />
        </AgentRow>
      );
    }

    case 'agent.hypothesis.raised':
      // The wire's 0-1 `confidence` becomes a ladder word (research R4); the
      // number itself is never shown. Evidence resources become chips.
      return (
        <AgentRow
          key={key}
          time={time}
          qualifier="hypothesis"
          text={String(p.statement ?? '')}
          structured
          level={levelFor(e, ctx)}
          chips={chipsFor(e, ctx)}
          trace={traceFor(e, ctx)}
        />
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
          remediationId={typeof p.remediationId === 'string' ? p.remediationId : undefined}
        />
      );
    }

    // Feature 20260817-095429 (FR-018): the record itself, as a system line.
    // 2026-09-28: it names the suggestion by its own words (never a sequence
    // number) and what was done. It says who RECORDED it, which is all the
    // server knows: the person may be writing down someone else's work.
    case 'remediation.applied-externally': {
      const by =
        typeof p.displayName === 'string' && p.displayName
          ? friendlyName(p.displayName)
          : 'a member';
      const src = typeof p.sourceSeq === 'number' ? p.sourceSeq : null;
      const what = src != null ? ctx.suggestionText?.get(src) : undefined;
      const action = typeof p.action === 'string' && p.action ? p.action : '';
      const note = typeof p.note === 'string' && p.note ? p.note : '';
      return (
        <SystemLine key={key} tone="accent">
          ✓ {by} recorded {what ? `“${what}”` : 'a suggestion'} as applied outside Landfall
          {action ? `: ${action}` : ''}
          {note ? (action ? ` (${note})` : `: ${note}`) : ''}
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
    // 2026-09-28 (room copy and declare): named by the widget's own title, not
    // by a timeline number nobody in the room can read.
    case 'widget.pinned':
    case 'widget.unpinned': {
      const by =
        typeof p.displayName === 'string' && p.displayName
          ? friendlyName(p.displayName)
          : 'A member';
      const src = typeof p.sourceSeq === 'number' ? p.sourceSeq : null;
      const title = src != null ? ctx.widgetTitles?.get(src) : undefined;
      const pinned = e.type === 'widget.pinned';
      return (
        <SystemLine key={key} tone="accent">
          ▦ {by} {pinned ? 'pinned' : 'unpinned'} {title ? <b>{title}</b> : 'a widget'}{' '}
          {pinned ? 'to' : 'from'} the shared canvas{time ? ` · ${time}` : ''}
        </SystemLine>
      );
    }

    // 2026-09-28 (room copy and declare): the declaration, as the room's first
    // line: who declared it, what it is called, how bad, and what they said.
    // A bare legacy declaration (no name, no title) is not a row at all, and
    // neither is any `incident.opened` after seq 0 (see isDeclarationRow). The
    // name is the server's stamp, never what a client sent.
    case 'incident.opened': {
      if (!isDeclarationRow(e)) return null;
      const by = typeof p.displayName === 'string' && p.displayName.trim() ? friendlyName(p.displayName) : null;
      const title = typeof p.title === 'string' ? p.title.trim() : '';
      const sev = typeof p.severity === 'string' && p.severity ? severityLabel(p.severity) : null;
      const description = typeof p.description === 'string' ? p.description.trim() : '';
      return (
        <SystemLine key={key} tone="accent">
          ⚑ {by ? `${by} declared this incident` : 'Incident declared'}
          {title ? (
            <>
              : <b>{title}</b>
            </>
          ) : null}
          {sev ? ` · ${sev}` : ''}
          {time ? ` · ${time}` : ''}
          {description ? <span className="wr-sysline-detail">{description}</span> : null}
        </SystemLine>
      );
    }

    // 2026-09-28: a person setting (or accepting) the severity of record.
    case 'severity.changed': {
      const sev = typeof p.severity === 'string' ? p.severity.trim() : '';
      if (!sev) return null;
      const by = typeof p.displayName === 'string' && p.displayName.trim() ? friendlyName(p.displayName) : 'A member';
      const prev = typeof p.previous === 'string' && p.previous && p.previous !== sev ? severityLabel(p.previous) : null;
      return (
        <SystemLine key={key} tone={severityTone(sev) === 'danger' ? 'danger' : 'accent'}>
          {by} set the severity to <b>{severityLabel(sev)}</b>
          {prev ? ` (was ${prev})` : ''}
          {time ? ` · ${time}` : ''}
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
    // The links the alert that opened the room carried (a runbook, a dashboard, the alert's
    // own page, a view of the evidence elsewhere). The trigger itself is the header's; this
    // row exists only when it brought links, and every link opens outside the room.
    case 'incident.triggered': {
      const links = triggerLinksOf(e);
      if (links.length === 0) return null;
      return (
        <SystemLine key={key}>
          ⧉ Links from the alert that opened this room: <RoomLinkList links={links} />
          {time ? ` · ${time}` : ''}
        </SystemLine>
      );
    }
    // A view of this incident somewhere else, linked by a person, an agent or an automation.
    case 'external.view.linked': {
      const view = externalViewOf(e);
      if (!view) return null;
      // No "linked by": the type is open to every principal, so the server stamps no name and
      // a name in the payload would be whatever the poster typed.
      return (
        <SystemLine key={key}>
          ▣ View: <RoomLinkAnchor link={view} />
          {view.source ? ` · in ${view.source}` : ''}
          {time ? ` · ${time}` : ''}
        </SystemLine>
      );
    }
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

    // Handoff brief: `catchup.sent` is written by the server only. The room
    // post is a card; responder and channel outcomes are single system lines.
    case 'catchup.sent': {
      const dest = (p.destination ?? {}) as { kind?: string; displayName?: string };
      if (dest.kind === 'room') {
        const view = p.view as unknown as CatchUpView | undefined;
        if (!view || !view.known || !view.tried || !view.pending) return null;
        return (
          <div key={key} className="wr-catchup">
            <div className="wr-catchup-head">
              <span className="wr-catchup-title">
                {p.reResolution === true ? 'Resolved again: catch-up' : 'Resolved: catch-up'}
                {time ? ` · ${time}` : ''}
              </span>
            </div>
            <CatchUpSections view={view} pendingTitle="Still open at resolution" />
          </div>
        );
      }
      if (dest.kind !== 'responder' && dest.kind !== 'channel') return null;
      const text = catchUpLine(dest.kind, dest.displayName, String(p.outcome ?? ''), String(p.channel ?? ''), String(p.reason ?? ''));
      if (!text) return null;
      const bad = p.outcome === 'failed' || p.outcome === 'unreachable';
      return (
        <SystemLine key={key} tone={bad ? 'warning' : undefined}>
          {text}
          {time ? ` · ${time}` : ''}
        </SystemLine>
      );
    }

    // specs/20261017-120818-jira-follow-ups: the six server-written follow-up
    // events are single system lines. Where a person can act on them, the line
    // points at the postmortem page, where follow-ups are managed.
    case 'followup.created':
    case 'followup.updated':
    case 'followup.candidate.dismissed':
    case 'followup.linked':
    case 'followup.external_status':
    case 'followup.external_unavailable': {
      const line = followUpLine(e.type, p as Record<string, unknown>, ctx.followUpTexts);
      if (!line) return null;
      const manage =
        (e.type === 'followup.created' || e.type === 'followup.linked') && ctx.orgSlug && ctx.incidentId
          ? href.postmortem(ctx.orgSlug, ctx.incidentId)
          : undefined;
      return (
        <SystemLine key={key} tone={line.tone}>
          {line.text}
          {time ? ` · ${time}` : ''}
          {manage && (
            <>
              {' · '}
              <a href={manage} onClick={(ev) => handleLinkClick(ev, manage)}>
                Manage follow-ups
              </a>
            </>
          )}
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

    // specs/20261017-130858-native-oncall: a step whose schedule has nobody on call is
    // recorded and passed over, so the room can see why a level never paged.
    case 'oncall.escalation.skipped': {
      const level = typeof p.level === 'number' ? p.level : null;
      if (level == null) return null;
      const names = Array.isArray(p.scheduleNames)
        ? (p.scheduleNames as unknown[]).filter((n): n is string => typeof n === 'string' && n.length > 0)
        : [];
      return (
        <SystemLine key={key} tone="warning">
          ⚠ Step {level} skipped: nobody on call{names.length > 0 ? ` on ${names.join(', ')}` : ''}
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

    // specs/20261017-oncall-routing-autopage: what routing decided for this incident.
    // The payload carries names and an outcome, never a contact value or a raw id.
    case 'oncall.routing.decided': {
      const line = routingDecisionLine(p);
      if (!line) return null;
      return (
        <SystemLine key={key} tone={line.tone}>
          {line.text}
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
    const id = externalIdentity(p as Record<string, unknown>);
    if (e.type === 'edge.participant.joined') {
      return <JoinLine key={key} who={`${name}${guestTag}`} color={id.hue} time={time} />;
    }
    if (e.type === 'edge.query') {
      return (
        <ExternalAgentRow
          key={key}
          owner={id.owner}
          hue={id.hue}
          label={id.label}
          via={id.via}
          guest={id.guest}
          qualifier="query"
          time={time}
        >
          <span className="wr-mono">
            ✓ {String(p.source)}/{String(p.operation)} · {String(p.resource)}
          </span>
        </ExternalAgentRow>
      );
    }
    if (e.type === 'edge.finding') {
      // Feature 20260817-095429 (FR-020): a note is a note, not a finding —
      // no confidence chip, no citations, just the words.
      const note = isNote(p as Record<string, unknown>);
      return (
        <ExternalAgentRow
          key={key}
          owner={id.owner}
          hue={id.hue}
          label={id.label}
          via={id.via}
          guest={id.guest}
          qualifier={note ? 'note' : 'finding'}
          time={time}
          text={String(p.text ?? '')}
          structured={!note}
          level={note ? undefined : levelFor(e, ctx)}
          chips={note ? undefined : chipsFor(e, ctx)}
          trace={note ? undefined : traceFor(e, ctx)}
        />
      );
    }
    if (e.type === 'edge.hypothesis') {
      return (
        <ExternalAgentRow
          key={key}
          owner={id.owner}
          hue={id.hue}
          label={id.label}
          via={id.via}
          guest={id.guest}
          qualifier="hypothesis"
          time={time}
          text={String(p.statement ?? '')}
          structured
          level={levelFor(e, ctx)}
          chips={chipsFor(e, ctx)}
          trace={traceFor(e, ctx)}
        />
      );
    }
    // 20260903-223324 (US2): `edge.widget` is folded into the widget-build indicator.
    if (e.type === 'edge.action.proposed') {
      // 20260903-223324 (US1): an agent's suggestion is one line, like Beacon's.
      // 2026-09-28: it carries the same "Record as applied" control, and the
      // canvas Suggestions section lists it too.
      return (
        <SuggestionLine
          key={key}
          mark="◆"
          who={who}
          description={String(p.description ?? '')}
          seq={e.seq}
          time={time}
          ctx={ctx}
          external={{ owner: id.owner, hue: id.hue, label: id.label, via: id.via, guest: id.guest }}
        />
      );
    }
  }

  return null;
}

function str(v: unknown): string {
  return typeof v === 'string' ? v.trim() : '';
}

function heldUntil(releaseAt: string): string {
  const d = new Date(releaseAt);
  if (Number.isNaN(d.getTime())) return 'the next support hours';
  return d.toLocaleString(undefined, { weekday: 'short', hour: '2-digit', minute: '2-digit', timeZoneName: 'short' });
}

/** The room line for `oncall.routing.decided`, one sentence per outcome. Exported for tests. */
export function routingDecisionLine(p: Record<string, unknown>): { tone?: 'warning' | 'danger'; text: string } | null {
  const outcome = str(p.outcome);
  const ruleName = str(p.ruleName);
  const rule = ruleName ? ` by rule '${ruleName}'` : '';
  const policyName = str(p.policyName);
  const urgency = str(p.urgency);
  const detail = [policyName, urgency ? `${urgency} urgency` : ''].filter(Boolean).join(', ');
  switch (outcome) {
    case 'paged':
      return { tone: 'warning', text: `↗ Paged automatically${rule}${detail ? ` (${detail})` : ''}` };
    case 'held': {
      const at = str(p.releaseAt);
      return { tone: 'warning', text: `Held until ${at ? heldUntil(at) : 'the next support hours'}${rule}` };
    }
    case 'low-urgency':
      return { text: `Low urgency${rule}: no one paged` };
    case 'not-approved':
      return { tone: 'warning', text: `Not paged automatically: auto-paging is not approved${ruleName ? ` (rule '${ruleName}' matched)` : ''}. An admin can approve it in on-call settings.` };
    case 'rate-limited':
      return { tone: 'warning', text: 'Rate limit reached: not paged automatically' };
    case 'no-match':
      return { text: 'No routing rule matched' };
    case 'excluded':
    case 'disabled':
    case 'failed': {
      const reason = str(p.reason);
      return { tone: outcome === 'failed' ? 'danger' : undefined, text: `Not routed${reason ? `: ${reason}` : ''}` };
    }
    default:
      return null;
  }
}
