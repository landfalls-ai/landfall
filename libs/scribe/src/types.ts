// types.ts — the postmortem draft model (feature 008). The scribe READS the
// incident timeline and projects a structured, attributed draft; it never writes
// to external systems and never fabricates content.

import type { ConsideredNotAdmittedSection, WrongContextSection } from '@landfall/vetting';
import type { ArtifactView } from '@landfall/artifacts';

// feature 029: re-export the wrong-context section shape so postmortem consumers
// have one import. The section itself is projected by @landfall/vetting.
export type { WrongContextSection, WrongContextSummaryEntry } from '@landfall/vetting';

// feature 034: the segregated close-out appendix of claims that were CONSIDERED
// but never admitted to the shared context. Same re-export pattern as 029's
// wrong-context section — the section itself is projected by @landfall/vetting.
export type { ConsideredNotAdmittedSection, ConsideredNotAdmittedEntry } from '@landfall/vetting';

// feature 113: re-export so postmortem consumers have one import, mirroring
// the two re-exports above. The projection itself lives in @landfall/artifacts.
export type { ArtifactView } from '@landfall/artifacts';

export interface ScribeEvent {
  seq?: number;
  type: string;
  actorType?: 'human' | 'system';
  actorId?: string;
  occurredAt?: string;
  payload: Record<string, unknown>;
}

export interface Hypothesis {
  statement: string;
  confidence?: number;
  /** #1301: carried verbatim from `sanitizeHypothesisEvidence` (#1032) — a
   * hypothesis whose every cited resource was denied. The postmortem must
   * never present it as an unqualified conclusion. */
  unsupported?: boolean;
  /** The denied resources, named wherever the hypothesis is shown. */
  evidenceDenied?: string[];
}

export interface TimelineEntry {
  seq?: number;
  at?: string;
  kind: string;
  text: string;
  actor?: string;
}

export interface WidgetEntry {
  widgetId: string;
  title: string;
  type: string;
  status: string;
}

export interface ParticipantSection {
  humanActorId: string;
  agentInstanceId?: string;
  edgeAgentLabel?: string;
  /** feature 024: human name + kind so the postmortem never prints a raw id. */
  displayName?: string;
  kind?: 'member' | 'guest' | 'agent';
  contributions: number;
  items: string[];
}

export interface RemediationLedgerEntry {
  remediationId: string;
  description?: string;
  status: string; // proposed | approved | executed | failed
  approvedBy?: string;
  executor?: string;
  simulated?: boolean;
  /** feature 027: which remediation lane this entry belongs to, so the draft
   * distinguishes a temporary fast fix from the durable mitigation. */
  track?: 'fast-stabilization' | 'production-mitigation';
}

/** Per-speaker rollup for the voice summary section (feature 020d). */
export interface VoiceSpeakerRollup {
  speaker: string;
  utterances: number;
  talkMs: number;
}

/** A voice-conversation summary folded into the postmortem (feature 020d, draft-only). */
export interface VoiceSummarySection {
  segmentCount: number;
  totalTalkMs: number;
  languages: string[];
  speakers: VoiceSpeakerRollup[];
  /** Chronological one-line digest ("[mm:ss] speaker: text"), text verbatim (untrusted data). */
  digest: string[];
}

/** One on-call responder in the postmortem's on-call section (feature 028). */
export interface OnCallResponderEntry {
  responderId: string;
  displayName: string;
  role: string; // primary | secondary | other
  /** Whether this responder engaged in the war room (appeared in presence). */
  engaged: boolean;
  /** Whether a paging notification was drafted for this responder. */
  paged: boolean;
}

/** The on-call roster + paging/channel-mirror ledger folded into the postmortem
 * (feature 028), so the draft records who was paged and who actually engaged. */
export interface OnCallSection {
  outcome: string; // resolved | no-oncall | lookup-failed
  responders: OnCallResponderEntry[];
  pagedCount: number;
  channelMirrored: number;
  channelRef?: string;
}

export interface PostmortemDraft {
  incidentId: string;
  summary: string;
  rootCause?: Hypothesis;
  consideredHypotheses: Hypothesis[];
  timeline: TimelineEntry[];
  widgets: WidgetEntry[];
  participants: ParticipantSection[];
  remediations: RemediationLedgerEntry[];
  /**
   * feature 113: artifacts shared during the investigation, reusing
   * @landfall/artifacts' existing projection verbatim. ALWAYS present (empty
   * when nothing was shared) — unlike `voice?`/`onCall?`/`wrongContext?`
   * below, whose ABSENCE is itself meaningful (this incident had no voice
   * collaboration / no paging / no contested claims). Zero shared artifacts
   * is simply the ordinary case, the same way `widgets`/`remediations` are
   * plain (non-optional) arrays rather than optional sections.
   */
  artifacts: ArtifactView[];
  /** Present only when the incident's timeline carried voice.segment events (020d). */
  voice?: VoiceSummarySection;
  /** Present only when on-call was resolved for the incident (feature 028). */
  onCall?: OnCallSection;
  /** Present only when the timeline carried vetting events — every flagged/
   * down-voted context item with poster, outcome, and rejection reason
   * (feature 029). Mirrors the optional `voice?` section. */
  wrongContext?: WrongContextSection;
  /**
   * feature 034: claims that were considered and NEVER ADMITTED to the shared
   * context, plus a COUNT of author-withdrawn ones (content withheld, FR-034).
   *
   * Segregated and clearly labeled ON PURPOSE. This is unvetted material by
   * construction — it failed to earn admission — so it must never be readable as
   * a finding, and it is NEVER fed to any agent (FR-036). It is here because
   * invariant 4 forbids silently losing staged context, and because a near-miss
   * is exactly what a postmortem should be examining.
   */
  consideredNotAdmitted?: ConsideredNotAdmittedSection;
}

export const SCRIBE_EVENT_TYPES = {
  drafted: 'scribe.postmortem.drafted',
} as const;
