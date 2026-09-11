# Quickstart: verifying classification-aware on-call routing

Prerequisites: `pnpm dev:up`, `pnpm nx serve core-api`, `pnpm nx serve web`, an org with PagerDuty
connected (a real token, or the fake `PdClientLike` injected in tests — see §5). No new migration
to run (research.md R3).

## 1. Configure a category-specific policy (story #644)

1. As an org admin with PagerDuty connected, `PATCH`/`POST` the org's PagerDuty connection config
   adding `categoryEscalationPolicies: "security=<a real policy id>"` alongside the existing
   `escalationPolicyIds`.
2. Read the connection back — expect both fields present, unchanged relative to each other.
3. Retry with a policy id that does not exist in the connected PagerDuty account — expect the save
   rejected with a clear per-id reason (research.md R4), and the org's *previously* saved config
   (if any) left untouched.
4. Retry with malformed syntax (`security=`, or `security=P1,security=P2` — duplicate category) —
   expect rejection.

## 2. An org with no category mapping sees zero behavior change (FR-002/SC-001/SC-003)

1. Using an org that has never set `categoryEscalationPolicies`, open a `security`-classified,
   human-confirmed incident, let its first page go unanswered past the configured timeout.
2. Confirm the next escalation level resolves via the org's existing default policy /
   org-fallback list — exactly as it did before this feature shipped. This is the regression case
   that must never change: run it against `oncall-escalation.integration-spec.ts`'s existing
   fixtures unmodified before adding any new ones.

## 3. A security-classified, confirmed incident routes to the security policy (story #645)

1. With `categoryEscalationPolicies: "security=P_SEC"` configured, open an incident, confirm its
   category as `security` (the #639 override control — one click).
2. Let the first page go unanswered past the configured timeout, with a valid standing escalation
   approval already granted (`EscalationApprovalService.grant`).
3. On the next sweep tick, confirm: the escalation resolves against `P_SEC`'s levels/responders
   (not the org's default chain); the resulting page's body states which policy/category it
   targeted (contracts §4); the `oncall.escalation.paged` timeline event's `policyRef`/`chainSource`
   reflect `P_SEC`/`provider-policy`.

## 4. Unconfirmed category falls back to default (Clarifications, FR-006)

1. Same setup as §3, but the incident's category is only auto-suggested (`categoryConfirmed:
   false`), never confirmed.
2. Let escalation fire — confirm it resolves against the org's default chain, **not** `P_SEC`.
3. While that same round is still unanswered, confirm the category (one click, per #639).
4. Let the *next* escalation level's timeout elapse — confirm THAT level resolves against `P_SEC`,
   demonstrating re-evaluation per tick (SC-005), without needing the incident to reopen or the
   round to restart.

## 5. No category, or a category with no mapping (FR-007)

1. Repeat §3 with an incident that has no category at all (`category: null`) — confirm default-
   chain behavior, a page still goes out (never "nobody to page").
2. Repeat with a confirmed category that has no configured mapping (e.g. `infra` when only
   `security` is mapped) — same expectation.

## 6. Approval gate is unchanged (FR-010, non-negotiable)

1. Confirm a category-routed escalation page still requires the pre-granted standing approval to
   auto-send (§3's setup) — revoke the standing approval (`EscalationApprovalService.revoke`) and
   confirm the sweep instead appends `oncall.escalation.refused` (existing behavior, unchanged),
   never sending a category-routed page around the gate.
2. Confirm `pageResponders` (the *initial* page, unrelated to this feature per R2) is completely
   unaffected — it still resolves the live on-call roster and still requires its existing
   per-message comms approval, with no category-awareness added to it.

## 7. Regression coverage this feature must add

- `libs/oncall/test/escalation.spec.ts`: `buildEscalationChain` itself needs **no new test** — its
  own contract is unchanged; confirm the plan doesn't add one there by mistake.
- New unit tests for the new `OnCallService.resolveCategoryEscalationPolicy` (no mapping →
  `undefined`; mapped-but-zero-levels → `undefined`; a `readEscalationPolicy` throw → `undefined`,
  never propagated; a genuine resolution → correctly shaped `{policyRef, providerId, levels}`),
  mirroring `resolveSchedule`'s existing test structure in `oncall.service.spec.ts` (or wherever its
  sibling tests live).
- New unit tests for `parseCategoryEscalationPolicies` (valid multi-entry, malformed-entry skip,
  empty/absent → `{}`), mirroring the existing `parseDefaultEscalationPolicyIds` tests.
- Extend `apps/core-api/test/integration/oncall-escalation.integration-spec.ts` with the category-
  routed case (§3) and the unconfirmed-falls-back case (§4) as new integration tests, alongside
  (not replacing) its existing fallback-chain coverage.
- New unit test for `IntegrationsService.configureForTenant`'s `validateReferences` hook: rejects an
  unresolvable category-mapped policy id; accepts a resolvable one; a provider with no
  `validateReferences` implemented is unaffected (the hook is optional and skipped when absent).
- New unit test for `buildPagingNotification`'s `routedPolicy`-present vs. absent body rendering
  (mirrors the existing `ackUrl`-present-vs-absent test in `libs/oncall/test/` for the same file).
- `libs/integrations/test/pagerduty-escalation-policy.contract-spec.ts` (or a new sibling): the new
  `validateReferences` PagerDuty implementation, using the existing fake `PdClientLike` injection
  seam (`pagerduty-adapter.ts`'s `PdClientFactory`) — no real PagerDuty call in any test, matching
  every existing PagerDuty adapter test in this file.
