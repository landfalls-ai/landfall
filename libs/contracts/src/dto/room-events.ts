// room-events.ts — specs/20260921-101054-war-room-chat-context (T001), the
// authoritative zod schemas for the timeline event payloads that feature adds
// (`contracts/events.md`). Every payload is additive to the existing
// `TimelineEventSchema` envelope; the human-only members are appended to
// `HUMAN_ONLY_EVENT_TYPES` in `./incidents.ts` (T002).
//
// Two kinds of schema live here:
//
//   1. Full payload schemas for the twelve NEW event types. These are the ones
//      `POST /o/:slug/incidents/:id/events` validates against by `type`
//      (`ROOM_EVENT_PAYLOAD_SCHEMAS`, T012). `displayName` is server-stamped on
//      the human-only ones the same way `chat.message` is, so it is optional
//      here and any client-supplied value is overwritten at append time.
//
//   2. ADDITIVE schemas for three existing types (`chat.message`,
//      `agent.run.started`, `agent.finding`). They describe only the fields this
//      feature adds, as `.partial()`-style optional objects — they are NOT in
//      `ROOM_EVENT_PAYLOAD_SCHEMAS`, because those types' existing payloads are
//      validated (or deliberately not validated) elsewhere and widening them here
//      must not reject a pre-existing payload.
import { z, type ZodTypeAny } from 'zod';
import { RelatedOpenFollowUpSchema } from './follow-ups';

// ── Shared fragments ───────────────────────────────────────────────────────

/** Server-stamped like `chat.message` (#1305); a client value is overwritten. */
const DisplayName = z.string().optional();

/** A GitHub-style repository coordinate. Owner/repo names are short on every
 * real provider; ≤ 100 chars cannot reject a legitimate one and keeps an
 * oversized value out of every `get_brief` this attachment rides into. */
export const RepoRefSchema = z.object({
  owner: z.string().min(1).max(100),
  repo: z.string().min(1).max(100),
});
export type RepoRef = z.infer<typeof RepoRefSchema>;

/** A closed time window; both ends are ISO datetimes. Ordering is validated server-side. */
export const AttachmentWindowSchema = z.object({
  since: z.string().datetime(),
  until: z.string().datetime(),
});
export type AttachmentWindow = z.infer<typeof AttachmentWindowSchema>;

// ── Attachments (human-only) ───────────────────────────────────────────────

export const CONTEXT_ATTACHMENT_KINDS = [
  'repo',
  'component',
  'source',
  'window',
  'artifact',
  'past_incident',
] as const;
export const ContextAttachmentKindSchema = z.enum(CONTEXT_ATTACHMENT_KINDS);
export type ContextAttachmentKind = z.infer<typeof ContextAttachmentKindSchema>;

/**
 * `context.attached` — a discriminated union on `kind`, so a `repo` attachment
 * cannot carry a `window` ref and vice versa. `label` is ≤ 120 chars and is
 * server-enriched when the client omits it (the attachments route), which is
 * why it is optional at the schema boundary.
 *
 * Every `ref` field is bounded (PR review, `get_brief` prompt-injection/bloat
 * finding): these rows are stringified verbatim by
 * `@landfall/context-frame`'s `projectAttachments`/`refOf` and folded into
 * `ContextFrame.attachments` for EVERY `get_brief` for the room's lifetime, so
 * an unbounded value is standing prompt injection and context bloat, not a
 * one-off. Ids ≤ 200 chars, provider/connection/account names ≤ 100 — both
 * generous for any real value and small enough to bound the brief.
 */
export const ContextAttachedPayloadSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('repo'), ref: RepoRefSchema, label: z.string().max(120).optional(), displayName: DisplayName }),
  z.object({ kind: z.literal('component'), ref: z.object({ elementId: z.string().min(1).max(200) }), label: z.string().max(120).optional(), displayName: DisplayName }),
  z.object({
    kind: z.literal('source'),
    ref: z.object({ source: z.string().min(1).max(100), connection: z.string().max(100).optional(), account: z.string().max(100).optional() }),
    label: z.string().max(120).optional(),
    displayName: DisplayName,
  }),
  z.object({ kind: z.literal('window'), ref: AttachmentWindowSchema, label: z.string().max(120).optional(), displayName: DisplayName }),
  z.object({ kind: z.literal('artifact'), ref: z.object({ artifactId: z.string().min(1).max(200) }), label: z.string().max(120).optional(), displayName: DisplayName }),
  z.object({ kind: z.literal('past_incident'), ref: z.object({ incidentId: z.string().min(1).max(200) }), label: z.string().max(120).optional(), displayName: DisplayName }),
]);
export type ContextAttachedPayload = z.infer<typeof ContextAttachedPayloadSchema>;

/** `context.detached` — names the `context.attached` row it removes. */
export const ContextDetachedPayloadSchema = z.object({
  attachedSeq: z.number().int().nonnegative(),
  displayName: DisplayName,
});
export type ContextDetachedPayload = z.infer<typeof ContextDetachedPayloadSchema>;

// ── Steering (human-only) ──────────────────────────────────────────────────

/** `steer.recorded` — a human's "focus on …" for the next run. */
export const SteerRecordedPayloadSchema = z.object({
  focus: z.string().min(1).max(500),
  /** The `chat.message` the steer was parsed from, when there was one. */
  sourceSeq: z.number().int().nonnegative().optional(),
  displayName: DisplayName,
});
export type SteerRecordedPayload = z.infer<typeof SteerRecordedPayloadSchema>;

// ── Listening (human-only) ─────────────────────────────────────────────────

/** `beacon.listening.changed` — the roster's "Beacon is listening" toggle. */
export const BeaconListeningChangedPayloadSchema = z.object({
  listening: z.boolean(),
  displayName: DisplayName,
});
export type BeaconListeningChangedPayload = z.infer<typeof BeaconListeningChangedPayloadSchema>;

// ── Reactions (human-only) ─────────────────────────────────────────────────

export const CHAT_REACTION_KINDS = ['on_it', 'confirmed', 'ruled_out', 'pin'] as const;
export const ChatReactionKindSchema = z.enum(CHAT_REACTION_KINDS);
export type ChatReactionKind = z.infer<typeof ChatReactionKindSchema>;

/** `chat.reaction` — `remove: true` retracts the same actor's earlier reaction. */
export const ChatReactionPayloadSchema = z.object({
  targetSeq: z.number().int().nonnegative(),
  kind: ChatReactionKindSchema,
  remove: z.boolean().optional(),
  displayName: DisplayName,
});
export type ChatReactionPayload = z.infer<typeof ChatReactionPayloadSchema>;

// ── Replies and attachments on `chat.message` (additive) ───────────────────

export const ChatAttachmentSchema = z.object({
  artifactId: z.string().min(1).max(200),
  name: z.string().min(1).max(255),
  contentType: z.string().min(1).max(255),
});
export type ChatAttachment = z.infer<typeof ChatAttachmentSchema>;

/**
 * The fields this feature ADDS to the existing `chat.message` payload. Not a
 * full `chat.message` schema — `text`/`displayName`/`humanActorId`/… are owned
 * by the existing append path and are not re-validated here.
 */
export const ChatMessageAdditionsSchema = z.object({
  inReplyToSeq: z.number().int().nonnegative().optional(),
  attachments: z.array(ChatAttachmentSchema).optional(),
});
export type ChatMessageAdditions = z.infer<typeof ChatMessageAdditionsSchema>;

// ── Run progress (agent) ───────────────────────────────────────────────────

/** `agent.step` — one checklist line inside the run row, ≤ 200 chars. */
export const AgentStepPayloadSchema = z.object({
  text: z.string().min(1).max(200),
  /** The `agent.run.started` row this step belongs to. */
  runSeq: z.number().int().nonnegative(),
});
export type AgentStepPayload = z.infer<typeof AgentStepPayloadSchema>;

/** Fields ADDED to `agent.run.started` (steering, FR-027). */
export const AgentRunStartedAdditionsSchema = z.object({
  focus: z.string().max(500).optional(),
  focusedBy: z.object({ humanActorId: z.string().min(1), displayName: z.string().optional() }).optional(),
});
export type AgentRunStartedAdditions = z.infer<typeof AgentRunStartedAdditionsSchema>;

/** Field ADDED to `agent.finding`: a durable finding also raises a memory proposal. */
export const AgentFindingAdditionsSchema = z.object({
  durable: z.boolean().optional(),
});
export type AgentFindingAdditions = z.infer<typeof AgentFindingAdditionsSchema>;

// ── Memory proposals ───────────────────────────────────────────────────────

export const MEMORY_SUBJECT_TYPES = ['service', 'dependency', 'alert_pattern', 'vendor', 'runbook', 'other'] as const;
export const MemorySubjectTypeSchema = z.enum(MEMORY_SUBJECT_TYPES);
export type MemorySubjectType = z.infer<typeof MemorySubjectTypeSchema>;

export const MemoryProposedFactSchema = z.object({
  /** Stable within the event (e.g. `f1`); `memory.proposal.decided` refers to it. */
  key: z.string().min(1),
  title: z.string().min(1).max(120),
  summary: z.string().min(1).max(1000),
  subjectType: MemorySubjectTypeSchema,
  subjectKey: z.string().min(1),
  sourceClaimRefs: z.array(z.object({ seq: z.number().int().nonnegative() })),
});
export type MemoryProposedFact = z.infer<typeof MemoryProposedFactSchema>;

/** `memory.proposed` — one to three candidate facts, never written until decided. */
export const MemoryProposedPayloadSchema = z.object({
  facts: z.array(MemoryProposedFactSchema).min(1).max(3),
  origin: z.enum(['resolution', 'agent']),
});
export type MemoryProposedPayload = z.infer<typeof MemoryProposedPayloadSchema>;

export const MEMORY_PROPOSAL_DECISIONS = ['accepted', 'edited', 'rejected'] as const;
export const MemoryProposalDecisionSchema = z.enum(MEMORY_PROPOSAL_DECISIONS);
export type MemoryProposalDecision = z.infer<typeof MemoryProposalDecisionSchema>;

/** `memory.proposal.decided` (human-only) — one decision per fact key.
 * `expiresAt` uses the same future-date check as the sibling admin-entry
 * schema (`CreateMemoryEntryWithExpirySchema`,
 * `apps/core-api/src/org-memory/org-memory-admin.controller.ts`), so an
 * accepted proposal cannot be written already expired and silently invisible
 * to every read path that excludes expired rows. */
export const MemoryProposalDecidedPayloadSchema = z.object({
  proposedSeq: z.number().int().nonnegative(),
  factKey: z.string().min(1),
  decision: MemoryProposalDecisionSchema,
  edited: z.object({ title: z.string().max(120).optional(), summary: z.string().max(1000).optional() }).optional(),
  expiresAt: z
    .string()
    .datetime()
    .refine((s) => Date.parse(s) > Date.now(), { message: 'expiresAt must be in the future' })
    .optional(),
  displayName: DisplayName,
});
export type MemoryProposalDecidedPayload = z.infer<typeof MemoryProposalDecidedPayloadSchema>;

// ── Related incidents ──────────────────────────────────────────────────────

export const RelatedCandidateSchema = z.object({
  incidentId: z.string().min(1),
  displayId: z.string().min(1),
  title: z.string(),
  score: z.number(),
  entryIds: z.array(z.string()),
  /** specs/20261017-120818-jira-follow-ups (research R7): that incident's
   * follow-ups still open or in progress when the card was written, a snapshot.
   * Optional, so a card written before it still parses. */
  openFollowUps: z.array(RelatedOpenFollowUpSchema).max(5).optional(),
});
export type RelatedCandidate = z.infer<typeof RelatedCandidateSchema>;

/** A belief the organization memory offers when a room opens
 * (specs/20261002-second-brain-learning-cycle, FR-025). */
export const RelatedBeliefSchema = z.object({
  entryId: z.string().min(1),
  title: z.string(),
  summary: z.string(),
  maturity: z.enum(['seedling', 'growing', 'established', 'retired']),
  corroborations: z.number().int().nonnegative(),
});
export type RelatedBelief = z.infer<typeof RelatedBeliefSchema>;

/** `related.suggested`: at most three candidates from the retriever, and
 * since 20261002 at most three relevant beliefs beside them (optional, so a
 * row written before that still parses). */
export const RelatedSuggestedPayloadSchema = z.object({
  candidates: z.array(RelatedCandidateSchema).max(3),
  beliefs: z.array(RelatedBeliefSchema).max(3).optional(),
});
export type RelatedSuggestedPayload = z.infer<typeof RelatedSuggestedPayloadSchema>;

/** `related.judged` (human-only) — a verdict on one suggested candidate. */
export const RelatedJudgedPayloadSchema = z.object({
  suggestedSeq: z.number().int().nonnegative(),
  incidentId: z.string().min(1),
  verdict: z.enum(['related', 'not_related']),
  displayName: DisplayName,
});
export type RelatedJudgedPayload = z.infer<typeof RelatedJudgedPayloadSchema>;

// ── Changes ────────────────────────────────────────────────────────────────

export const ObservedCommitSchema = z.object({
  sha: z.string().min(1),
  message: z.string(),
  author: z.string().optional(),
  url: z.string(),
  at: z.string().datetime(),
});
export type ObservedCommit = z.infer<typeof ObservedCommitSchema>;

export const ObservedPullSchema = z.object({
  number: z.number().int().nonnegative(),
  title: z.string(),
  author: z.string().optional(),
  url: z.string(),
  mergedAt: z.string().datetime().optional(),
});
export type ObservedPull = z.infer<typeof ObservedPullSchema>;

export const REPO_MAPPING_STATUSES = ['confirmed', 'pending-confirmation', 'manual', 'attached'] as const;
export const RepoMappingStatusSchema = z.enum(REPO_MAPPING_STATUSES);
export type RepoMappingStatus = z.infer<typeof RepoMappingStatusSchema>;

/** `changes.observed` — the change card: ≤ 20 commits and ≤ 20 merged pulls in the window. */
export const ChangesObservedPayloadSchema = z.object({
  repo: RepoRefSchema,
  service: z.string().optional(),
  window: AttachmentWindowSchema,
  commits: z.array(ObservedCommitSchema).max(20),
  pulls: z.array(ObservedPullSchema).max(20),
  mappingStatus: RepoMappingStatusSchema,
});
export type ChangesObservedPayload = z.infer<typeof ChangesObservedPayloadSchema>;

/** `repo.mapping.confirmed` (human-only) — service ↔ repo mapping confirmed from the card. */
export const RepoMappingConfirmedPayloadSchema = z.object({
  service: z.string().min(1),
  owner: z.string().min(1),
  repo: z.string().min(1),
  displayName: DisplayName,
});
export type RepoMappingConfirmedPayload = z.infer<typeof RepoMappingConfirmedPayloadSchema>;

// ── Trigger links (additive on `incident.triggered`) ───────────────────────

/** `link` is a plain link with no stated purpose: what a remote source's trigger sends
 * when it gives a `{ label, url }` and no `kind` (`SourceTriggerPayload.links`). */
export const INCIDENT_LINK_KINDS = ['runbook', 'dashboard', 'alert', 'link'] as const;
export const IncidentLinkKindSchema = z.enum(INCIDENT_LINK_KINDS);
export type IncidentLinkKind = z.infer<typeof IncidentLinkKindSchema>;

export const IncidentLinkSchema = z.object({
  kind: IncidentLinkKindSchema,
  url: z.string().url(),
  label: z.string().max(120).optional(),
});
export type IncidentLink = z.infer<typeof IncidentLinkSchema>;

/** `IncidentTriggeredPayload.links` — ≤ 10 links a provider found on the alert (FR-026). */
export const IncidentTriggeredLinksSchema = z.array(IncidentLinkSchema).max(10);
export type IncidentTriggeredLinks = z.infer<typeof IncidentTriggeredLinksSchema>;

// ── Registry ───────────────────────────────────────────────────────────────

/** The twelve NEW timeline event types this feature adds. */
export const ROOM_EVENT_TYPES = [
  'context.attached',
  'context.detached',
  'steer.recorded',
  'beacon.listening.changed',
  'chat.reaction',
  'agent.step',
  'memory.proposed',
  'memory.proposal.decided',
  'related.suggested',
  'related.judged',
  'changes.observed',
  'repo.mapping.confirmed',
] as const;
export type RoomEventType = (typeof ROOM_EVENT_TYPES)[number];

/**
 * Payload schema by event type, for the types that have a FULL schema. The
 * append route looks its `type` up here and validates `payload` when a schema
 * exists (T012); the additive schemas above are deliberately absent so an
 * existing type's payload is never rejected on a field this file does not own.
 */
export const ROOM_EVENT_PAYLOAD_SCHEMAS: Record<string, ZodTypeAny> = {
  'context.attached': ContextAttachedPayloadSchema,
  'context.detached': ContextDetachedPayloadSchema,
  'steer.recorded': SteerRecordedPayloadSchema,
  'beacon.listening.changed': BeaconListeningChangedPayloadSchema,
  'chat.reaction': ChatReactionPayloadSchema,
  'agent.step': AgentStepPayloadSchema,
  'memory.proposed': MemoryProposedPayloadSchema,
  'memory.proposal.decided': MemoryProposalDecidedPayloadSchema,
  'related.suggested': RelatedSuggestedPayloadSchema,
  'related.judged': RelatedJudgedPayloadSchema,
  'changes.observed': ChangesObservedPayloadSchema,
  'repo.mapping.confirmed': RepoMappingConfirmedPayloadSchema,
} satisfies Record<RoomEventType, ZodTypeAny>;
