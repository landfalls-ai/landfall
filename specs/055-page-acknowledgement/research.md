# Research: Page Acknowledgement

## R1: How the Slack "one-click" ack link is authenticated

**Decision**: Mint a short-lived, single-use, signed JWT (via `jose`, the library `apps/core-api/src/edge/edge-share.service.ts` already uses for feature 021's join tickets) at the moment the page is drafted/sent. Claims: a dedicated audience (e.g. `landfall-oncall-ack-ticket`, mirroring `EDGE_TICKET_AUDIENCE`'s naming), plus `incidentId`, `responderId`, and `resolutionSeq`. The Slack DM's action link points at a redemption endpoint carrying this token; redemption verifies signature + audience + expiry, then checks the incident's own timeline for an existing `oncall.page.acknowledged` at that `(responderId, resolutionSeq)` before appending (R2) — the same event acts as both the record and the single-use guard, so no separate "consumed ticket" table is needed.

**Rationale**: `EdgeShareService` is the direct, working precedent in this codebase for "a link a specific person can click without a prior session, scoped narrowly, single-use, event-sourced" — reusing its library and claim-shaping approach means zero new dependency and a reviewer-familiar pattern. A short TTL (the story doesn't specify one; 24h is proposed as a reasonable default long enough to survive a slow page-check but short enough that a leaked link isn't a standing risk — recorded as an assumption, not re-litigated here) bounds exposure if a DM is forwarded or a Slack workspace is compromised.

**Alternatives considered**:
- A Slack Block Kit interactive button requiring the Slack Events API `block_actions` interactivity subscription — rejected for this story: no interactivity endpoint exists anywhere in the codebase today (verified: `grep -rln "block_actions\|action_id" apps/core-api/src libs/` returns nothing), so adding one is materially more infrastructure than a plain signed link, for the same one-click outcome. A future story could upgrade to a native Slack button without changing this story's event/idempotency contract.
- A short numeric/alphanumeric one-time code the responder must type — rejected: violates the story's explicit "one-click" requirement (FR-002) by requiring the responder to copy a code somewhere.

## R2: Idempotency mechanism — no new "consumed" table

**Decision**: Reuse the timeline-identity-check pattern feature 048 established for `voice.segment`'s `utteranceId` (and #207's task T021a `recordAction` idempotency): before appending `oncall.page.acknowledged`, query the incident's timeline for an existing event of that type with matching `(responderId, resolutionSeq)`; if found, no-op (return success without a second append).

**Rationale**: This is the established, DB-durable, multi-replica-safe (Principle III) idempotency mechanism already used at least twice in this codebase for exactly this shape of problem ("at-most-once append triggered by an external, potentially-repeated action"). It costs one extra read on the append path, already paid elsewhere for the same reason, and needs no new schema.

**Alternatives considered**:
- A Redis-based dedup key — rejected: introduces new stateful infrastructure and a new failure mode (Redis outage silently permitting a duplicate) for a guarantee the timeline already provides for free; also inconsistent with feature 048/#207's already-established convention.
- Marking the JWT ticket itself "consumed" in a new table (mirroring how some OAuth ticket systems work) — rejected as redundant: the ticket's claims already fully determine which event to check for; a second table doing the same at-most-once job as the event-existence check is pure duplication.

## R3: Where `'acknowledged'` sits in `JoinStatus`'s ordering

**Decision**: Extend `JoinStatus` from `'not-joined' | 'joined-present' | 'joined-left'` to include `'acknowledged'`, computed in `joinStates()` as: if the responder has *not* joined presence at all (today's `'not-joined'` case) AND has an `oncall.page.acknowledged` event for the *current* `resolutionSeq`, report `'acknowledged'` instead of `'not-joined'`. Any join-derived state (`'joined-present'`/`'joined-left'`) takes precedence over a mere acknowledgement, per the spec's explicit ordering (US3 Scenario 2) — presence is a strictly stronger, more current signal than a click that may be stale.

**Rationale**: `joinStates()` (`libs/oncall/src/join-state.ts`) is a pure function of `(roster, presence)` today; the minimal extension is to also pass it the current round's acknowledgement set and fold it in with the precedence rule the spec states explicitly. Keeping `join-state.ts` pure (no I/O) is preserved — whatever caller assembles the acknowledgement set from the timeline stays a thin wrapper, matching how `join-state.ts` already receives `presence` as data rather than fetching it itself.

**Alternatives considered**:
- A separate `ackState` field alongside `join` rather than folding into `JoinStatus` — rejected: the spec's own three-state framing (US3 SC-003: "not yet acknowledged," "acknowledged but not present," "present") is naturally one ordered dimension, and a second parallel field would let a consumer render contradictory information (e.g., `join:'not-joined', ackState:'acknowledged-and-also-somehow-joined'` — a state combination that shouldn't exist) that the single-dimension fold structurally prevents.

## R4: Round-scoping — reading `resolutionSeq` correctly

**Decision**: The "current round" for acknowledgement-relevance purposes is the incident's most recent `OnCallResolution.lookupSeq`/paging round at query time (the same `resolutionSeq` `pagingIdempotencyKey` already threads through feature 028). An acknowledgement recorded against an older `resolutionSeq` is real history (stays on the timeline, per FR-001's immutability) but is excluded from the "acknowledged" fold once a newer round exists (SC-004).

**Rationale**: This directly implements FR-005/SC-004 using data the codebase already resolves and threads (`OnCallResolution`, `resolutionSeq`) — no new sequencing concept is introduced.

**Alternatives considered**: A time-window heuristic ("ack expires after N minutes") instead of round-scoping — rejected: the spec explicitly ties reset to a new paging round (US3 Scenario 3, "starting a new paging round resets prior acknowledgements"), not to elapsed time, and a time-window would produce a false reset for a round that legitimately takes longer than N minutes to resolve.

## R5: Room-originated ack authentication

**Decision**: The room ack action rides the existing session-authenticated, tenant-scoped request path every other room action already uses (the same guard chain protecting incident-scoped mutations elsewhere) — no new authentication mechanism. Actor identity comes from the authenticated session, matched against the paged responder the same way `join-state.ts`'s `matches()` already correlates a responder to a presence/session identity (Slack handle, email, or display name).

**Rationale**: Consistency with every other authenticated in-room action; introducing a second, bespoke auth path for one button would be unjustified complexity (Principle I's "core-only engineering" spirit — the room's existing session auth is the adopted mechanism, not something to route around).

**Alternatives considered**: Reusing the same signed-ticket mechanism as the Slack path for the room button too — rejected: a responder already viewing the room has a valid session; minting and redeeming a ticket for someone already authenticated adds a redundant round-trip for no security benefit.
