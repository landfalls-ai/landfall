# Research: Report the egress posture of every registered provider

## R1: How to derive a per-provider collection without a hardcoded list

**Decision**: Reuse `IntegrationRegistry.describe()` (`libs/integrations/src/registry.ts:29-33`),
crossed with `ConfigStore.list(tenantId)`, exactly as `IntegrationsService.listProviders()`
(`apps/core-api/src/integrations/integrations.service.ts:158-182`) already does one method away
in the same file.

```ts
// registry.ts:28-32 (existing, unchanged)
describe(capability?: Capability): IntegrationDescriptor[] {
  return [...this.adapters.values()]
    .filter((a) => !capability || a.capabilities.includes(capability))
    .map((a) => ({ id: a.id, name: a.name, capabilities: a.capabilities, configSchema: a.configSchema, docsPath: a.docsPath }));
}
```

**Rationale**: This is not new surface — it is the exact mechanism `listProviders()` already uses
to build its per-provider response, verified by reading both methods side by side. Every adapter
already declares `capabilities` (`libs/integrations/src/{slack,pagerduty,opsgenie,telegram,teams,
datadog,coralogix,azure,gcp,aws,mock}-adapter.ts`), so `describe()` with no capability filter
returns exactly the "every registered provider" collection FR-001/FR-002 require, with zero
hand-maintained id list anywhere in the new code.

**Alternatives considered**:
- *Widen `EgressStatus` with more named booleans* (`teamsConfigured`, `telegramConfigured`, ...):
  rejected — this is the literal defect pattern the story exists to eliminate; the next provider
  added would silently repeat the gap (FR-002 requires a provider to appear with **no** shape
  edit).
- *A second, dedicated "egress provider ids" constant*: rejected — a second source of truth that
  can drift from each adapter's own `capabilities` declaration, the one property FR-002/SC-002
  need to hold by construction rather than by developer discipline.
- *Give `IntegrationRegistry` a `ConfigStore`-aware method* (e.g.
  `registry.egressPostureFor(tenantId)`): considered, rejected for this increment — it would
  require the pure, framework-agnostic `libs/integrations` library (its own header: "pure
  orchestration") to take a dependency on `ConfigStore` and a `tenantId`, crossing a layering
  boundary it does not have today. The plain derivation stays entirely inside
  `IntegrationsService`, exactly where the `store`/`tenantId` dependency already lives — no new
  coupling introduced into a currently-pure library. (Same conclusion sibling story #301's own
  research, `specs/088-egress-gate-tenant/research.md`, already reached independently.)

## R2: What makes a provider "egress-capable" (chat/paging) vs. "not applicable" (telemetry/cloud)

**Decision**: `EGRESS_CAPABILITIES = new Set<Capability>(['chat', 'paging'])`. A provider is
`egressCapable` when its declared `capabilities` intersects that set; otherwise it is telemetry-
or cloud-only and reported as not applicable to outbound notifications regardless of its
configured state.

**Rationale**: `Capability` (`libs/integrations/src/types.ts:8`) is already the fixed,
five-member enum `'paging' | 'chat' | 'telemetry' | 'cloud' | 'oncall-read'`. `'chat'` and
`'paging'` are the two categories that actually send an outbound message to a human (Slack/Teams/
Telegram/mock declare `'chat'`; PagerDuty/Opsgenie declare `'paging'`; PagerDuty additionally
declares `'oncall-read'`, a read-only roster capability, not an outbound one).
`'telemetry'`/`'cloud'` (Datadog, Coralogix, Azure, GCP, AWS) never send anything outward — they
are read sources. This derivation reuses the enum verbatim; it does not introduce a new
classification scheme, matching Assumption 2 in `spec.md`.

**Alternatives considered**:
- *A new per-adapter `egressCapable: boolean` field on `IntegrationAdapter`*: rejected — would be
  a second, redundant declaration next to `capabilities`, the one already-authoritative source;
  every adapter would need a matching edit for zero new information.
- *Treat `'oncall-read'` as egress-capable* (since PagerDuty, an egress-capable provider, happens
  to also declare it): rejected — `'oncall-read'` is what makes the roster-lookup read work, not
  the paging send; a provider that declared `'oncall-read'` alone (none do today, but the
  enum permits it) sends nothing and must not be marked egress-capable on that basis alone.

## R3: How the internal Mock/template provider is represented

**Decision**: Include it in the `providers` collection like any other registry-derived entry — no
special-case exclusion, no filter. It is `configured`/`egressCapable` exactly like a real
provider would be given the same stored state, and is distinguished purely by its own already-
declared `name: 'Mock Provider'` (`libs/integrations/src/mock-adapter.ts:11`) and `id: 'mock'`.

**Rationale**: Three independent reasons converge on this:
1. `listProviders()` — the pattern this story mirrors — already includes it with no special-case
   today; introducing an exclusion here would make the two sibling methods disagree about what
   "every registered provider" means.
2. FR-001/FR-011 explicitly forbid a second, hand-maintained exclusion list — exactly the drift
   risk this story exists to close for the two originally-hardcoded providers. An `id !== 'mock'`
   filter would itself be that list, one entry long.
3. Sibling story #301 (`specs/088-egress-gate-tenant/research.md`, already drafted on branch
   `088-egress-gate-tenant`) independently reached the same conclusion for the egress *gate* — its
   `describe('chat')`-derived eligible-provider set "incidentally" includes `mock-adapter.ts`'s
   `'chat'` capability with no exclusion. Excluding it here, in the egress *posture report*, while
   story #301 admits it as arm-able in the *gate*, would produce an incoherent pair: the gate
   would consider Mock Provider real enough to arm, while the report would hide that it exists.
   Aligning both stories on "included, self-labeled" keeps the epic's two independently-shippable
   halves consistent with each other.

**Alternatives considered**:
- *Exclude `id === 'mock'` from the response*: rejected per the coherence argument above, and
  because it reintroduces exactly the kind of hand-maintained exception list FR-001 forbids.
- *Add a new `isTestProvider: boolean` field*: rejected as unnecessary — `name: 'Mock Provider'`
  already makes it unambiguous to a human reader, and no acceptance criterion asks for a
  machine-readable "this is fake" flag; FR-011 only requires the entry be "recognizably distinct,"
  which the existing name already satisfies with zero new code.

## R4: Multi-connection providers — how `configured` is determined per entry

**Decision**: For the new per-provider `configured` flag, check `store.list(tenantId)` for **any**
row whose `integrationId` matches and whose `configured` field is `true`
(`list.filter((c) => c.integrationId === p.id).some((c) => c.configured)`) — not the "last row
wins" `Map` keying the two legacy fields already use.

**Rationale**: `ConfigStore.list()` may return several rows per provider since feature 046
(multiple connections, e.g. two AWS accounts) — `StoredIntegration.connectionId` exists
specifically for this. The two **legacy** fields (`slackConfigured`, `pagerDutyConfigured`) keep
their exact existing implementation, byte-for-byte, per FR-009 — that Map-based "last row by
`configuredAt asc` ordering wins" derivation is left untouched on purpose, not upgraded, because
FR-009 only requires those two fields to stay correct, and touching their derivation risks a
behavior change to already-tested, unrelated call sites. The **new** per-provider collection is
new code with no back-compat constraint, so it uses the safer any-match check, matching
`listProviders()`'s own `connections.length > 0` pattern rather than reintroducing the legacy
Map's known simplification into new code.

**Alternatives considered**:
- *Reuse the same last-row-wins `Map` for the new collection too, for implementation symmetry*:
  rejected — costs nothing to do correctly (`.some()` over an already-fetched array), and a
  provider with several connections where an older one is configured and the newest happens not
  to be (e.g. mid-rotation) would otherwise report a false "not configured."

## R5: Endpoint and route

**Decision**: No new endpoint. `GET /o/:slug/oncall/egress` (`apps/core-api/src/oncall/
oncall-egress.controller.ts:16-19`) is untouched — it already returns whatever
`IntegrationsService.getEgressStatus()` returns; the return type widens, the route/guard/handler
code does not change at all.

**Rationale**: The story's own design constraints are explicit that this is a response-shape
change, not a new surface. `SessionAuthGuard` + `PoliciesGuard`/`RequirePermission('admin', ...)`
already gate the route; nothing about authorization changes.

## R6: `apps/web` impact

**Decision**: No change. Verified by grep across `apps/web/src` for `egress`, `EgressStatus`,
`oncall/egress`, `getEgressStatus` — zero matches (the only two `egress`-adjacent hits found were
unrelated occurrences of the word "regression" in code comments). No web client consumes this
endpoint today.

**Rationale**: FR-009's "or every consumer is updated in the same change" clause is vacuously
satisfied — there is no consumer to update. This also means SC-005 ("existing consumers continue
to pass") reduces to the one existing consumer that does exist: the integration test.
