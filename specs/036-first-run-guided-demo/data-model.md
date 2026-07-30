# Phase 1 Data Model: First-Run Guided Demo

No new Prisma tables or columns. Every entity below is either an existing table used unmodified, or a
new field folded into an existing event-sourced projection (research.md Decisions 6/7).

## Existing entities, unmodified

| Entity | Source | Role in this feature |
|---|---|---|
| `Organization` | `libs/persistence` schema | `create()` is the trigger point for demo seeding (research.md Decision 5). `guestJoinEnabled` unused here (only relevant to 024's own guest-gating, not this feature). |
| `Incident` | `libs/persistence` schema | The demo incident is an ordinary row — same `create()`/`appendEvent()` path as any real incident. |
| Incident timeline events | `apps/core-api/src/incidents/incident-events.ts` | Carries the two new event types below (folded, no schema change). |

## New timeline event types (folded into the existing generic projection)

### `demo.marked`

Appended once, immediately after the demo incident is created.

```jsonc
{
  "type": "demo.marked",
  "payload": {
    "synthetic": true,
    "scenario": "cloudfront-5xx"
  }
}
```

**Projection**: `incident-events.ts`'s fold gains one more field, alongside the existing `status`/`number` handling:

```ts
synthetic: readBoolean(event.payload, 'synthetic') ?? state.synthetic ?? false
```

**Consumers**:
- Org incident-list/metrics queries filter `WHERE synthetic = false` (or equivalent read-model filter) — FR-013.
- The war-room UI reads `state.synthetic` to render the "this is a guided demo" framing (US2).

### `status.changed` (existing type, new value)

Reused as-is — no new event type. Appended with `payload.status = 'archived'` when the wizard reaches its terminal state or is skipped (FR-012). Same mechanism the feature already uses for any other status transition; the projection already does `readString(event.payload, 'status') ?? state.status`.

## Reused events (no changes)

| Event | Source | Role here |
|---|---|---|
| `edge.joined` (`EDGE_EVENT_TYPES.joined`) | `libs/edge-consolidation/src/events.ts` | Fired when the user's coding agent redeems the 021 share ticket and calls `join_war_room` against the demo incident. Polled by the wizard as the "agent connected" signal (research.md Decision 4). |
| `edge.ticket.redeemed` | `apps/core-api/src/edge/edge-share.service.ts` | Unmodified single-use ticket redemption, reused verbatim for the demo incident's share link. |

## New in-memory / transient state (not persisted)

| Concept | Shape | Notes |
|---|---|---|
| LocalStack reachability | `{ reachable: boolean, checkedAt: string }` | Computed client-side per poll of `GET https://sandbox-dev.landfalls.ai/_localstack/health`; never written to the DB — a live UI signal only (research.md Decision 3). |
| Wizard step state | `{ step: 'localstack' \| 'agent' \| 'done', localstackConnected: boolean, agentConnected: boolean }` | Web-only component state (`DemoWizard.tsx`), derived each render from (a) the client-side health poll and (b) the incident-timeline presence roster (`GET` timeline → `presenceFromTimeline()`). Not persisted — if the user reloads mid-wizard, the wizard recomputes both signals fresh rather than remembering "where they were." |

## Entity relationship (unchanged shape)

```
Organization (1) ──creates──> Incident (the ONE demo incident, synthetic=true)
                                   │
                                   ├── timeline events (demo.marked, status.changed, edge.joined, ...)
                                   └── LocalStack (external, shared, seeded via plantCtfFlags())
```

No foreign key from `Incident` to a "LocalStack instance" — there is exactly one shared LocalStack per
environment (dev), addressed by config (`AppConfigService.aws.endpoint`), not by a database relationship.
