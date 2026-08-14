// postmortem.ts — the postmortem draft PROJECTION (feature 008). Pure + total: a
// fold of the incident timeline into a structured, attributed draft. Deterministic
// (same events → same draft), reconstructable (IV), and it never fabricates content
// when data is absent. Reads the vocabularies of 004 (findings/hypotheses), 005
// (agent.widget.*), 006 (edge.*), and 007 (remediation.*).

import { buildConsideredNotAdmitted, buildWrongContextSummary, isClaimEvent, isVettingEvent, projectClaims, projectVetting } from '@landfall/vetting';
// feature 113: reuse @landfall/artifacts' existing projection verbatim rather
// than re-deriving a second one — same cross-lib-reuse pattern as the
// @landfall/vetting import above.
import { projectArtifacts, type ArtifactView } from '@landfall/artifacts';
import {
  SCRIBE_EVENT_TYPES,
  type Hypothesis,
  type OnCallSection,
  type ParticipantSection,
  type PostmortemDraft,
  type RemediationLedgerEntry,
  type ScribeEvent,
  type TimelineEntry,
  type VoiceSpeakerRollup,
  type VoiceSummarySection,
  type WidgetEntry,
  type ConsideredNotAdmittedSection,
  type WrongContextSection,
} from './types';

function s(v: unknown): string { return v == null ? '' : String(v); }

/** Build the current postmortem draft from an incident's timeline events. */
export function buildPostmortem(incidentId: string, events: ScribeEvent[]): PostmortemDraft {
  const hypotheses: Hypothesis[] = [];
  const timeline: TimelineEntry[] = [];
  const widgets = new Map<string, WidgetEntry>();
  const participants = new Map<string, ParticipantSection>();
  const remediations = new Map<string, RemediationLedgerEntry>();
  const voiceSegments: Array<{ speaker: string; startMs: number; endMs: number; text: string; lang: string }> = [];
  // feature 029: detect whether any wrong-context vetting events exist so the
  // wrong-context section is folded in ONLY when there was vetting activity
  // (mirrors the optional `voice?` section). The section itself is projected by
  // @landfall/vetting from the full timeline (needed to resolve each poster).
  let hasVetting = false;
  let hasClaims = false;
  // feature 028: fold the on-call roster + paging/channel-mirror ledger so the
  // postmortem records who was paged and who engaged. Latest resolution wins.
  let onCallLatest: { outcome: string; responders: Array<{ responderId: string; displayName: string; role: string; email?: string; slackHandle?: string }> } | undefined;
  const pagedResponderIds = new Set<string>();
  let channelMirroredCount = 0;
  let onCallChannelRef: string | undefined;

  // The central diagnosis agent is a participant too (022): its findings and
  // hypotheses get a section exactly like every edge participant's, so the
  // postmortem's participant summary covers ALL investigators — human or agent.
  const AGENT_KEY = 'diagnosis-agent::';
  const agentSection = (): ParticipantSection => {
    const cur = participants.get(AGENT_KEY) ?? {
      humanActorId: 'diagnosis-agent',
      edgeAgentLabel: 'Diagnosis Agent',
      displayName: 'Diagnosis Agent',
      kind: 'agent' as const,
      contributions: 0,
      items: [],
    };
    participants.set(AGENT_KEY, cur);
    return cur;
  };

  for (const e of events) {
    const p = e.payload ?? {};
    const at = e.occurredAt;
    switch (e.type) {
      case 'agent.finding': {
        const sec = agentSection();
        sec.contributions += 1;
        sec.items.push(`finding: ${s(p.text)}`);
        timeline.push({ seq: e.seq, at, kind: 'finding', text: s(p.text), actor: 'diagnosis-agent' });
        break;
      }
      case 'agent.hypothesis.raised': {
        const h: Hypothesis = {
          statement: s(p.statement),
          confidence: typeof p.confidence === 'number' ? p.confidence : undefined,
          // #1301: carry #1032's self-flag through instead of dropping it.
          ...(p.unsupported === true ? { unsupported: true } : {}),
          ...(Array.isArray(p.evidenceDenied)
            ? { evidenceDenied: (p.evidenceDenied as unknown[]).filter((d): d is string => typeof d === 'string') }
            : {}),
        };
        hypotheses.push(h);
        const sec = agentSection();
        sec.contributions += 1;
        sec.items.push(`hypothesis: ${h.statement}`);
        timeline.push({ seq: e.seq, at, kind: 'hypothesis', text: h.statement, actor: 'diagnosis-agent' });
        break;
      }
      case 'agent.remediation.proposed': {
        const sec = agentSection();
        sec.contributions += 1;
        sec.items.push(`proposed: ${s(p.description)}`);
        break;
      }
      case 'agent.widget.requested': {
        const id = s(p.widgetId); if (!id) break;
        const cur = widgets.get(id) ?? { widgetId: id, title: s(p.title) || id, type: s(p.widgetType) || 'chart', status: 'requested' };
        cur.title = s(p.title) || cur.title; cur.type = s(p.widgetType) || cur.type;
        widgets.set(id, cur);
        break;
      }
      case 'agent.widget.executed': {
        const id = s(p.widgetId); if (!id) break;
        const cur = widgets.get(id) ?? { widgetId: id, title: id, type: s(p.type) || 'chart', status: 'rendered' };
        cur.status = p.status === 'no-data' ? 'no-data' : 'rendered'; cur.type = s(p.type) || cur.type;
        widgets.set(id, cur);
        break;
      }
      case 'agent.widget.failed': {
        const id = s(p.widgetId); if (!id) break;
        const cur = widgets.get(id) ?? { widgetId: id, title: id, type: 'chart', status: 'failed' };
        cur.status = 'failed'; widgets.set(id, cur);
        break;
      }
      case 'edge.finding':
      case 'edge.query':
      case 'edge.hypothesis':
      case 'edge.widget':
      case 'edge.action.proposed': {
        const human = s(p.humanActorId); if (!human) break;
        const key = `${human}::${s(p.agentInstanceId)}`;
        const sec = participants.get(key) ?? { humanActorId: human, agentInstanceId: s(p.agentInstanceId) || undefined, edgeAgentLabel: (p.edgeAgentLabel as string) || undefined, displayName: (p.displayName as string) || undefined, kind: (p.kind as ParticipantSection['kind']) || undefined, contributions: 0, items: [] };
        if (!sec.displayName && p.displayName) sec.displayName = s(p.displayName);
        if (!sec.kind && p.kind) sec.kind = p.kind as ParticipantSection['kind'];
        sec.contributions += 1;
        const label = e.type === 'edge.finding' ? `finding: ${s(p.text)}`
          : e.type === 'edge.query' ? `queried ${s(p.source)}/${s(p.operation)} ${s(p.resource)}`
          : e.type === 'edge.hypothesis' ? `hypothesis: ${s(p.statement)}`
          : e.type === 'edge.widget' ? `widget: ${s(p.title)}`
          : `proposed: ${s(p.description)}`;
        sec.items.push(label);
        participants.set(key, sec);
        timeline.push({ seq: e.seq, at, kind: e.type.replace('edge.', 'edge-'), text: label, actor: human });
        // An edge agent's hypothesis competes for the headline root cause too —
        // not just the central Diagnosis Agent's — so the executive summary can
        // promote the best-supported explanation regardless of who found it.
        if (e.type === 'edge.hypothesis') {
          hypotheses.push({ statement: s(p.statement), confidence: typeof p.confidence === 'number' ? p.confidence : undefined });
        }
        break;
      }
      case 'remediation.proposed': {
        const id = s(p.remediationId); if (!id) break;
        const cur = remediations.get(id) ?? { remediationId: id, status: 'proposed' };
        cur.description = s(p.description) || cur.description; cur.status = 'proposed';
        // feature 027: tag the ledger entry with its track (fast fix vs durable fix).
        if (p.track === 'fast-stabilization' || p.track === 'production-mitigation') cur.track = p.track;
        remediations.set(id, cur);
        break;
      }
      case 'remediation.approved': {
        const id = s(p.remediationId); if (!id) break;
        const cur = remediations.get(id) ?? { remediationId: id, status: 'approved' };
        cur.status = 'approved'; cur.approvedBy = s(p.approvedBy) || cur.approvedBy;
        remediations.set(id, cur);
        break;
      }
      case 'remediation.executed': {
        const id = s(p.remediationId); if (!id) break;
        const cur = remediations.get(id) ?? { remediationId: id, status: 'executed' };
        cur.status = 'executed'; cur.executor = s(p.executor) || cur.executor; cur.simulated = Boolean(p.simulated);
        remediations.set(id, cur);
        timeline.push({ seq: e.seq, at, kind: 'remediation-executed', text: `${cur.description ?? id}${cur.simulated ? ' (simulated)' : ''}`, actor: cur.executor });
        break;
      }
      case 'remediation.failed': {
        const id = s(p.remediationId); if (!id) break;
        const cur = remediations.get(id) ?? { remediationId: id, status: 'failed' };
        cur.status = 'failed'; cur.executor = s(p.executor) || cur.executor;
        remediations.set(id, cur);
        timeline.push({ seq: e.seq, at, kind: 'remediation-failed', text: `${cur.description ?? id}: ${s(p.reason)}`, actor: cur.executor });
        break;
      }
      case 'oncall.resolved': {
        const responders = Array.isArray(p.responders)
          ? (p.responders as Array<Record<string, unknown>>).map((r) => ({
              responderId: s(r.responderId),
              displayName: s(r.displayName) || s(r.responderId),
              role: s(r.role) || 'other',
              email: r.email ? s(r.email) : undefined,
              slackHandle: r.slackHandle ? s(r.slackHandle) : undefined,
            }))
          : [];
        onCallLatest = { outcome: s(p.outcome) || 'no-oncall', responders }; // latest wins
        break;
      }
      case 'comms.message.drafted': {
        // A paging notification carries a responderId (kind:'page', feature 028).
        if (p.kind === 'page' && p.responderId) pagedResponderIds.add(s(p.responderId));
        break;
      }
      case 'oncall.channel.bound': {
        onCallChannelRef = s(p.channelRef) || onCallChannelRef;
        break;
      }
      case 'oncall.channel.mirrored': {
        channelMirroredCount += 1;
        onCallChannelRef = s(p.channelRef) || onCallChannelRef;
        break;
      }
      // feature 113: an uploaded artifact is a contribution just like a
      // finding or a query — attributed via the SAME participant key the
      // edge.* case above already uses, so one contributor sharing both a
      // finding and an artifact accumulates under one ParticipantSection,
      // never two (FR-002). A malformed event (no humanActorId) is skipped
      // for ATTRIBUTION purposes only — it still appears in the `artifacts`
      // list itself via projectArtifacts's own honest-placeholder fallback
      // (see the post-loop call below), matching every other case's
      // `if (!x) break;` degrade-honestly pattern in this switch.
      case 'artifact.shared': {
        const human = s(p.humanActorId); if (!human) break;
        const key = `${human}::${s(p.agentInstanceId)}`;
        const sec = participants.get(key) ?? { humanActorId: human, agentInstanceId: s(p.agentInstanceId) || undefined, edgeAgentLabel: (p.edgeAgentLabel as string) || undefined, displayName: (p.displayName as string) || undefined, kind: (p.kind as ParticipantSection['kind']) || undefined, contributions: 0, items: [] };
        if (!sec.displayName && p.displayName) sec.displayName = s(p.displayName);
        if (!sec.kind && p.kind) sec.kind = p.kind as ParticipantSection['kind'];
        sec.contributions += 1;
        const label = `shared artifact: ${s(p.filename)}`;
        sec.items.push(label);
        participants.set(key, sec);
        timeline.push({ seq: e.seq, at, kind: 'artifact-shared', text: label, actor: human });
        break;
      }
      case 'voice.segment': {
        voiceSegments.push({
          speaker: s(p.speaker) || 'unknown',
          startMs: typeof p.startMs === 'number' ? p.startMs : 0,
          endMs: typeof p.endMs === 'number' ? p.endMs : 0,
          text: s(p.text),
          lang: s(p.lang) || 'en',
        });
        break;
      }
      default:
        // feature 029: fold the vetting event family. The quorum/summary logic
        // lives in @landfall/vetting (single source of truth); here we only note
        // that vetting activity occurred so the section is produced below.
        if (isVettingEvent(e)) hasVetting = true;
        // feature 034: same pattern for the claim/admission event family. The
        // admission logic lives in @landfall/vetting (single source of truth);
        // here we only note that claims existed so the appendix is produced.
        if (isClaimEvent(e)) hasClaims = true;
        break;
    }
  }

  // root cause = highest-confidence SUPPORTED hypothesis; the rest are
  // "considered". #1301: an unsupported hypothesis (all cited evidence denied,
  // per #1032's sanitizer) never outranks a supported one on raw self-assigned
  // confidence — an unsupported guess must not win the headline over honest
  // silence or a weaker-but-evidenced explanation.
  const ranked = [...hypotheses].sort(
    (a, b) =>
      Number(a.unsupported === true) - Number(b.unsupported === true) ||
      (b.confidence ?? 0) - (a.confidence ?? 0),
  );
  const rootCause = ranked[0];
  const considered = ranked.slice(1);

  const widgetList = [...widgets.values()];
  const participantList = [...participants.values()];
  const remediationList = [...remediations.values()];

  const summary = buildSummary(rootCause, widgetList.length, participantList.length, remediationList);
  const voice = voiceSegments.length ? buildVoiceSection(voiceSegments) : undefined;
  const onCall = onCallLatest ? buildOnCallSection(onCallLatest, participantList, pagedResponderIds, channelMirroredCount, onCallChannelRef) : undefined;
  // feature 029: at close (or any draft) the wrong-context section lists every
  // flagged/down-voted item with poster, outcome, and rejection reason. Present
  // only when the timeline carried vetting events. Vetting is frozen for the
  // draft (incidentOpen:false) — the summary is an end-of-incident projection.
  const wrongContext: WrongContextSection | undefined = hasVetting
    ? buildWrongContextSummary(projectVetting(events, { incidentOpen: false }))
    : undefined;
  // feature 034: the SEGREGATED "considered, not admitted" appendix — 100% of
  // the claims that never earned admission, by content, plus a count of the
  // author-withdrawn ones. Produced only when the timeline carried claim events,
  // and frozen for the draft (engagementOpen:false) exactly as 029's section is.
  //
  // Note what is NOT here: this section is not folded into `timeline`,
  // `rootCause` or `consideredHypotheses`. Laundering an unadmitted claim into
  // the findings is precisely the thing the gate exists to prevent, and it is
  // never included in any agent-context assembly (FR-036).
  const consideredNotAdmitted: ConsideredNotAdmittedSection | undefined = hasClaims
    ? buildConsideredNotAdmitted(projectClaims(events, { engagementOpen: false }))
    : undefined;
  // feature 113: the artifact LISTING itself reuses @landfall/artifacts'
  // existing projectArtifacts verbatim (already dedupe- and disambiguation-
  // correct — the war room's own source of truth), unconditionally — unlike
  // voice/onCall/wrongContext, an empty artifacts list is the ordinary case,
  // not a distinct "kind" of incident worth being silent about (data-model.md).
  const artifacts: ArtifactView[] = projectArtifacts(events);

  return {
    incidentId,
    summary,
    rootCause,
    consideredHypotheses: considered,
    timeline,
    widgets: widgetList,
    participants: participantList,
    remediations: remediationList,
    artifacts,
    ...(voice ? { voice } : {}),
    ...(onCall ? { onCall } : {}),
    ...(wrongContext ? { wrongContext } : {}),
    ...(consideredNotAdmitted ? { consideredNotAdmitted } : {}),
  };
}

/**
 * Build the on-call section (feature 028): the resolved roster, whether each
 * responder was paged, and whether they engaged (their identity appears among the
 * incident participants), plus the paging/channel-mirror ledger. Never fabricates —
 * an empty/failed resolution yields an empty responder list.
 */
function buildOnCallSection(
  resolution: { outcome: string; responders: Array<{ responderId: string; displayName: string; role: string; email?: string; slackHandle?: string }> },
  participants: ParticipantSection[],
  pagedResponderIds: Set<string>,
  channelMirrored: number,
  channelRef: string | undefined,
): OnCallSection {
  const participantKeys = new Set<string>();
  for (const pt of participants) {
    if (pt.humanActorId) participantKeys.add(pt.humanActorId.toLowerCase());
    if (pt.displayName) participantKeys.add(pt.displayName.toLowerCase());
  }
  const engaged = (r: { responderId: string; displayName: string; email?: string; slackHandle?: string }): boolean =>
    [r.responderId, r.displayName, r.email, r.slackHandle]
      .filter(Boolean)
      .some((k) => participantKeys.has(String(k).toLowerCase()));

  return {
    outcome: resolution.outcome,
    responders: resolution.responders.map((r) => ({
      responderId: r.responderId,
      displayName: r.displayName,
      role: r.role,
      engaged: engaged(r),
      paged: pagedResponderIds.has(r.responderId),
    })),
    pagedCount: pagedResponderIds.size,
    channelMirrored,
    ...(channelRef ? { channelRef } : {}),
  };
}

/** ms → "m:ss" (or "h:mm:ss") for the voice digest. */
function voiceClock(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const sec = total % 60;
  const min = Math.floor(total / 60) % 60;
  const hr = Math.floor(total / 3600);
  const pad = (n: number) => String(n).padStart(2, '0');
  return hr > 0 ? `${hr}:${pad(min)}:${pad(sec)}` : `${min}:${pad(sec)}`;
}

/**
 * Deterministic voice summary section from the incident's voice.segment events
 * (feature 020d). Per-speaker utterance/talk-time rollup, distinct languages
 * (first-seen), and a chronological digest. Text is copied verbatim — untrusted
 * conversation data folded into the draft, never interpreted (constitution V).
 */
function buildVoiceSection(segments: Array<{ speaker: string; startMs: number; endMs: number; text: string; lang: string }>): VoiceSummarySection {
  const bySpeaker = new Map<string, VoiceSpeakerRollup>();
  const languages: string[] = [];
  let totalTalkMs = 0;
  for (const seg of segments) {
    const span = Math.max(0, seg.endMs - seg.startMs);
    totalTalkMs += span;
    const stat = bySpeaker.get(seg.speaker) ?? { speaker: seg.speaker, utterances: 0, talkMs: 0 };
    stat.utterances += 1;
    stat.talkMs += span;
    bySpeaker.set(seg.speaker, stat);
    if (!languages.includes(seg.lang)) languages.push(seg.lang);
  }
  return {
    segmentCount: segments.length,
    totalTalkMs,
    languages,
    speakers: [...bySpeaker.values()],
    digest: segments.map((seg) => `[${voiceClock(seg.startMs)}] ${seg.speaker}: ${seg.text}`),
  };
}

function buildSummary(rootCause: Hypothesis | undefined, widgets: number, participants: number, remediations: RemediationLedgerEntry[]): string {
  if (!rootCause && !widgets && !participants && remediations.length === 0) {
    return 'No incident activity recorded yet.';
  }
  const executed = remediations.filter((r) => r.status === 'executed').length;
  const failed = remediations.filter((r) => r.status === 'failed').length;
  const parts: string[] = [];
  // #1301: an unsupported hypothesis is reported as exactly that — never as an
  // unqualified "likely root cause (N% confidence)". The denied resources are
  // named so a reader who never saw the room knows what the claim rests on.
  parts.push(
    !rootCause
      ? 'Root cause not yet determined.'
      : rootCause.unsupported === true
        ? `Root cause not established — the leading hypothesis ("${rootCause.statement}") is unsupported: its cited evidence was denied${rootCause.evidenceDenied?.length ? ` (${rootCause.evidenceDenied.join(', ')})` : ''}.`
        : `Likely root cause: ${rootCause.statement}${rootCause.confidence != null ? ` (${Math.round(rootCause.confidence * 100)}% confidence)` : ''}.`,
  );
  parts.push(`${participants} participant${participants === 1 ? '' : 's'} contributed; ${widgets} widget${widgets === 1 ? '' : 's'} were built.`);
  if (remediations.length) parts.push(`${remediations.length} remediation${remediations.length === 1 ? '' : 's'} (${executed} executed, ${failed} failed).`);
  return parts.join(' ');
}

/** Build the saved-draft snapshot event. */
export function draftedEvent(author: string, at: string, summary: string): { type: string; payload: Record<string, unknown> } {
  return { type: SCRIBE_EVENT_TYPES.drafted, payload: { author, at, summary } };
}
