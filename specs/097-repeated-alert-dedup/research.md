# Phase 0 Research: Repeated-Alert Dedup for Sources With No Stable Identity

## R1 — Reuse 068's `trigger.refired` event rather than a new one

**Decision**: A correlation-fallback attach appends the exact same `trigger.refired` event 068
defines, via the exact same `TriggersService.bumpRefireCount(org, incidentId, fingerprint)`
method 068's contract already names — passed the correlation key in place of a provider-native
fingerprint.

**Rationale**: FR-004 requires reusing 068's attach path, not a second one. An incident's visible
re-fire count is already defined as `1 + count(trigger.refired events)` — a second event type
for "attached via correlation instead of fingerprint" would split that count across two event
types and force every downstream reader (the incident detail view, the manager brief, the
postmortem) to know about a distinction that has no user-visible meaning: an on-call responder
does not care whether the second delivery matched by exact alarm name or by a best-effort window
correlation, only that it's the same outage.

**Alternatives considered**: A distinct `trigger.correlated` event, so a viewer could tell "exact
match" from "best-effort match" apart. Rejected — no acceptance criterion or user story asks for
that distinction, and it would be Principle IV in the wrong direction (a genuinely new fact needs
a new event type; "the same fact, established by a different lookup" does not).

## R2 — Redis as sole state, not backed by a durable table

**Decision**: The correlation key's existence lives ONLY in Redis with a TTL equal to the dedup
window. No new Postgres table, no new migration for correlation state itself (only the one
nullable `Organization.alertCorrelationWindowSeconds` column for the per-org override).

**Rationale**: 068's `alert_fingerprint_links` table is durable because its job is "does an
incident's identity outlive being open" — a fact worth keeping even across a Redis restart, since
a provider-native id is exact and permanent. This feature's correlation key is different in kind:
it is a best-effort, intentionally time-bounded guess for sources with no exact identity at all,
and the spec's own User Story 1 Scenario 3 requires the window to lapse even while the incident is
still open — a durable link would fight that requirement, not support it. Losing correlation state
on a Redis restart has exactly one consequence — an extra incident is opened for what might have
been the same outage — which is precisely FR-008's accepted, safe failure direction. Building a
durable table for genuinely ephemeral, best-effort state would be the wrong tool for what it is
guarding, and would need its own sweep/expiry job that 068's table doesn't need (its rows are kept
forever, by design).

**Alternatives considered**: A short-lived Postgres table with a cron sweep, mirroring
`voice_recordings`' TTL pattern. Rejected — adds a migration, an RLS-protected table, and a sweep
job for state whose entire value is "the last N minutes," which Redis's native `EXPIRE` already
gives for free, with no additional moving part.

## R3 — Correlation key derivation

**Decision**: `sha256('<tenantId>:<source>:<entity.kind>:<entity.id>:<severity>')`, computed from
the ALREADY-RESOLVED entity and severity (`resolveTrigger()`'s own output, called once per
delivery regardless), not from raw provider fields.

**Rationale**: `resolveTrigger()` already turns each source's own heterogeneous raw fields into
one canonical `entity`/`proposedSeverity` shape — reusing its output means the correlation key
derivation needs zero source-specific branching and automatically inherits whatever entity
resolution already does for a genuinely no-identity payload (a free-text summary resolves to
whatever entity `resolveTrigger` extracts from it today; this feature does not change that
resolution, only correlates on its result). Including severity in the key is what satisfies
FR-010/User Story 3: two deliveries for the same entity but a materially different severity read
as two different problems (e.g., "elevated latency" vs. "total outage" on the same service),
rather than being silently folded together.

**Alternatives considered**: A hash of the full raw payload. Rejected explicitly by the spec's
own Edge Cases — near-identical but not-identical raw payloads (a timestamp field, a request id)
would never re-match, defeating dedup entirely; the opposite failure from what's needed.
Including only `entity`, dropping severity. Rejected — two genuinely different incidents on the
same entity (a brief blip vs. a sustained outage) would incorrectly collide, which is exactly the
over-grouping SC-005 tests against.

## R4 — Concurrency: Redis SET NX + placeholder, not a distributed lock library

**Decision**: `SET correlation:<key> "pending:<requestId>" NX PX <window_ms>`. On NX failure (key
exists), read the current value: if it is a real incident id, attach to it; if it is still a
`pending:` placeholder (a concurrent request is mid-creation), poll with a short bounded backoff
(mirrors no existing precedent needed — this is a bounded, best-effort wait, not a lock a caller
holds). The creator overwrites the placeholder with the real incident id via `SET ... KEEPTTL`
once the incident is created, preserving the original window's expiry rather than resetting it.

**Rationale**: This is the same SET-NX-as-mutex shape `SloBurnRateCache`'s `TICK_LOCK` already
uses in this codebase (compare-and-release via a small Lua script), extended with a
readable-placeholder value so a loser of the race can find the winner's result directly instead
of merely knowing "someone else is handling it." No new library (`ioredis` alone is sufficient —
Redis's own atomicity guarantees the correctness, per FR-007/SC-002).

**Alternatives considered**: `pg_advisory_xact_lock`, matching 068's own mechanism exactly.
Rejected for this feature specifically because it would put the fallback path back on the
Postgres/transactional critical path this feature exists to keep off — 068's mechanism is correct
for its own durable, identity-based case, but this feature's correlation state was deliberately
chosen not to need a database write at all (R2); adding one back here just to get a lock would
undercut that decision for no benefit, since Redis alone already gives the needed atomicity.

## R5 — Per-org window configuration surface

**Decision**: `Organization.alertCorrelationWindowSeconds Int?` (nullable; `NULL` = platform
default), read and written through the existing org-settings admin route family
(`PATCH /o/:slug/settings` or the nearest existing sibling, resolved at implementation time by
grepping the actual current route table), exactly mirroring `guestJoinEnabled` and
`onCallHandoffWarningMinutes`'s existing precedent.

**Rationale**: FR-005 requires per-org configurability with a stated platform default — the
existing nullable-column-with-platform-default pattern already solves this twice in this codebase
with zero new config subsystem. A platform default of 5 minutes is proposed: long enough to
absorb a webhook-retry storm or a flapping threshold (the failure modes named in #322's own
"gap" section), short enough that two genuinely different outages on the same entity within the
same few minutes are still a real, if rare, risk the operator can shorten per-org if it proves too
generous for a specific noisy integration.

**Alternatives considered**: A single platform-wide env var with no per-org override. Rejected —
the source story's own acceptance criteria explicitly ask for "bounded and configurable," and a
noisy vs. quiet alert source varies per tenant, not per deployment.

## R6 — Ordering relative to 068's fingerprint step

**Decision**: This feature's correlation check runs ONLY inside the exact branch 068's own
contract already defines as "a `NormalizedTrigger` with no fingerprint... skips this step
entirely" — i.e., strictly after 068's fingerprint computation has already run and yielded
nothing, never before it and never as an alternate/competing check.

**Rationale**: FR-001/SC-006 require this feature to never activate for a source 068 already
covers. Sequencing after 068's own attempt, rather than duplicating "does this source have an
id" logic independently, means the two features can never disagree about which one owns a given
trigger — there is exactly one place (068's fingerprint presence/absence) that decides, matching
this codebase's repeated "derived, not hand-tagged, so it can't drift" pattern (e.g., story #276's
`readable` derivation, story #090's `egressCapable` derivation).
