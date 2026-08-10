# Phase 0 Research: Derive the Egress Gate From What the Tenant Configured

No `NEEDS CLARIFICATION` markers were left in `spec.md` — the originating GitHub issue (#301)
already pinned every technical decision point with exact file/line references, verified against
the current code during planning. This document records what was verified and the one real
design decision (R1), rather than open unknowns.

## R1: How to derive "eligible provider" without a hand-maintained list

**Decision**: Reuse `IntegrationRegistry.describe(capability)` (`libs/integrations/src/registry.ts:28-32`)
to derive the eligible provider-id set for the `'chat'` capability at read time, then check that
set against `store.list(tenantId)`'s `configured` flags.

```ts
// registry.ts:28-32 (existing, unchanged)
describe(capability?: Capability): IntegrationDescriptor[] {
  return [...this.adapters.values()]
    .filter((a) => !capability || a.capabilities.includes(capability))
    .map((a) => ({ id: a.id, name: a.name, capabilities: a.capabilities, configSchema: a.configSchema, docsPath: a.docsPath }));
}
```

**Rationale**: This method already exists and is already used elsewhere in the codebase to filter
providers by capability for listing purposes — it is not new surface, and it is exactly the
"derived from the registry, no hardcoded list" property FR-002/SC-003 require. Every adapter
already declares its `capabilities` array (verified — `libs/integrations/src/{slack,teams,telegram,
pagerduty,opsgenie,aws,azure,gcp,datadog,coralogix,mock}-adapter.ts`); `'chat'` is declared by
`slack-adapter.ts:67`, `teams-adapter.ts:10`, `telegram-adapter.ts:8`, and (incidentally)
`mock-adapter.ts:12`.

**Alternatives considered**:
- *Widen the hardcoded disjunction* (`slackConfigured || teamsConfigured || telegramConfigured`):
  rejected — this is the literal defect pattern the story exists to eliminate (design constraint,
  issue #301); it would still miss any future provider until someone remembers to add it here too.
- *A new, separate "egress-eligible provider ids" constant/config*: rejected — introduces a second
  source of truth that can drift from `capabilities`, the one the registry already declares
  per-adapter. Reusing `describe('chat')` guarantees FR-002/SC-003 by construction rather than by
  developer discipline.
- *Add a dedicated `registry.hasConfiguredCapability(tenantId, capability)` method*: considered as
  a cleaner encapsulation, but rejected for this increment because it would require `IntegrationRegistry`
  (a pure, framework-agnostic class in `libs/integrations`) to take a dependency on `ConfigStore` and
  `tenantId`, crossing a layering boundary it does not have today (`registry.ts`'s own header: "Pure
  orchestration"). The plain derivation (`describe('chat').map(d => d.id)` intersected with
  `store.list()`'s configured ids) stays entirely inside `IntegrationsService`, where the tenant/store
  dependency already lives — no new coupling introduced into a currently-pure library.

## R2: Confirming FR-006/FR-007 (no secret-manager dependency)

**Decision**: No change to what is read. `getEgressStatus` continues to call `store.list(tenantId)`
only (`integrations.service.ts:433`) — the same call it makes today. `IntegrationRegistry.describe()`
reads only the in-process adapter map (`this.adapters`, populated at construction from static
adapter instances) — it performs no I/O of any kind, secret or otherwise.

**Rationale**: Verified by reading `registry.ts` in full — `describe()` has no `await`, touches no
port, no store. Adding a call to it introduces zero new failure mode on the secrets-backend axis;
FR-017 (preserved verbatim from feature 028/041) holds without any additional code.

## R3: Confirming FR-010/FR-011 (no widening / no regression) is verifiable pre-implementation

**Decision**: The regression proof is the existing `oncall-egress-mode.integration-spec.ts`
(verified present and read in full during planning) — it exercises exactly the two states this
story must not disturb: (a) no creds + flag on → `realEgressEnabled: false`, and (b) Slack creds +
flag on → `realEgressEnabled: true`, per-tenant isolated. Because `'slack'` is itself one of the
providers the `'chat'`-capability derivation will include, a Slack-configured tenant's outcome is
unchanged by construction — the new derivation is a strict superset of the old check's positive
case (Slack was always going to be in `describe('chat')`'s result), never a different rule for
Slack specifically.

**Alternatives considered**: Writing a new test file instead of relying on the pre-existing one —
rejected; SC-002 explicitly requires the *existing* spec to pass **unmodified**, which is the
stronger and more direct proof that behavior for already-supported tenants is byte-identical.

## R4: Scope boundary against sibling story #302 (per-capability egress consent)

**Decision**: This story keeps `EgressStatus.realEgressEnabled` as the single boolean it is today.
It does not split the posture per capability (chat vs. paging vs. channel-mirror) — that is
story #302's explicitly separate, already-filed scope (confirmed by reading #302's own issue body,
which names #301 as the story that "decides which providers are eligible" and builds its
per-capability consent model on top of it).

**Rationale**: Keeping the two stories' scopes cleanly separated avoids this plan quietly
pre-empting a design #302 is meant to own (where the per-capability *storage* lives, in the
`oncall-egress` marker row's `nonSecrets`). This story only fixes *which providers count* for the
one existing capability check; #302 fixes *how many independently-armable capabilities* exist.
