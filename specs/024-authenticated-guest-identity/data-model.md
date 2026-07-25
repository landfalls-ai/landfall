# Data Model — Feature 024

Phase 1 output. Persistence deltas, the resolved-participant identity shape, event payload rules, and state transitions. Names of existing types/paths reflect the current code (see `research.md` sources).

## 1. Persistence (Prisma) deltas

### `User` (add display name)
```
model User {
  id            String   @id @default(uuid())
  email         String   @unique
  keycloakSub   String?
  displayName   String?           // NEW — resolved member name (nullable until set/backfilled)
  emailVerified Boolean  @default(false)
  createdAt     DateTime @default(now())
}
```
- `displayName` is the **live source of truth** for member attribution (D3). Backfill: default to the email local-part on read if null; set from Keycloak/SCIM `displayName` when available; editable in profile.
- Initials are **derived, not stored** (reuse `apps/web/src/lib/format.ts:initials`; add a server-side equivalent for CLI/postmortem contexts).

### `Organization` (add guest-join flag)
```
model Organization {
  ...
  ssoEnabled       Boolean @default(false) @map("sso_enabled")
  scimEnabled      Boolean @default(false) @map("scim_enabled")
  guestJoinEnabled Boolean @default(false) @map("guest_join_enabled")   // NEW
}
```
- Default OFF (secure-by-default). Changeable only by an org `admin` (OpenFGA relation). Every change audited.

No other tables. Guests get **no** `User` row (D4). The CLI token cache is a client-side file, not a DB entity.

## 2. Resolved participant identity (runtime shape)

A new normalized shape used across the API/UI wherever a participant is shown. Replaces raw-`humanActorId`-as-label.

```
ParticipantIdentity {
  actorKey:    string            // opaque internal key (humanActorId::agentInstanceId) — NEVER displayed
  kind:        'member' | 'guest' | 'agent'
  displayName: string            // REQUIRED, non-empty, sanitized; never a UUID
  initials:    string            // derived from displayName (1–2 glyphs)
  isGuest:     boolean           // convenience for the guest badge
  agentLabel?: string            // the agent instance sub-label (distinct from a person's name)
}
```

Resolution rules (`kind` decides the source):
| kind | displayName source | when resolved |
|---|---|---|
| member | `User.displayName` (fallback: email local-part) via `humanActorId → User` | **live**, at projection/read time |
| guest  | stamped on `edge.participant.joined` payload | **replayed** from the event |
| agent  | stamped on join (`edgeAgentLabel`/`agentDisplayName`) | **replayed** from the event, carried forward |

- **Invariant (FR-014/FR-017)**: if resolution yields no non-empty `displayName`, the participant is **not admitted / not rendered** — the UI never falls back to `actorKey`/UUID.

## 3. Extended projection & client types

- `libs/edge-consolidation/src/types.ts`: add `kind` + `displayName` (+ optional `initials`) to `ActorRef` / `PresenceEntry` / `ActivitySummaryItem`. Keep `humanActorId`/`agentInstanceId`/`edgeAgentLabel` as internal keys only.
- `libs/edge-consolidation/src/projections.ts`: `projectPresence` / `projectActivitySummary` take a new optional `resolve: Map<humanActorId, {displayName, kind}>` argument for the **live (member)** case, and fall back to **event-carried** `displayName`/`kind` for guest/agent. `filterTrail` unchanged (keys on `humanActorId`).
- `apps/core-api/src/edge/edge.service.ts`: `getPresence`/`getSummary` build the `resolve` map from `User` (members present) before calling the pure projection (the lib stays DB-free — Principle III).
- `apps/web/src/api/warroom.ts`: `Presence`/`Activity` gain `displayName`, `kind`, `initials?`.
- `libs/scribe/src/types.ts` + `postmortem.ts`: `ParticipantSection` gains `displayName`/`kind`; populated via the same resolution.

## 4. Event payload rules (event-sourced)

Existing edge events (`libs/edge-consolidation/src/events.ts` `base()`): keep `{ humanActorId, agentInstanceId, edgeAgentLabel, at }`.

- **Members**: do **not** add `displayName` to payloads — resolve live (D3).
- **Guests & agents**: `edge.participant.joined` (the join event) MUST carry `{ displayName, kind }` (guest) / `{ agentDisplayName }` (agent); projections carry these forward exactly like `edgeAgentLabel` is today.
- `edge.ticket.redeemed` payload gains `kind` (`member` vs `guest`) so the guest path is auditable.
- **Guest-join setting** changes emit an audit entry (existing audit interceptor / event) `{ actor, action:'org.guest_join.changed', target: organization, before, after }`.

Sanitization: `displayName`/`agentDisplayName` — trim; require ≥1 letter; cap length (e.g. 60); strip/escape control chars & markup at render; never interpolated into any agent prompt (FR-019).

## 5. Widget build state (US5)

`WidgetStatus` (`apps/web/src/widgets/types.ts`): `'pending' | 'rendered' | 'no-data' | 'failed'`.
- Represent **building** as `pending` rendered with a **skeleton/shimmer** (WidgetCard already badges `pending` as "building…"). Optionally add an explicit `'building'` value if we must distinguish "queued" from "codegen running" — additive, threaded through `projectWidgets.ts` + `useLiveWidgets.ts` merge.
- Transition (existing events, `projectWidgets.ts`):
  `agent.widget.requested` → **building** (pending, skeleton on canvas + chat "building …")
  → `agent.widget.codegen` / `validated` → still building (narrate tool/query)
  → `agent.widget.executed` → **rendered** (data; chat "Added … → …")
  → `agent.widget.failed` → **failed** (skeleton cleared; failure in trail).
  Edge equivalent: `edge.widget` build start → rendered.

## 6. Access grant / session (auth) — shapes

- **Native session JWT** (unchanged): `iss=landfall-core`, HS256, `{sub,email}`, 1h.
- **Keycloak access token** (NEW acceptance): `iss=${KEYCLOAK_URL}/realms/landfall`, RS256/JWKS, standard claims; `sub` maps to a `User` (by `keycloakSub`/`email`).
- **Edge session** (unchanged shape, extended): `aud=landfall-edge`, `edge:{slug,incidentId}`; now also minted for **guests** with `kind:'guest'` + pseudo `sub=guest:<uuid>` and a limited capability set.
- **CLI token cache** (client file): `{ access_token, refresh_token, expires_at, iss }` at `~/.config/landfall/credentials.json` (`0600`).

Capability matrix (enforced server-side):
| capability | member | guest | agent (edge) |
|---|---|---|---|
| join / heartbeat / presence / summary | ✅ | ✅ | ✅ |
| post finding / hypothesis / query / **propose** action | ✅ | ✅ | ✅ |
| execute remediation | ❌ (separate human approval) | ❌ | ❌ |
| change org settings (guest-join, SSO…) | admin only | ❌ | ❌ |
| cross-incident / cross-tenant | ❌ | ❌ (single incident) | ❌ (single incident) |
