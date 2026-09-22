# Contract: timeline events

Authoritative zod schemas land in `libs/contracts/src/dto/room-events.ts` (new) and are
re-exported from `libs/contracts/src/index.ts`. All payloads are additive to the existing
`TimelineEventSchema` envelope. Human-only types are appended to `HUMAN_ONLY_EVENT_TYPES` in
`libs/contracts/src/dto/incidents.ts`.

```ts
// Attachments (human-only)
ContextAttachedPayload = {
  kind: 'repo' | 'component' | 'source' | 'window' | 'artifact' | 'past_incident';
  ref:
    | { owner: string; repo: string }                       // repo
    | { elementId: string }                                  // component
    | { source: string; connection?: string; account?: string } // source
    | { since: string; until: string }                       // window, ISO datetimes
    | { artifactId: string }                                 // artifact
    | { incidentId: string };                                // past_incident
  label: string;              // ≤ 120 chars, server-enriched when missing
  displayName?: string;       // server-stamped like chat.message
}
ContextDetachedPayload = { attachedSeq: number; displayName?: string }

// Steering (human-only)
SteerRecordedPayload = { focus: string /* ≤ 500 */; sourceSeq?: number; displayName?: string }

// Listening (human-only)
BeaconListeningChangedPayload = { listening: boolean; displayName?: string }

// Reactions (human-only)
ChatReactionPayload = {
  targetSeq: number;
  kind: 'on_it' | 'confirmed' | 'ruled_out' | 'pin';
  remove?: boolean;
  displayName?: string;
}

// Replies and attachments on the existing chat.message payload (additive)
ChatMessagePayload += { inReplyToSeq?: number; attachments?: Array<{ artifactId: string; name: string; contentType: string }> }

// Run progress (agent)
AgentStepPayload = { text: string /* ≤ 200 */; runSeq: number }
AgentRunStartedPayload += { focus?: string; focusedBy?: { humanActorId: string; displayName?: string } }
AgentFindingPayload += { durable?: boolean }

// Memory proposals
MemoryProposedPayload = {
  facts: Array<{
    key: string;                   // stable within the event, e.g. 'f1'
    title: string;                 // ≤ 120
    summary: string;               // ≤ 1000
    subjectType: 'service' | 'dependency' | 'alert_pattern' | 'vendor' | 'runbook' | 'other';
    subjectKey: string;
    sourceClaimRefs: Array<{ seq: number }>;
  }>;                              // 1..3
  origin: 'resolution' | 'agent';
}
MemoryProposalDecidedPayload = {   // human-only
  proposedSeq: number;
  factKey: string;
  decision: 'accepted' | 'edited' | 'rejected';
  edited?: { title?: string; summary?: string };
  expiresAt?: string;              // ISO datetime
  displayName?: string;
}

// Related incidents
RelatedSuggestedPayload = {
  candidates: Array<{ incidentId: string; displayId: string; title: string; score: number; entryIds: string[] }>; // ≤ 3
}
RelatedJudgedPayload = { suggestedSeq: number; incidentId: string; verdict: 'related' | 'not_related'; displayName?: string } // human-only

// Changes
ChangesObservedPayload = {
  repo: { owner: string; repo: string };
  service?: string;
  window: { since: string; until: string };
  commits: Array<{ sha: string; message: string; author?: string; url: string; at: string }>;  // ≤ 20
  pulls: Array<{ number: number; title: string; author?: string; url: string; mergedAt?: string }>; // ≤ 20
  mappingStatus: 'confirmed' | 'pending-confirmation' | 'manual' | 'attached';
}
RepoMappingConfirmedPayload = { service: string; owner: string; repo: string; displayName?: string } // human-only

// Trigger (additive)
IncidentTriggeredPayload += { links?: Array<{ kind: 'runbook' | 'dashboard' | 'alert'; url: string; label?: string }> } // ≤ 10
```

## Delivery classification (`libs/context-frame/src/delta.ts`)

| type | class |
|---|---|
| `agent.step`, `chat.reaction`, `beacon.listening.changed`, `changes.observed` | routine |
| `context.attached`, `context.detached`, `steer.recorded`, `memory.proposed`, `related.suggested`, `memory.proposal.decided` | substantive |
| `related.judged`, `repo.mapping.confirmed` | routine |

Every type above is listed explicitly in `SUBSTANTIVE_TYPES` or the routine set in `delta.ts`;
nothing relies on the fall-through default.

## Chat feed rendering (`ChatStream.filterChatEvents` + `renderMessage`)

All new types render except `memory.proposal.decided`, `related.judged` and
`repo.mapping.confirmed`, which update their parent card in place. `agent.step` rows are folded
into the run row, never shown individually. `claim.staged` rows not yet admitted render as the
muted placeholder for member sessions (they are already delivered raw to members).
