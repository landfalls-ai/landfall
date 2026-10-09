# Research: Classification-aware on-call routing

**Feature**: `640-classification-routing` | **Spec**: [spec.md](./spec.md)

Every decision below cites the live source it was verified against — `dev` at commit `291fb8b5`
(the worktree's base), plus `specs/639-incident-classification/contracts/
incident-category-read-contract.md` for the classification read contract. No decision here is
taken on the strength of the epic/story text alone where the live code could be checked instead.

## R0: Mandatory senior design review (2026-09-11) — findings and resolutions

An adversarial senior design review (a more capable model, per constitution v1.3.0) ran against
the original plan/research/data-model/contracts before `/speckit.tasks`. It found 3 must-fix
(one, M1, critical — the original design silently made the escalation sweep SKIP the newly-mapped
policy's level 1, or stop escalating entirely, on the exact "human confirms category mid-incident"
scenario that is this epic's own headline case), 7 should-fix, and 5 nits. Every finding below is
resolved; nothing was deferred. This section is the authoritative record of what changed and why —
R1-R7 below are the ORIGINAL research and are read through these corrections where they conflict.

**M1 (CRITICAL) — resolved via option (a): scope the attempted-level fold by CHAIN IDENTITY, not
just `resolutionSeq`.** `buildEscalationChain` renumbers any chosen chain's levels `1..N`
(`libs/oncall/src/escalation.ts`), but `attemptedEscalationLevels`'s fold — the thing
`resolveNextEscalation` uses to find "the next un-paged level" — was scoped only by
`resolutionSeq` (the paging ROUND), never by which CHAIN produced a given attempt. Escalate once
on the default chain (marks level 1 attempted) → a human confirms `security` mid-round → the sweep
resolves the security policy's chain → `resolveNextEscalation` sees level 1 already in the
attempted set (the DEFAULT chain's level 1, but the same integer) → jumps straight to the security
chain's level 2, silently skipping the security primary on-call — the exact person this epic
exists to reach. Rejected option (b) (freeze the chain for the round, apply a confirmation only to
the NEXT round): cheaper, but it directly contradicts SC-005/FR-008 and this spec's own
Clarification reason 3 ("the very next sweep tick picks up the category-specific policy") — it
would require rewriting both to a materially weaker guarantee, which is not this feature's intent.
Option (a) is the fix, landed as:

1. A new exported pure function, `chainIdentity(chain: Pick<EscalationChain, 'source' |
   'providerId' | 'policyRef'>): string` (`libs/oncall/src/escalation.ts`) — a stable identity for
   "which specific chain", e.g. `provider-policy|pagerduty|PSEC001` vs `provider-policy|pagerduty|
   PDEFAULT`, distinct from mere `chain.source`.
2. `attemptedEscalationLevels(events, resolutionSeq?, chainId?)` gains a THIRD optional parameter
   (mirroring how `resolutionSeq` itself was added as an optional, back-compat parameter in feature
   056/research.md R8): when supplied, an `oncall.escalation.paged` event only counts as "attempted"
   for THIS chain when its own `chainSource`/`policyRef`/`providerId` (already recorded flat on the
   event's payload by `escalationPagedEvent` — no new field needed) match `chainId`. Omitted
   preserves the exact old, chain-blind fold — every existing test and caller that does not pass it
   is byte-identical.
3. `resolveNextEscalation(chain, events, resolutionSeq?, chainId?)` gains the same fourth,
   optional parameter and forwards it to `attemptedEscalationLevels` unchanged. It is NOT derived
   automatically from `chain` inside the function — a caller must compute and pass it explicitly
   (via `chainIdentity(chain)`) to opt in. This keeps every existing caller/test (none of which pass
   it) byte-identical by construction (FR-002), and is the ONLY new parameter surface on this pure
   lib — `buildEscalationChain` itself is untouched, satisfying #645's explicit constraint.
4. **The one new call site that opts in**: `EscalationSweepService.sweepIncident` computes
   `chainId = chainIdentity(chain)` right after building `chain` (unconditionally — for the
   org-fallback/no-category case `chainId` is constant across every tick, so this is a no-op for
   every org that configures no category mapping) and passes it into `resolveNextEscalation`.  The
   sweep's SEPARATE, pre-existing `attemptedEscalationLevels(roundEvents, resolution.lookupSeq)`
   call (used only to gate escalation TIMING — "has the current outstanding page gone unanswered
   long enough" — `escalation-sweep.service.ts` lines ~178-209) is deliberately left un-scoped by
   chain: it answers "how long has this round been going", which must stay based on whatever was
   actually, most recently paged regardless of which chain sent it, or a category switch would
   either force an immediate re-page (bypassing the timeout that's still protecting against
   escalation storms) or, worse, silently reset the clock to the round's original open time. Only
   the LEVEL-SELECTION fold (inside `resolveNextEscalation`) needed chain-scoping — the M1 bug was
   about WHICH level gets selected, not about escalation cadence.
5. **The escalation-exhausted dedupe check gets the same scoping, for the same reason.**
   `sweepIncident`'s "already recorded a `chain-exhausted` for this round" check
   (`escalation-sweep.service.ts` ~217-224) now also compares the candidate event's own
   `chainSource`/`policyRef` against the CURRENT chain's, not just `resolutionSeq` — otherwise an
   org-fallback chain's earlier exhaustion in the same round would incorrectly suppress recording a
   LATER, genuinely-distinct exhaustion of a newly-selected category policy. Small, same-root-cause
   fix; `escalationRefusedEvent`'s dedupe is untouched (a standing-approval refusal is an org-level
   fact, not a chain-scoped one).
6. **`escalationIdempotencyKey` gains chain identity too — but ONLY for a `provider-policy`
   chain, never for `org-fallback`.** Without this, a responder who happens to sit at level 1 of
   BOTH the default chain and a category-mapped chain (or, more generally, two different
   category-mapped chains reusing a level-1 person) would compute the identical idempotency key for
   both chains' level-1 pages — `sendEscalationPage` would see the OLD chain's page already
   drafted, return `drafted-only` without ever appending a NEW `oncall.escalation.paged` event for
   the NEW chain, and the new chain's level 1 would look "never attempted" FOREVER (an infinite,
   silent retry-without-progress loop on every sweep tick — worse than the original bug). Fixed by
   giving `escalationIdempotencyKey` a fifth, optional `chainId?: string` parameter
   (`libs/oncall/src/paging.ts`): `{incident}:{responder}:{round}:L{level}` when omitted (byte-
   identical to today for every existing test and for every `org-fallback` page, since org-fallback
   chain identity is deployment-constant — this feature never changes it), or
   `{incident}:{responder}:{round}:L{level}:C{chainId}` when supplied. `OnCallService.
   sendEscalationPage` computes and passes it ONLY when `args.chainSource === 'provider-policy'`
   (`chainIdentity({source: args.chainSource, policyRef: args.policyRef, providerId:
   args.providerId})`) — deliberately never for `org-fallback`, because `org-fallback` is the ONLY
   chain source any real, currently-open incident on `dev` has ever actually used (research.md R2:
   `policyLevels` has always been `undefined` before this feature), so changing ITS key format would
   risk re-paging every in-flight incident's already-escalated responders the moment this feature
   deploys — a real deploy-safety hazard, not merely a style choice. A brand-new `provider-policy`
   page (only possible starting with this feature) has no such legacy key to collide with, so it is
   free to carry the extra distinguishing suffix from day one.

**M2 — resolved: thread `categoryEscalationPolicies` through the real `OnCallReadPort`, not
through `IntegrationsService.configWithSecrets` (private).** The original plan's
`resolveCategoryEscalationPolicy` had no legal way to reach the new config field — the only handle
`OnCallService` has onto per-tenant PagerDuty config is `IntegrationsService.onCallReadPort(slug)`
→ `OnCallReadPort`, whose only config-derived member was `defaultEscalationPolicyIds()`. Fixed by
extending the actual port, provider-neutral by construction (the port already carries no vendor
literal beyond string ids):
- `OnCallProvider.categoryEscalationPolicyId(category: string, ctx: OnCallProviderContext):
  Promise<string | undefined>` (`libs/integrations/src/oncall-provider.ts`) — mirrors
  `defaultEscalationPolicyIds()`'s own "collapses not-configured and not-mapped to the same
  `undefined`, never throws for that" contract.
- `OnCallReadPort.categoryEscalationPolicyId(category: string): Promise<string | undefined>` +
  `bindOnCallReadPort` wiring it through (`libs/integrations/src/capability-ports.ts`).
- `PagerDutyOnCallProvider.categoryEscalationPolicyId` (`apps/core-api/src/oncall/pagerduty-
  oncall-provider.ts`) — resolves the tenant's config the same way `defaultEscalationPolicyIds`
  already does, parses `categoryEscalationPolicies` via the shared parser (below), looks up
  `category`.
- `InMemoryOnCallProvider.categoryEscalationPolicyId` (`apps/core-api/src/oncall/in-memory-oncall-
  provider.ts`) — a new `InMemoryOnCallSeed.categoryEscalationPolicies?: Record<string, string>`
  seed field, sibling to the existing `defaultEscalationPolicyIds` seed field.
- Test fakes updated: any positional/structural fake of `OnCallProvider`/`OnCallReadPort` in
  `oncall-schedule.spec.ts` / `oncall-handoff-sweep.service.spec.ts` (and any other spec
  constructing one) gains this member.

**Where the parser actually lives (correction to the original contract doc, which put it in
core-api).** `libs/integrations` cannot depend on `apps/core-api` (wrong dependency direction), but
BOTH `pagerduty-adapter.ts`'s new `validateReferences` (libs/integrations) and
`PagerDutyOnCallProvider.categoryEscalationPolicyId` (apps/core-api) need the identical parse of
the same raw string — #644's own constraint explicitly warns against fragmented/duplicated parsing.
So the canonical `parseCategoryEscalationPolicies` is exported from `libs/integrations/src/
pagerduty-adapter.ts` (co-located with the field it parses and the validation hook that also needs
it) and `apps/core-api/src/oncall/pagerduty-oncall-provider.ts` imports it directly from
`@landfall/integrations` rather than redefining it — one parser, not two that can drift.

**`providerId: 'pagerduty'` nit, folded into the M2 fix**: every new signature above uses
`providerId: string`, never a `'pagerduty'` literal type — `resolveCategoryEscalationPolicy`'s
return type is `{ policyRef: string; providerId: string; levels: EscalationLevel[] }`, taking
`providerId` from `port.providerId` (whatever provider actually answered), matching how
`buildEscalationChain`'s own `providerId?: string` input has always been provider-neutral.

**M3 — resolved: `validateReferences` is now also called from `patchConfig`, against the MERGED
(and secret-completed) config.** The original plan wired the new hook only into
`configureForTenant`; `IntegrationsService.patchConfig`
(`PATCH .../integrations/:id/connections/:connectionId/config`) shallow-merges arbitrary
non-secret keys and ran only `checkUrlFields` — the exact bug class epic #331's own senior review
already caught once as its M1 (there is a code comment in `integrations.service.ts` recording that
prior finding). `categoryEscalationPolicies` is a non-secret text field, so an admin using
`patchConfig` to add ONLY a category mapping (the realistic path for "add a mapping without
re-entering the PagerDuty API token", since secrets are never returned to a client — see
`patchConfig`'s own header comment) would bypass validation entirely. Fixed:
`patchConfig` now also calls the adapter's `validateReferences?.()` hook, AFTER `checkUrlFields`
(S4), against `{ ...existing.secrets, ...existing.nonSecrets, ...partial }` — not just `merged`
(`{ ...existing.nonSecrets, ...partial }`) — because `validateReferences` needs `apiToken` (a
secret) to call PagerDuty, and `patchConfig` never receives a resubmitted secret (mirrors
`healthCheck`'s own existing "verify what's stored" merge, `{...stored.nonSecrets,
...stored.secrets}`, for exactly the same reason).

**S1 — resolved: the category-policy resolve moved to AFTER the outstanding-timeout gate.** The
original plan's pseudocode built `chain` (including the live PagerDuty `readEscalationPolicy` call
and its responder-widening Slack lookups) BEFORE `sweepIncident`'s `if (!outstanding) return` gate,
meaning a category-mapped incident would pay that live-API cost on EVERY MINUTE TICK regardless of
whether a page was even possible. Fixed: `sweepIncident` computes `outstanding` FIRST (exactly as
it does today, unchanged), and only calls `resolveCategoryEscalationPolicy` (and therefore only
builds a `provider-policy` chain) once it already knows a page might actually go out this tick.

**S2 — resolved: category/categoryConfirmed are threaded from `sweepTenant`'s existing read, not a
third `getState()` call, and the read is error-handled.** `sweepIncident` already re-loads the
timeline twice per tick (`assembleJoinState`, `timeline()`); a third full `getState()` call just to
read `category`/`categoryConfirmed` would be a real, avoidable cost repeated for every open incident
every minute. Both fields are already plain columns on the `Incident` read-model row (`#639`), and
`sweepTenant`'s own `tx.incident.findMany({ where: {...}, select: { id: true } })` already visits
every row this tick needs — extending its `select` to `{ id: true, category: true,
categoryConfirmed: true }` gets both fields for free, no extra query, and threads them into
`sweepIncident(slug, incidentId, category, categoryConfirmed, config, approvalStatus)` as plain
parameters. `resolveCategoryEscalationPolicy` itself is wrapped in `.catch(() => undefined)` at the
call site (research.md R5's already-stated failure posture) — the missing `.catch` the review
flagged was on a DIFFERENT, pre-existing `getState()` call this fix removes entirely, so the gap is
closed by removal, not by adding error handling to a call that no longer exists.

**S3 — resolved: PagerDuty is NOT added to `VERIFY_BEFORE_SAVE`, and the new
`validateReferences` hook itself only rejects on a genuine NOT-FOUND.** `readEscalationPolicy`'s
existing throw sites (`libs/integrations/src/pagerduty-adapter.ts`) now attach a `status?: number`
property to the `Error` they throw (alongside the existing message text — no behavior change for
any existing catcher that only reads `.message`), so `validateReferences` can distinguish a genuine
`404` (policy id does not exist — REJECT) from anything else — a 5xx, a network error, a thrown
`apiToken required` (`patchConfig`'s merge always supplies the stored token, but this stays
defensive) — which is treated as "could not verify this tick, don't punish the save for it" and
passed through. This is a deliberate, narrower posture than `VERIFY_BEFORE_SAVE` (which fails
closed on ANY non-`connected` health result): a transient PagerDuty hiccup or a momentarily-rotated
token must never block saving an unrelated field on an already-working connection, matching the
plan's own care (§ Constraints) not to surprise an org the way `VERIFY_BEFORE_SAVE` intentionally
does for a first-time connect.

**S4 — resolved: hook ordering.** Both `configureForTenant` and `patchConfig` call
`checkUrlFields` FIRST, then `validateReferences` — the SSRF address/scheme boundary (epic #331)
always runs before any adapter-specific reference check, so a future adapter's own
`validateReferences` can never be reached ahead of it.

**S5 — resolved: an explicit FR for the docs-site update.** Added FR-013 (spec.md) — a short
mention of `categoryEscalationPolicies` on the existing PagerDuty docs-site setup guide
(`apps/docs/src/pages/integrations/PagerDuty.tsx`). R7 below already correctly scoped this as "not
a new Integration DoD gate" (no new provider, no new capability); FR-013 just gives it a task to
trace to, per the review's finding that nothing in FR-001..FR-012 covered it.

**S6 — resolved: the epic's own "so that" motivation reconciled against the actual scope
boundary.** #645's issue text motivates this whole epic with "so the right people get paged
without anyone having to manually look up and supply a policy ID" — but the only real caller this
feature wires (`EscalationSweepService`, confirmed by R2's own grep) is the ESCALATION path, never
the initial/current-on-call page (`OnCallService.pageResponders`, which resolves via
`projectRoster()`/a live on-call query and never calls `buildEscalationChain` at all — R2, FR-012).
Recorded explicitly rather than left as an unspoken gap: this epic's shipped outcome routes
escalation LEVELS 2+ (once a first, generic page has already gone unanswered) to the category's own
policy — it does not change who receives the VERY FIRST page when an incident opens. That first
page still goes out via whatever the existing "current on-call" mechanism already resolves,
unaffected by category. A future feature that wants the epic's literal opening promise (route the
FIRST page by category too) would need to wire category-awareness into `pageResponders`'s own
resolution path — a distinct, not-yet-scoped piece of work, out of bounds here per FR-012.

**S7 — resolved: recorded explicitly as an assumption (spec.md Assumptions), not left implicit
only in the Clarifications' reasoning.** `TRIGGER_SOURCE_CATEGORY_MAP` has zero `security`-mapped
sources today (verified: grepped for the map's definition) — auto-suggestion of `category:
'security'` is each individual security-vendor epic's own future job (#641/#627/#630), not
anything this feature or #639 does. Combined with FR-006's `categoryConfirmed` gate, User Story 2's
flagship scenario requires a HUMAN to manually classify the incident before escalation fires —
always, today, for every org — not an automatic consequence of a signal. Not a defect; recorded so
neither User Story 2 nor SC-002 is misread as "auto-classification alone triggers this."

**Nits, all addressed:**
- Stale line citation: `integrations.controller.ts`'s `@RequirePermission('admin', …)` guard is
  the class-level decorator spanning lines ~59-61 (`@Controller`/`@UseGuards`/`@RequirePermission`
  on three consecutive lines) — cited as a range below rather than a single, driftable line number.
- `providerId: 'pagerduty'` literal type — removed; folded into the M2 write-up above.
- The paging-notification body line (R6 below) gates on `routedPolicy.category` being PRESENT,
  not on `chainSource === 'provider-policy'` alone — `chainSource` alone would misfire once a
  future feature wires the pre-existing, category-agnostic default-policy branch (`policyLevels`
  set with no category involved at all), which is also `'provider-policy'`-sourced but has no
  classification reason to report. `data-model.md` §4's `routedPolicy` shape already made
  `category` a required field of that object precisely so its mere presence is the gate — this nit
  is a documentation clarification, not a code change.
- Strict-at-save / lenient-at-read for a malformed `categoryEscalationPolicies` entry: explicit
  and intentional — save-time (`validateReferences`, and syntax validation in `validateConfig`'s
  companion parse) is STRICT (reject rather than store anything ambiguous, per FR-003); read-time
  (`parseCategoryEscalationPolicies`, called on every sweep tick) is LENIENT (an unparseable stored
  value degrades to an empty map rather than throwing, per data-model.md §2's "defensive parsing
  posture" — a stored value must never crash the sweep for a whole tenant). These are different
  moments with different failure budgets on purpose, not an inconsistency.
- Category-key case sensitivity: `category` values are matched case-sensitively, exactly as
  `Incident.category` itself is stored and compared throughout #639 (an open string, never
  normalized) — `'Security'` and `'security'` are different keys. This feature does not introduce
  normalization #639 itself doesn't have; an org that fat-fingers the case in its mapping sees the
  category-with-no-mapping fallback (FR-007), not a silent partial match.

## R1: The #639 read contract — confirmed, and its own explicit handoff to this feature

**Decision**: Consume `category`/`categoryConfirmed` exactly as published in
`incident-category-read-contract.md` §2 and re-verified directly against
`apps/core-api/src/incidents/incident-events.ts`/`incidents.service.ts` on current `dev`:
`category: string | null` (open string, never a closed enum at the read-model type level),
`categoryConfirmed: boolean`, invariant-enforced-in-the-fold `categoryConfirmed === false` whenever
`category === null`. Both fields ride `IncidentView` (`toIncidentView`), reaching
`GET /orgs/:slug/incidents/:id/state`, `GET /orgs/:slug/incidents` (list), and the incident-creation
response.

**Rationale**: This is not merely consistent with the epic description — the #639 contract
document *explicitly names this feature* (§2.1: "e.g. #640's routing MUST decide for itself \[...\]
whether an unconfirmed suggestion is enough to route on\[...\] This feature does not make that
call"). §5 repeats: "No routing behavior of any kind (epic #640's scope, not this one's)." This
feature is the contract's own named consumer for exactly the decision the Clarifications section of
`spec.md` makes.

**Alternatives considered**: Re-deriving the category from raw timeline events instead of the
projected `IncidentView` fields — rejected; §2.3 of the contract explicitly says a consumer needing
*why* should cite the relevant event, but reading *current state* should use the projected fields,
matching how every other routing-relevant field (`status`, `severity`) is already consumed
throughout `libs/oncall`/`apps/core-api/src/oncall`.

## R2: Where `buildEscalationChain` is actually called today — and what it is actually fed

**Decision**: The only real caller of `buildEscalationChain` in the current codebase is
`EscalationSweepService.sweepIncident` (`apps/core-api/src/oncall/escalation-sweep.service.ts:160-168`).
Verified directly (`grep -rln "buildEscalationChain"` across the repo, excluding specs): no other
production call site exists. This is the single point this feature needs to change on the
caller side.

**Correction to the epic's own framing** (verified against source, not assumed from the issue
text): the sweep does **not** currently wire the PagerDuty-policy branch at all in practice. Its own
comment says so explicitly: `policyLevels` stays `undefined` because "every org escalates via its
fallback list today" — wiring the read port there is called out in the comment as a follow-up "with
zero change to `libs/oncall`." This feature *is* that follow-up, generalized to be category-aware
from the start rather than landing a category-agnostic single-policy wiring first and a
category-aware one later.

**Rationale**: `buildEscalationChain` itself (`libs/oncall/src/escalation.ts`) needs zero changes —
its "two sources, in a fixed order, never blended" contract already accepts `policyLevels`/
`policyRef`/`providerId` as plain inputs. The work is entirely in what `sweepIncident` computes
*before* calling it, matching #645's explicit design constraint verbatim.

**Alternatives considered**: Changing `buildEscalationChain`'s own signature to accept a `category`
and an org's full mapping, resolving internally — rejected. #645 explicitly forbids this ("the pure
resolution logic is NOT changed, only what is fed into it"), and it would also break the library's
existing purity contract (`libs/oncall` performs no I/O; resolving a category → policy mapping
requires a tenant-scoped config read, which is core-api's job, not the pure lib's).

**Explicitly out of scope, confirmed by source, not just by the epic's own text**:
`OnCallService.pageResponders` (`apps/core-api/src/oncall/oncall.service.ts`, the initial/current-
on-call page) resolves against `projectRoster()` — a live PagerDuty *on-call* query, not an
escalation *policy chain* — and never calls `buildEscalationChain` at all. It is a structurally
different code path and is untouched by this feature, exactly as #645 states.

## R3: Storage for the category → policy mapping — no new migration needed

**Decision**: Add one new, optional field to `PagerDutyIntegrationAdapter.configSchema`
(`libs/integrations/src/pagerduty-adapter.ts`), alongside the existing `escalationPolicyIds` field.
Its value persists through the exact same path every other non-secret config field already uses —
`IntegrationConfig.nonSecrets` (a `Json` column, `libs/persistence/prisma/schema.prisma:1095`),
written via `partitionSecrets()`/`configureForTenant()` in `integrations.service.ts`. **No Prisma
migration is required**: unlike #639 (which added two real columns to `Incident` because
classification is per-incident state), this feature's configuration is per-org, per-provider
*settings*, which this codebase already stores as opaque JSON precisely so a new field never needs
a migration (confirmed by reading the `IntegrationConfig` model's own field comments — this is the
established pattern for provider config, not a new one invented here).

**Concrete shape**: mirror the existing `escalationPolicyIds` field's own convention — a single
comma-separated **text** field, `key: 'categoryEscalationPolicies'`, format
`<category>=<policyId>[,<category>=<policyId>...]` (e.g. `security=PABC123,billing=PXYZ789`),
parsed by a new sibling function to the existing `parseDefaultEscalationPolicyIds` (same file
pattern, same file). This is deliberately the *simplest* structurally-additive option available
today: `ConfigField.type` (`libs/integrations/src/types.ts`) is a closed union of
`'text' | 'secret' | 'url' | 'select'` — none of which is a structured key-value/list type — so
introducing a genuinely new field-widget type (and touching the generic wizard renderer that draws
every provider's config form from this schema) would be a materially larger, cross-cutting change
for a value only this one field needs. A single delimited text field costs nothing outside this one
file plus its parser, and is validated with the same rigor as any other field (R4).

**Rationale**: Story #644's own constraint — "Storage/config pattern should mirror how other
per-org integration config already persists… no new bespoke config mechanism" — is satisfied most
directly by adding to the existing schema rather than introducing a parallel table or a new field
type.

**Alternatives considered**:
- *A new `CategoryEscalationPolicy` table* — rejected: every other per-org integration setting
  (including the existing single default policy) lives in `IntegrationConfig.nonSecrets`; a
  dedicated table for only this one mapping would be exactly the "new bespoke config mechanism"
  #644 explicitly rules out, for no benefit (the mapping is small, admin-authored, and read
  infrequently — once per escalation-sweep tick per open incident, already tenant-scoped).
- *A new `ConfigField.type` (e.g. `'keyvalue'`)* — rejected for this feature: it would require
  changing the generic config-schema renderer every provider's wizard shares, a change with a much
  larger blast radius than this feature's stated scope, for a shape only PagerDuty needs today.
  Recorded here (not silently dropped) as the natural follow-up if a *second* provider ever needs a
  structured multi-value field — at that point the duplication would justify the shared type.

## R4: Validating a category-mapped policy reference — a correction to the epic's own premise

**Finding (verified against source, contradicts issue #644's stated assumption)**: Issue #644's
AC3 asks the new config to be "validated the same way the existing policy reference effectively
is — a real, resolvable PagerDuty policy, not just a stored string." **The existing
`escalationPolicyIds` field is not, in fact, validated this way today.**
`IntegrationsService.configureForTenant` → `validateConfig()` (`libs/integrations/src/validate.ts`)
only checks that *required* fields are non-empty; `escalationPolicyIds` is not even a required
field, and nothing in the save path calls `readEscalationPolicy` (or any PagerDuty API) to confirm a
supplied id resolves to a real, accessible policy. The real-resolution check the issue describes
does not exist for the field it says to mirror.

**Decision**: Build the real-resolution check the issue actually wants, scoped to the *new*
category-mapped field only — do not silently claim to be reusing a mechanism that was never there.
Add an optional adapter-level hook (`validateReferences?(config, ctx): Promise<string | undefined>`
on `IntegrationAdapter`, called from `configureForTenant` immediately after the existing
`validateConfig()` check, before persisting) that PagerDuty implements by calling its own
`readEscalationPolicy` for every policy id named in `categoryEscalationPolicies`, rejecting the save
with a clear per-id reason if any id fails to resolve to at least one usable level. This is a
generic extension point any future adapter can also use, not a PagerDuty-only special case wedged
into the generic service.

**Explicitly not done**: retrofitting this same check onto the pre-existing `escalationPolicyIds`
field. That field's behavior is unchanged by this feature — tightening it is a real, if arguably
correct, behavior change to already-shipped functionality that nobody asked for here, and doing it
as an incidental side effect of this epic risks surprising an org with an already-misconfigured (but
never-checked) default policy the next time they save unrelated PagerDuty settings. If the operator
wants the default field held to the same standard, that is a one-line follow-up once this hook
exists, tracked separately rather than smuggled into this feature's scope.

**Rationale**: Principle IV/VII discipline (published contracts kept honest) and the mandatory
senior-design-review posture (constitution v1.3.0) both require correcting a plan's premise against
the actual source rather than restating an unverified claim from the issue text as fact.

**Alternatives considered**: Validating only at read/resolution time (accept any string at save
time, fail loudly only when the sweep tries to use it) — rejected: FR-003 explicitly wants the
reject-at-save-time posture ("MUST be rejected rather than silently stored"), and failing at
escalation time would mean discovering a typo only during a real incident, the worst possible time.

## R5: Resolving a category's policy into escalation levels — reuse `OnCallService`'s existing pattern

**Decision**: Add a new method to `OnCallService` (`apps/core-api/src/oncall/oncall.service.ts`) —
e.g. `resolveCategoryEscalationPolicy(slug, category)` — that:
1. Reads the org's PagerDuty config's `categoryEscalationPolicies` mapping (via the same
   `IntegrationsService` config-read path `defaultEscalationPolicyIds()` already uses).
2. Returns `undefined` immediately if no entry exists for `category` (or PagerDuty isn't connected)
   — the caller's existing fallback path handles this, matching R2/FR-007.
3. Otherwise resolves that one policy id via `port.readEscalationPolicy({ policyIds: [id] })` — the
   exact same call `resolveSchedule` already makes (`oncall.service.ts:275`) — and widens the
   result's responders through the existing private `mapResponders()` (`oncall.service.ts:188`),
   the same widening every other PagerDuty-sourced responder list in this service already goes
   through (Slack-handle lookup, reachability), so a category-routed page is reachable exactly like
   any other PagerDuty-sourced page.
4. Returns `{ policyRef: id, providerId: 'pagerduty', levels }` shaped exactly as
   `buildEscalationChain`'s `policyLevels`/`policyRef`/`providerId` inputs expect — zero adaptation
   needed at the call site.

`EscalationSweepService.sweepIncident` then, immediately before its existing
`buildEscalationChain({...})` call: reads the incident's `category`/`categoryConfirmed` (a new,
small read alongside its existing `this.oncall.assembleJoinState`/`this.oncall.timeline` calls —
`IncidentsService.getState` already exposes both, per R1), and when `categoryConfirmed === true`
calls the new method; on a resolved result, feeds its `policyLevels`/`policyRef`/`providerId` into
`buildEscalationChain` instead of leaving them `undefined`; on `undefined` (no mapping, unconfirmed,
or unclassified), the call is exactly as it is today — `orgFallback` only, byte-identical to current
behavior (satisfying FR-002/FR-007 by construction, not by a new special-cased branch).

**Rationale**: This is the smallest possible change that satisfies #645's explicit constraint (only
change what feeds `buildEscalationChain`, never its own logic), and it reuses a pattern
(`OnCallService` owns the PagerDuty-port access + responder-widening; `EscalationSweepService` stays
a thin orchestrator that reads config/approval status and calls into `OnCallService`) that is
already this codebase's own division of responsibility for this exact class of resolution
(`resolveSchedule` is the closest existing analog: also called from a specific incident-scoped
context, also degrades to an honest non-fatal outcome rather than throwing through to its caller).

**Failure handling**: a `readEscalationPolicy` throw (transport/HTTP error, or the provider
suddenly not configured) is treated identically to "no mapping" for this sweep tick — falls through
to the existing default chain, logged the same way `sweepTenant`'s existing per-tenant try/catch
already logs and continues past a tenant-level failure. This matches `buildEscalationChain`'s own
posture ("running off the end of the chain is a RESULT, not a return of nothing") applied one level
up, per the epic's own explicit framing, and it means a transient PagerDuty API hiccup degrades
paging accuracy for one tick, never paging reliability.

## R6: Stating "which team and why" on the resulting page

**Decision**: Extend `PagingInput` (`libs/oncall/src/types.ts`) with an optional
`routedPolicy?: { chainSource: EscalationChainSource; policyRef: string; category?: string }`,
populated by `OnCallService.sendEscalationPage` from the `chainSource`/`policyRef`/`providerId` +
category it already resolved for this call (no new plumbing to reach it — `sendEscalationPage`'s
signature already carries `chainSource`/`policyRef`/`providerId`, per #645's own framing; the only
addition is the incident's category, read from the same `getState()` call `sendEscalationPage`
already makes for `notice`). `buildPagingNotification`
(`libs/oncall/src/paging.ts`) renders one additional line **only** when `chainSource ===
'provider-policy'` and a `category` is present — e.g. `Routed to the "security" escalation policy
based on this incident's classification.` — leaving the body byte-identical to today for every
`org-fallback`/uncategorized page, satisfying FR-002/SC-006 (zero observable change for an org that
never configures category routing).

**Rationale**: FR-009 requires this to be visible in the page's own content, not a side-channel a
human would have to separately open. `escapeUntrusted()` already exists in the same file for the
one piece of genuinely untrusted text this adds (`category` is technically an open string per R1,
so it goes through the same escaping the incident notice already does — no exception carved out for
it just because it usually comes from a small known vocabulary).

**Alternatives considered**: Surfacing the routing reason only in the timeline event
(`oncall.escalation.paged`'s payload, which already carries `chainSource`/`policyRef` today) and
not in the page body itself — rejected: FR-009/SC-004 require the *page* to state it, specifically
so an approving human (per-message comms gate) or a responder receiving an auto-sent page (standing
approval path) is never left guessing without opening the incident's timeline separately.

## R7: Constitution — Integration Definition of Done gate does not apply

**Decision**: This feature does not trigger the four/five-part "Integration requirements" gate
(constitution v1.2.0/v1.4.0). That gate governs a feature that **adds or materially changes an
externally-facing integration** — a new provider, a new capability class, or a new read/write
surface reaching the agent. This feature adds neither: PagerDuty is already connected, already
documented (`apps/docs/src/pages/integrations/PagerDuty.tsx`), and this feature's only additional
PagerDuty API usage is a second call to the already-shipped, already read-only `readEscalationPolicy`
operation (story #212/#213, feature/epic #193) — same capability, same operation, called with a
different id. No new agent-facing read surface is added (the investigator agent's signal catalog is
untouched by this feature); this is purely a paging-*routing* decision inside `apps/core-api`.

**What IS still owed, recorded so it isn't silently dropped**: the existing PagerDuty docs-site
setup guide should gain a short mention of the new category-mapping field once it ships (a doc
update, not a new integration DoD gate) — tracked as a task, not a Constitution Check line item.

**Rationale**: Reading the gate's own rationale ("a connected system the agent cannot dynamically
see, or that cannot itself raise an incident, is a second-class integration") confirms it targets
new-integration/new-capability gaps, not an internal routing refinement of an already-fully-
integrated provider.
