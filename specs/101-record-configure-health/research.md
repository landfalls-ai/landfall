# Phase 0 Research: Record Health at Configure Time

## R1: Where exactly to add the write

**Decision**: Add one `await this.store.recordHealth(tenantId, id, connectionId, check.status, check.checkedAt)` call inside `IntegrationsService.configure()` (`apps/core-api/src/integrations/integrations.service.ts`), placed immediately after the existing `await this.store.save(tenantId, {...})` call (currently ending at `:258`), guarded by the same `if (VERIFY_BEFORE_SAVE.has(id))` condition already wrapping the verification at `:239-246`.

**Rationale**: `check` (the `HealthResult` from `registry.runHealthCheck`) is already in scope at that point in the function and, by the time execution reaches the save, is guaranteed to have `status === 'connected'` — the `if (check.status !== 'connected') throw ...` at `:241-245` means any other outcome never reaches `save()` at all. So the write is unconditionally `'connected'` with `check.checkedAt` as the timestamp — no branching needed on the health value itself, only on whether verification happened for this provider at all (FR-004).

**Alternatives considered**: Calling the existing `healthCheck()` method a second time right after save — rejected outright, this is exactly the "second, competing notion of health" the issue and FR-008 explicitly forbid, and it would perform a second real outbound call to the provider for information the code already has from the first one. Making `recordHealth` a side effect inside `ConfigStore.save()` itself — rejected: `save()` is called by every configuration path including providers with no verification step, so `save()` cannot know whether a `check` result exists without being handed one, and threading an optional health result through the generic `ConfigStore` port's `save()` signature would widen a port that every other implementation (and the in-memory test double, if any) would need to account for, for a concern that belongs to the one caller (`configure()`) that has the information — a single extra call at the call site is simpler and more local than widening a shared port.

## R2: Confirming the "never invent a status" asymmetry has no gap

**Decision**: No special-case logic is needed to enforce FR-004 (a non-`VERIFY_BEFORE_SAVE` provider must keep reading "never checked") — it holds by construction, because the new `recordHealth` call sits inside the same `if (VERIFY_BEFORE_SAVE.has(id))` block the verification itself is already inside. A provider outside that set never executes the block, so `check` is never computed and `recordHealth` is never called for it.

**Rationale**: Verified by reading the full `configure()` method (`:201-260`) rather than assumed — there is exactly one verification call site and exactly one place a `check` variable exists, both inside the same conditional. Placing the new call inside that same conditional, rather than duplicating the `VERIFY_BEFORE_SAVE.has(id)` test a second time, means there is only one place that decides "was this provider verified," matching the spirit of FR-008 (one mechanism, not a parallel decision).

## R3: Reconfiguring an existing connection (User Story 3 / FR-006)

**Decision**: No special handling required — `store.recordHealth()` (`apps/core-api/src/integrations/prisma-config-store.ts:216-229`) is already an unconditional `updateMany` on the connection's row, so calling it again on a reconfigure simply overwrites `lastHealthStatus`/`lastHealthCheckAt` with the newest values, exactly matching FR-006's requirement with zero additional code.

**Rationale**: Confirmed by reading `recordHealth`'s implementation — it takes an explicit `status`/`at` pair and writes them unconditionally (its only defensive behavior is that `updateMany` naturally no-ops for a connection that doesn't exist, which is not this story's case since `configure()` always calls it after a real `save()`). `configure()` already updates-in-place on a reconfigure (the method's own header comment, `:195-199`, notes the default connection id makes an existing configuration "UPDATED IN PLACE by an unchanged caller"), so the health write naturally rides the same update-in-place path.

## R4: Interaction with sibling story #325 (scheduled sweep)

**Decision**: No interaction to design for. Both this story and #325 (`specs/100-credential-reverify-sweep/`) call the same underlying `store.recordHealth()` write, from two different, independent callers (`configure()` here; a new scheduled sweep there). Whichever ran most recently simply holds the current `lastHealthCheckAt`/`lastHealthStatus` — the same "last writer wins" semantics `recordHealth()` already has for its one existing caller (the manual re-check endpoint) plus this story's new one.

**Rationale**: Confirmed there is no ordering dependency between the two stories: this story's change is self-contained inside `configure()` and requires nothing from #325 to be correct or complete on its own, and #325's sweep requires nothing from this story either (it calls the same store method directly). Recorded here only so a future reader doesn't go looking for a coordination mechanism that was deliberately not built, because none is needed.
