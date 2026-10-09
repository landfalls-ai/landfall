# Data Model: War-Room Chat and Context Upgrade

**Feature**: `20260921-101054-war-room-chat-context` · **Date**: 2026-09-21

The incident timeline is the source of truth (Principle IV). Almost everything in this feature is
an appended event and a pure projection over events. Three small tables and one column are added
for state that must outlive an incident or be queried across incidents; all carry `tenant_id` and
RLS like every other tenant table. Single migration: `0068_war_room_context`.

## Timeline events (new)

Payload schemas are in `contracts/events.md`. Summary of what each carries and who may append it.

| Type | Actor | Purpose | Projection consumers |
|---|---|---|---|
| `context.attached` | human only | one attachment: `kind` ∈ repo, component, source, window, artifact, past_incident; `ref` (kind-specific ids); `label` | `projectAttachments` → `ContextFrame.attachments`, `RunScope`, roster Sources, composer chips |
| `context.detached` | human only | `attachedSeq` | same |
| `steer.recorded` | human only | `focus` (≤ 500), optional `sourceSeq` of the chat message it came from | `startRun` picks the latest un-consumed one; rendered as a qualifier on the message |
| `beacon.listening.changed` | human only | `listening: boolean` | reaction policy, roster toggle |
| `chat.reaction` | human only | `targetSeq`, `kind` ∈ on_it, confirmed, ruled_out, pin; `remove?` | reaction pills, postmortem pinned rows |
| `agent.step` | agent | `text`, `runSeq` | `RunProgressRow`; classified `routine` for delivery |
| `memory.proposed` | agent / system | `facts[]` (≤ 3) each `{key, title, summary, subjectType, subjectKey, sourceClaimRefs[]}` | proposal card |
| `memory.proposal.decided` | human only | `proposedSeq`, `factKey`, `decision` ∈ accepted, edited, rejected; `edited?`; `expiresAt?` | `MemoryProposalService` (writes memory at most once per key) |
| `related.suggested` | system | `candidates[]` (≤ 3) `{incidentId, displayId, title, score, entryIds[]}` | related card |
| `related.judged` | human only | `suggestedSeq`, `incidentId`, `verdict` ∈ related, not_related | judgments table |
| `changes.observed` | system | `repo {owner, repo}`, `window {since, until}`, `commits[]`, `pulls[]`, `mappingStatus` | change card (newest per repo wins) |
| `repo.mapping.confirmed` | human only | `service`, `owner`, `repo` | change card state, audit |

Existing events that gain fields (additive, optional): `chat.message.payload.inReplyToSeq`
(already read; now written by the composer), `chat.message.payload.attachments[]`
(artifact ids from paste), `agent.run.started.payload.{focus, focusedBy}`,
`agent.finding.payload.durable`, `incident.triggered.payload.links[]`.

Human-only additions to `HUMAN_ONLY_EVENT_TYPES`: `context.attached`, `context.detached`,
`steer.recorded`, `beacon.listening.changed`, `chat.reaction`, `memory.proposal.decided`,
`related.judged`, `repo.mapping.confirmed`.

## Projections (pure, in `libs/context-frame` and `libs/warroom-ui`)

- **Attachments** `projectAttachments(events) → Attachment[]`: fold attached minus detached, keep
  attacher and seq; a component whose element no longer exists is marked `stale` by the server
  when it enriches labels (the projection itself is total and never looks anything up).
- **Listening** `projectListening(events) → boolean` (default true).
- **Run progress** `projectRuns(events) → Run[]` with `steps[]` (from `agent.step`), `queries[]`,
  `status` ∈ running, concluded, gaveup, `focus`, `focusedBy`.
- **Threads** `projectThreads(events)`: root seq → replies, from `inReplyToSeq`.
- **Reactions** `projectReactions(events)`: target seq → `{kind → Set<actorId>}`; a later `remove`
  clears the actor's earlier reaction of that kind.
- **Confidence** `confidenceLevel(input)`: numeric or `low|medium|high` → the five-value ladder;
  `ruled out` is set by `claim.demoted`/`claim.contested`/brief `disproved`.
- **Steering** `latestSteer(events, sinceRunSeq)`: newest `steer.recorded` after the last run
  started.

## Tables and columns (migration 0068)

### `org_instruction_versions` (new, append-only)

| column | type | notes |
|---|---|---|
| `id` | uuid pk | |
| `tenant_id` | uuid, fk organizations | RLS |
| `version` | int | unique per tenant, monotonic |
| `body` | text | ≤ 20 000 chars, validated at the API |
| `component_sections` | jsonb | `{ [architectureElementId]: string }`, each ≤ 4 000 chars |
| `actor_id` | text | member who saved |
| `created_at` | timestamptz | |

Current document = row with the highest `version`. Seeded from `organizations.agent_instructions`
on first save when that column is non-null. Never updated or deleted.

### `org_memory_entries.expires_at` (new column)

`timestamptz null`. `listActive`, `listVisible` and both retrievers exclude rows with
`expires_at < now()`. The Grandbo explorer shows expired entries greyed with the date.

### `related_incident_judgments` (new)

| column | type | notes |
|---|---|---|
| `id` | uuid pk | |
| `tenant_id` | uuid | RLS |
| `incident_id` | uuid | the incident being investigated |
| `related_incident_id` | uuid | the candidate |
| `verdict` | text | `related` or `not_related` |
| `actor_id` | text | |
| `created_at` | timestamptz | |

Unique on `(tenant_id, incident_id, related_incident_id, actor_id)`; a later judgment replaces
the earlier one. Rebuildable from `related.judged` events; kept as a table so the retriever can
join without scanning timelines.

### `memory_proposal_decisions` (new)

| column | type | notes |
|---|---|---|
| `id` | uuid pk | |
| `tenant_id` | uuid | RLS |
| `incident_id` | uuid | |
| `proposed_seq` | int | the `memory.proposed` event |
| `fact_key` | text | |
| `entry_id` | uuid null | the memory entry written, null for rejected |
| `decision` | text | accepted, edited, rejected |
| `created_at` | timestamptz | |

Unique on `(tenant_id, incident_id, proposed_seq, fact_key)`: the at-most-once guard for the
memory write across processes. Rebuildable from `memory.proposal.decided` events.

### `organizations.chat_question_grace_ms` (new column)

`int null`; null means the environment default (20 000). Exposed through governance settings.

## Config store (existing)

`repoMappings[].status` moves from `pending-confirmation` to `confirmed` on
`repo.mapping.confirmed`; `provenance` stays `automatic` and a new `confirmedBy` is recorded.

## Client-only state

- `localStorage['landfall.warroom.lastSeen.<incidentId>']`: the highest seq seen, for the unread
  divider. Best effort; absent means no divider.
- `localStorage['landfall.warroom.chatLayout']` (existing) unchanged.

## Validation rules

- An attachment `ref` must resolve at attach time: repo must be in the connected allow-list,
  component must exist in the map, source must be a connected integration, artifact must belong
  to the incident, past incident must belong to the tenant, window must have `since < until`.
- Only one `window` attachment is active; a new one implicitly detaches the previous.
- `steer.recorded.focus` and the `POST …/diagnose` body focus are trimmed and capped at 500 chars.
- `memory.proposal.decided` for a `(proposedSeq, factKey)` already decided is accepted on the
  timeline but ignored by the writer (first decision wins).
- Reaction kinds are the closed set of four; anything else is rejected with 400.
- Instructions: body ≤ 20 000 chars, each component section ≤ 4 000, ≤ 50 sections.

## State transitions

- **Run**: started → (step | query | finding | hypothesis)* → concluded | gaveup.
- **Memory proposal fact**: proposed → accepted | edited | rejected (terminal).
- **Repo mapping**: pending-confirmation → confirmed (terminal); manual stays manual.
- **Listening**: on ⇄ off, per room.
