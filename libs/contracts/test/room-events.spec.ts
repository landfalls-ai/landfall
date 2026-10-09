// room-events.spec.ts — specs/20260921-101054-war-room-chat-context (T001).
//
// One valid and one invalid payload per schema, so the append route's
// by-type lookup (T012) refuses what `contracts/events.md` says it refuses
// (length caps, enum members, array caps, integer seqs) and admits the
// documented shape. The registry is asserted to cover exactly the twelve new
// types and NONE of the additive ones, because an additive schema in the
// registry would reject every pre-existing `chat.message`.
import {
  AgentFindingAdditionsSchema,
  AgentRunStartedAdditionsSchema,
  AgentStepPayloadSchema,
  BeaconListeningChangedPayloadSchema,
  ChangesObservedPayloadSchema,
  ChatAttachmentSchema,
  ChatMessageAdditionsSchema,
  ChatReactionPayloadSchema,
  ContextAttachedPayloadSchema,
  ContextDetachedPayloadSchema,
  HUMAN_ONLY_EVENT_TYPES,
  IncidentTriggeredLinksSchema,
  IncidentTriggeredPayloadSchema,
  MemoryProposalDecidedPayloadSchema,
  MemoryProposedPayloadSchema,
  ROOM_EVENT_PAYLOAD_SCHEMAS,
  ROOM_EVENT_TYPES,
  RelatedJudgedPayloadSchema,
  RelatedSuggestedPayloadSchema,
  RepoMappingConfirmedPayloadSchema,
  RepoRefSchema,
  SteerRecordedPayloadSchema,
} from '../src';

const ISO = '2026-09-21T10:00:00.000Z';
/** A future instant relative to wall-clock `Date.now()`, for the
 * `MemoryProposalDecidedPayloadSchema.expiresAt` future-date check — same
 * pattern as `org-memory-admin.controller.spec.ts`'s `futureIso`, since a
 * fixed ISO literal would go stale the moment real time passes it. */
const FUTURE_ISO = new Date(Date.now() + 86_400_000).toISOString();
const fact = {
  key: 'f1',
  title: 'core-api depends on the origin cache',
  summary: 'A cache purge fans out as 5xx from core-api within a minute.',
  subjectType: 'dependency',
  subjectKey: 'core-api->origin-cache',
  sourceClaimRefs: [{ seq: 12 }],
};

/** [schema, valid payload, invalid payload, what makes it invalid] */
const cases: Array<[string, { safeParse(v: unknown): { success: boolean } }, unknown, unknown, string]> = [
  ['context.attached (repo)', ContextAttachedPayloadSchema, { kind: 'repo', ref: { owner: 'landfalls-ai', repo: 'landfall' }, label: 'landfall' }, { kind: 'repo', ref: { since: ISO, until: ISO } }, 'a window ref on a repo kind'],
  ['context.attached (window)', ContextAttachedPayloadSchema, { kind: 'window', ref: { since: ISO, until: ISO } }, { kind: 'window', ref: { since: 'yesterday', until: ISO } }, 'a non-ISO datetime'],
  ['context.attached (label)', ContextAttachedPayloadSchema, { kind: 'artifact', ref: { artifactId: 'a-1' } }, { kind: 'artifact', ref: { artifactId: 'a-1' }, label: 'x'.repeat(121) }, 'a label over 120 chars'],
  ['context.attached (kind)', ContextAttachedPayloadSchema, { kind: 'past_incident', ref: { incidentId: 'i-9' } }, { kind: 'dashboard', ref: { id: '1' } }, 'an unknown kind'],
  ['context.detached', ContextDetachedPayloadSchema, { attachedSeq: 4 }, { attachedSeq: 4.5 }, 'a non-integer seq'],
  ['steer.recorded', SteerRecordedPayloadSchema, { focus: 'the origin rollback', sourceSeq: 3 }, { focus: 'x'.repeat(501) }, 'a focus over 500 chars'],
  ['beacon.listening.changed', BeaconListeningChangedPayloadSchema, { listening: false }, { listening: 'no' }, 'a non-boolean'],
  ['chat.reaction', ChatReactionPayloadSchema, { targetSeq: 7, kind: 'on_it', remove: true }, { targetSeq: 7, kind: 'thumbs_up' }, 'an unknown reaction kind'],
  ['agent.step', AgentStepPayloadSchema, { text: 'Querying core-api error rate', runSeq: 2 }, { text: 'x'.repeat(201), runSeq: 2 }, 'text over 200 chars'],
  ['memory.proposed', MemoryProposedPayloadSchema, { facts: [fact], origin: 'agent' }, { facts: [fact, fact, fact, fact], origin: 'agent' }, 'four facts'],
  ['memory.proposed (empty)', MemoryProposedPayloadSchema, { facts: [fact, fact], origin: 'resolution' }, { facts: [], origin: 'resolution' }, 'zero facts'],
  ['memory.proposal.decided', MemoryProposalDecidedPayloadSchema, { proposedSeq: 20, factKey: 'f1', decision: 'edited', edited: { title: 'shorter' }, expiresAt: FUTURE_ISO }, { proposedSeq: 20, factKey: 'f1', decision: 'maybe' }, 'an unknown decision'],
  ['related.suggested', RelatedSuggestedPayloadSchema, { candidates: [{ incidentId: 'i-2', displayId: 'INC-2', title: 'CDN 5xx', score: 0.8, entryIds: ['e1'] }] }, { candidates: new Array(4).fill({ incidentId: 'i-2', displayId: 'INC-2', title: 't', score: 1, entryIds: [] }) }, 'four candidates'],
  ['related.suggested (beliefs)', RelatedSuggestedPayloadSchema, { candidates: [], beliefs: [{ entryId: 'e1', title: 't', summary: 's', maturity: 'seedling', corroborations: 1 }] }, { candidates: [], beliefs: [{ entryId: 'e1', title: 't', summary: 's', maturity: 'seedling' }] }, 'a belief without its corroboration count'],
  ['related.judged', RelatedJudgedPayloadSchema, { suggestedSeq: 30, incidentId: 'i-2', verdict: 'not_related' }, { suggestedSeq: 30, incidentId: 'i-2', verdict: 'unsure' }, 'an unknown verdict'],
  ['changes.observed', ChangesObservedPayloadSchema, { repo: { owner: 'o', repo: 'r' }, window: { since: ISO, until: ISO }, commits: [{ sha: 'abc', message: 'fix', url: 'https://x/c', at: ISO }], pulls: [{ number: 1, title: 'pr', url: 'https://x/p', mergedAt: ISO }], mappingStatus: 'confirmed' }, { repo: { owner: 'o', repo: 'r' }, window: { since: ISO, until: ISO }, commits: new Array(21).fill({ sha: 'a', message: 'm', url: 'u', at: ISO }), pulls: [], mappingStatus: 'manual' }, '21 commits'],
  ['repo.mapping.confirmed', RepoMappingConfirmedPayloadSchema, { service: 'core-api', owner: 'o', repo: 'r' }, { service: 'core-api', owner: 'o' }, 'a missing repo'],
  ['chat.message additions', ChatMessageAdditionsSchema, { inReplyToSeq: 3, attachments: [{ artifactId: 'a', name: 'trace.png', contentType: 'image/png' }] }, { attachments: [{ artifactId: 'a' }] }, 'an attachment without name/contentType'],
  ['agent.run.started additions', AgentRunStartedAdditionsSchema, { focus: 'the rollback', focusedBy: { humanActorId: 'u-1', displayName: 'Dana' } }, { focusedBy: { displayName: 'Dana' } }, 'focusedBy without an actor id'],
  ['agent.finding additions', AgentFindingAdditionsSchema, { durable: true }, { durable: 'yes' }, 'a non-boolean durable'],
  ['incident.triggered links', IncidentTriggeredLinksSchema, [{ kind: 'runbook', url: 'https://wiki/rb', label: 'RB' }], new Array(11).fill({ kind: 'alert', url: 'https://x' }), '11 links'],
  ['incident.triggered links (kind)', IncidentTriggeredLinksSchema, [], [{ kind: 'wiki', url: 'https://x' }], 'an unknown link kind'],
];

describe('room-events payload schemas', () => {
  it.each(cases)('%s: accepts the documented shape and refuses %s', (_name, schema, valid, invalid) => {
    expect(schema.safeParse(valid).success).toBe(true);
    expect(schema.safeParse(invalid).success).toBe(false);
  });

  it('strips nothing the client sends beyond the schema (displayName survives for the stamp to overwrite)', () => {
    const parsed = ChatReactionPayloadSchema.parse({ targetSeq: 1, kind: 'pin', displayName: 'spoof' });
    expect(parsed.displayName).toBe('spoof');
  });
});

describe('ROOM_EVENT_PAYLOAD_SCHEMAS', () => {
  it('covers exactly the twelve new types', () => {
    expect(Object.keys(ROOM_EVENT_PAYLOAD_SCHEMAS).sort()).toEqual([...ROOM_EVENT_TYPES].sort());
    expect(ROOM_EVENT_TYPES).toHaveLength(12);
  });
  it('never carries an additive schema for a pre-existing type', () => {
    for (const t of ['chat.message', 'agent.run.started', 'agent.finding', 'incident.triggered']) {
      expect(ROOM_EVENT_PAYLOAD_SCHEMAS[t]).toBeUndefined();
    }
  });
  it('every human-only room type is in the registry', () => {
    const roomHumanOnly = HUMAN_ONLY_EVENT_TYPES.filter((t) => (ROOM_EVENT_TYPES as readonly string[]).includes(t));
    expect(roomHumanOnly.sort()).toEqual(
      ['context.attached', 'context.detached', 'steer.recorded', 'beacon.listening.changed', 'chat.reaction', 'memory.proposal.decided', 'related.judged', 'repo.mapping.confirmed'].sort(),
    );
  });
});

describe('MemoryProposalDecidedPayloadSchema.expiresAt — future-date check', () => {
  const base = { proposedSeq: 1, factKey: 'f1', decision: 'accepted' as const };

  it('accepts a future ISO datetime and omitting it entirely', () => {
    expect(MemoryProposalDecidedPayloadSchema.safeParse({ ...base, expiresAt: FUTURE_ISO }).success).toBe(true);
    expect(MemoryProposalDecidedPayloadSchema.safeParse(base).success).toBe(true);
  });

  it('rejects a past expiresAt, same as the sibling admin-entry schema', () => {
    const result = MemoryProposalDecidedPayloadSchema.safeParse({ ...base, expiresAt: '2020-01-01T00:00:00.000Z' });
    expect(result.success).toBe(false);
  });
});

describe('Attachment ref fields — bounded (PR review: unbounded ref rode into every get_brief)', () => {
  it('RepoRefSchema refuses an owner/repo over 100 chars', () => {
    expect(RepoRefSchema.safeParse({ owner: 'o', repo: 'r' }).success).toBe(true);
    expect(RepoRefSchema.safeParse({ owner: 'x'.repeat(101), repo: 'r' }).success).toBe(false);
    expect(RepoRefSchema.safeParse({ owner: 'o', repo: 'x'.repeat(101) }).success).toBe(false);
  });

  it('context.attached refuses an oversized ref field per kind', () => {
    expect(ContextAttachedPayloadSchema.safeParse({ kind: 'component', ref: { elementId: 'x'.repeat(201) } }).success).toBe(false);
    expect(ContextAttachedPayloadSchema.safeParse({ kind: 'source', ref: { source: 'x'.repeat(101) } }).success).toBe(false);
    expect(ContextAttachedPayloadSchema.safeParse({ kind: 'source', ref: { source: 'datadog', connection: 'x'.repeat(101) } }).success).toBe(false);
    expect(ContextAttachedPayloadSchema.safeParse({ kind: 'source', ref: { source: 'datadog', account: 'x'.repeat(101) } }).success).toBe(false);
    expect(ContextAttachedPayloadSchema.safeParse({ kind: 'artifact', ref: { artifactId: 'x'.repeat(201) } }).success).toBe(false);
    expect(ContextAttachedPayloadSchema.safeParse({ kind: 'past_incident', ref: { incidentId: 'x'.repeat(201) } }).success).toBe(false);
  });

  it('context.attached accepts every ref right at its bound', () => {
    expect(ContextAttachedPayloadSchema.safeParse({ kind: 'component', ref: { elementId: 'x'.repeat(200) } }).success).toBe(true);
    expect(ContextAttachedPayloadSchema.safeParse({ kind: 'source', ref: { source: 'x'.repeat(100), connection: 'x'.repeat(100), account: 'x'.repeat(100) } }).success).toBe(true);
    expect(ContextAttachedPayloadSchema.safeParse({ kind: 'artifact', ref: { artifactId: 'x'.repeat(200) } }).success).toBe(true);
    expect(ContextAttachedPayloadSchema.safeParse({ kind: 'past_incident', ref: { incidentId: 'x'.repeat(200) } }).success).toBe(true);
  });

  it('ChatAttachmentSchema refuses an oversized name/contentType/artifactId', () => {
    expect(ChatAttachmentSchema.safeParse({ artifactId: 'a', name: 'x'.repeat(256), contentType: 'image/png' }).success).toBe(false);
    expect(ChatAttachmentSchema.safeParse({ artifactId: 'a', name: 'trace.png', contentType: 'x'.repeat(256) }).success).toBe(false);
    expect(ChatAttachmentSchema.safeParse({ artifactId: 'x'.repeat(201), name: 'trace.png', contentType: 'image/png' }).success).toBe(false);
    expect(ChatAttachmentSchema.safeParse({ artifactId: 'a', name: 'x'.repeat(255), contentType: 'x'.repeat(255) }).success).toBe(true);
  });
});

describe('IncidentTriggeredPayloadSchema.links', () => {
  const base = { source: 'manual', title: 't', entity: { kind: 'service', id: 'core-api' }, rawSummary: 's', ingest: 'session' };
  it('is optional, so a pre-existing payload still validates', () => {
    expect(IncidentTriggeredPayloadSchema.safeParse(base).success).toBe(true);
  });
  it('accepts up to ten links and refuses an eleventh', () => {
    const link = { kind: 'dashboard', url: 'https://grafana/d/1' };
    expect(IncidentTriggeredPayloadSchema.safeParse({ ...base, links: new Array(10).fill(link) }).success).toBe(true);
    expect(IncidentTriggeredPayloadSchema.safeParse({ ...base, links: new Array(11).fill(link) }).success).toBe(false);
  });
});
