# Phase 1 Data Model: War-Room Context Frame

Every type below is either new (defined here) or an exact reuse of an existing type (cited, not
redefined). Nothing here is a database schema change — no migration, no new table, no new durable
timeline event type. The only new durable storage is the Redis presence hash described in
research.md D3.

## New types (in `libs/context-frame/src/types.ts`)

```ts
import type { ActorRef, ParticipantKind } from '@landfall/edge-consolidation';

/** One live participant, folded from the Redis presence store (research.md D3), falling back to
 * `edge.participant.joined`/`left` for identity when presence is unknown (FR-002). */
export interface FrameParticipant {
  humanActorId: string;
  agentInstanceId: string;
  displayName: string;
  kind: ParticipantKind;
  edgeAgentLabel?: string;
  doing?: string;
  /** Present only when the live presence store answered; absent means "presence unknown"
   * (research.md D2) — the frame still names the participant from durable join/leave events. */
  active?: boolean;
  lastActiveMs?: number;
}

/** Recorded facts, always established — no corroboration needed (D7). */
export interface FrameIncidentSummary {
  title: string | null;
  severity: string | null;
  status: string | null;
  alertSource: string | null;
  alertEntity: { kind: string; id: string } | null;
}

/** One item in the established-vs-open brief. `basis` names WHY it's classified this way,
 * reusing `classifyClaims`'s own explanation field (libs/mcp-gateway/src/confidence.ts) so the
 * frame never invents a second vocabulary for the same judgment. */
export interface FrameBriefItem {
  seq: number;
  statement: string;
  by: string; // display name, never a raw id
  basis: string; // e.g. 'admitted', 'gate-disabled', 'recorded-fact', 'staged'
}

export interface FrameBrief {
  established: FrameBriefItem[];
  workingTheory: FrameBriefItem[];
  disproved: FrameBriefItem[];
  open: FrameBriefItem[]; // includes open remediation proposals from projectTracks
}

/** The single, freshness-stamped snapshot handed to an investigator on join/brief (FR-003/FR-004). */
export interface ContextFrame {
  /** Increments only on a durable timeline event; a presence-only change never advances this. */
  version: number;
  asOfSeq: number;
  freshnessMs: number; // now - occurredAt of the most recent folded durable event
  incident: FrameIncidentSummary;
  brief: FrameBrief;
  participants: FrameParticipant[];
}

export type DeltaClass = 'addressed' | 'substantive' | 'routine';

/** One unit of "what changed since you last checked" (FR-006). */
export interface DeltaItem {
  seq: number;
  type: string;
  by: string; // display name
  class: DeltaClass;
  summary: string; // one line, enough to identify what it is (FR-006)
}

/** The response to "what changed" (FR-006-010). Routine items are counted only (FR-008);
 * `addressed`/`substantive` items are always included in full (FR-007). */
export interface FrameDelta {
  sinceVersion: number;
  toVersion: number;
  items: DeltaItem[]; // addressed + substantive, never truncated (FR-007)
  routineCount: number; // FR-008, FR-010's "fetch full detail on request" is the existing raw read path
}

export interface FrameSearchHit {
  seq: number;
  type: string;
  by: string;
  snippet: string;
  occurredAt: string;
}
```

## Reused types (not redefined — cited by exact source)

| Type | Source | Used for |
|---|---|---|
| `ActorRef`, `ParticipantKind`, `EdgeTimelineEvent`, `PresenceEntry`, `DEFAULT_STALE_MS` | `libs/edge-consolidation/src/types.ts` | Actor identity, staleness window (research.md D3) |
| `IncidentState` (from `projectState`) | `apps/core-api/src/incidents/incident-events.ts:25` | `FrameIncidentSummary` source |
| `ConfidenceInputs`, `ClassifiedClaim` (from `classifyClaims`) | `libs/mcp-gateway/src/confidence.ts:47,143` | `FrameBrief` established/working-theory/open split (research.md D7) |
| `ClaimsProjection` (from `projectClaims`) | `libs/vetting/src/claims.ts:138` | Input to `classifyClaims` |
| `RemediationTracks` (from `projectTracks`) | `libs/dual-track/src/tracks.ts:112` | `FrameBrief.open`'s remediation entries |
| `SeqRow`, `ViewerRef` (for `excludeQuarantined`/`admittedOnly`) | `apps/core-api/src/vetting/context-filter.ts:49,71` | Quarantine/admission filtering, applied in that exact order before anything else (D7/D11) |
| Attention projection (from `projectAttention`) | `libs/vetting/src/attention.ts` | `DeltaClass: 'addressed'` classification (research.md D8) |

## `RoomStatePort` (the one new port, research.md D9)

Provided only in `EdgeModule`, injected into `EdgeController`'s new routes. This is the entire
surface FR-011 requires — presence read/write and the frame-read composition, nothing else.

```ts
// apps/core-api/src/edge/room-state.port.ts
export interface RoomStatePort {
  /** Best-effort; never throws (research.md D2). Overwrites this participant's entry. */
  setPresence(tenantId: string, incidentId: string, actor: ActorRef, doing?: string): Promise<void>;

  /** Never throws; an unreachable store resolves to []. */
  listPresence(tenantId: string, incidentId: string, nowMs: number): Promise<FrameParticipant[]>;

  /** Composes: IncidentsService.getTimeline (existing) + excludeQuarantined + admittedOnly +
   * classifyClaims + projectTracks + projectState + listPresence. The one place all of it happens. */
  readFrame(slug: string, tenantId: string, incidentId: string, viewer: ViewerRef): Promise<ContextFrame>;

  /** Same composition as readFrame, sliced by version and classified by classifyDelta. */
  readDelta(slug: string, tenantId: string, incidentId: string, viewer: ViewerRef, sinceVersion: number): Promise<FrameDelta>;

  search(slug: string, tenantId: string, incidentId: string, viewer: ViewerRef, query: string): Promise<FrameSearchHit[]>;
}
```

`RoomStatePort` has exactly ONE implementation in this feature (`RoomStateService`, backed by
Postgres via the existing `IncidentsService` for durable reads and Redis for presence) — no
interface-plus-DI-token indirection, matching spec.md FR-011's explicit "exactly one
implementation" constraint. This concrete class name is deliberately what feature 117 (CXI) will
later extract behind a formal, swappable driver contract; 116 does not build that abstraction.

## Validation rules

- `ContextFrame.version` MUST be monotonically non-decreasing per incident; a presence-only change
  MUST NOT change it (data-model enforcement of research.md D4's "durable events only").
- `FrameParticipant.active` is `undefined`, never `false`-as-"known inactive," when the presence
  store could not be read — `undefined` is the only honest encoding of "unknown" distinct from
  "known and inactive" (Edge Case: presence store unreachable).
- `DeltaItem.class === 'routine'` items MUST NEVER appear in `FrameDelta.items` — they are
  representable only via `routineCount` (FR-008 is a hard invariant, not a ranking preference).
- `FrameBrief` items MUST carry `by` as a display name (never a raw `humanActorId`/`agentInstanceId`),
  matching feature 024's platform-wide identity-never-a-raw-uuid rule.
- Every `RoomStatePort` method MUST resolve (not reject) on a presence-store failure; only a
  genuine timeline-read failure (already possible today via `IncidentsService.getTimeline`) may
  reject, unchanged from current behavior.

## No schema changes

No Prisma migration. No new Postgres table or column. No new durable timeline event type. The
Redis presence hash (research.md D3) is the only new durable-ish storage, and it is explicitly
ephemeral (TTL-bounded, never backed up, never replayed).
