# Data Model: Classification-aware on-call routing

**Feature**: `640-classification-routing` | **Spec**: [spec.md](./spec.md) | **Research**: [research.md](./research.md)

No new database table and no new Prisma migration (research.md R3). Every shape below is either
consumed read-only from #639's already-shipped model, or added as new fields/values inside
existing, already-generic JSON-shaped storage.

## 1. Consumed, read-only (from #639 — not owned or changed by this feature)

| Field | Type | Source | Notes |
|---|---|---|---|
| `Incident.category` | `string \| null` | `IncidentView`/`IncidentState` (`apps/core-api/src/incidents/incidents.service.ts`) | Open string, never a closed enum at the read-model type level (contract §1). `null` = unclassified. |
| `Incident.categoryConfirmed` | `boolean` | same | `false` whenever `category` is `null` (fold-enforced invariant, contract §2.1). `true` only after a human `category.changed` event. |

This feature reads both fields exactly once per escalation-sweep tick per open incident (alongside
the sweep's existing per-incident reads), and treats `categoryConfirmed === false` identically to
`category === null` for routing purposes (spec.md Clarifications).

## 2. New: category → escalation-policy mapping (per-org PagerDuty config)

Stored as one new optional field inside the existing `IntegrationConfig.nonSecrets` JSON blob for
the `pagerduty` integration id (`libs/persistence/prisma/schema.prisma`'s `IntegrationConfig` model
— unchanged shape, no migration). Declared in
`PagerDutyIntegrationAdapter.configSchema.fields` (`libs/integrations/src/pagerduty-adapter.ts`),
alongside the existing `escalationPolicyIds` field.

| Config key | Type (config-schema) | Format | Example |
|---|---|---|---|
| `categoryEscalationPolicies` | `text` (existing `ConfigField` union — no new field type, research.md R3) | comma-separated `<category>=<policyId>` pairs | `security=PABC123,billing=PXYZ789` |

**Validation rules** (enforced at save time — from BOTH `IntegrationsService.configureForTenant`
AND `patchConfig`, research.md R0/M3 — never just the former):
- Malformed pair syntax (missing `=`, empty category, empty policy id) → save rejected with a
  per-entry reason.
- A syntactically valid policy id that does not resolve, via `readEscalationPolicy`, to at least one
  usable level in the connected PagerDuty account → save rejected with a per-id reason (the field's
  own new `validateReferences` hook, research.md R4/R0) — never silently stored. **Correction
  (R0/S3)**: this reject only fires on a genuine NOT-FOUND response (`readEscalationPolicy`'s thrown
  error carries a `status` property; `status === 404` rejects). A transient network/5xx failure
  during this check is treated as "could not verify this tick" and passed through — it must never
  block saving an unrelated field on an already-working connection. PagerDuty is deliberately NOT
  added to `VERIFY_BEFORE_SAVE` for this reason.
- Duplicate categories in the same value → save rejected (ambiguous: which policy would apply?).
- Two different categories mapping to the same policy id → **valid**, not a conflict (spec.md Edge
  Cases).
- Category matching is case-sensitive (`'Security'` ≠ `'security'`), matching `Incident.category`'s
  own un-normalized storage (senior design review nit).
- The field is entirely optional; an absent or empty value parses to an empty mapping, which is
  byte-identical to "not configured" for every routing decision (FR-002).
- `patchConfig`'s call runs `validateReferences` against `{ ...existing.secrets,
  ...existing.nonSecrets, ...partial }` (never just `partial`/`merged`), since the hook needs
  `apiToken` (a secret `patchConfig` itself never receives) to call PagerDuty — mirroring
  `healthCheck`'s existing "verify what's stored" merge.

**Parsed shape** (in-process only, never persisted separately from the raw string above):

```ts
type CategoryEscalationPolicyMap = Record<string /* category */, string /* PagerDuty policy id */>;
```

**Correction (senior design review M2, research.md R0)**: the canonical parser lives in
`libs/integrations/src/pagerduty-adapter.ts` (exported as `parseCategoryEscalationPolicies`), not
in `apps/core-api/src/oncall/pagerduty-oncall-provider.ts` as originally planned — that file cannot
be the canonical location because `libs/integrations`' own new `validateReferences` hook (§2 below)
also needs to parse the identical raw string, and `libs/integrations` cannot depend on
`apps/core-api`. `pagerduty-oncall-provider.ts` imports and reuses this one parser rather than
redefining it, closing the "two parsers that can drift" risk #644 explicitly warns against. Same
defensive-parsing posture either way (an unparseable stored value degrades to an empty map rather
than throwing, since this is read on every sweep tick for potentially many incidents — a stored
value must never crash the sweep for the whole tenant).

## 3. New: category-aware chain selection (in-process, not persisted)

A pure, per-resolution-attempt computation — not a stored entity, listed here because it is the
core new "shape" this feature introduces to the escalation-resolution path.

```ts
// Computed fresh on every escalation-sweep tick, per incident (research.md R5/R0).
interface CategoryPolicyResolution {
  policyRef: string;   // the PagerDuty policy id selected for this category
  providerId: string;  // whichever provider answered (research.md R0/M2 — never a 'pagerduty' literal)
  levels: EscalationLevel[]; // shaped exactly as buildEscalationChain's policyLevels expects
}
```

**Chain identity (senior design review M1, research.md R0)**: `buildEscalationChain` renumbers
every chain's levels `1..N`, so two DIFFERENT chains (the org's default policy vs. a
category-mapped policy) can both have a "level 1" that are not the same person. A new pure
function, `chainIdentity(chain): string` (`libs/oncall/src/escalation.ts`), derives a stable
identity from `{source, providerId, policyRef}`. `attemptedEscalationLevels` and
`resolveNextEscalation` (both in the same file) each gain an optional `chainId` parameter; when
supplied, only a timeline event recorded against THAT identity counts as "already attempted" for
level-selection purposes. `EscalationSweepService.sweepIncident` computes and passes this identity
for every tick (a no-op for an org with no category mapping, since its chain identity never
varies) — this is what makes a mid-round category switch restart level-numbering at the NEW
chain's level 1, rather than inheriting the OLD chain's attempted count. `buildEscalationChain`
itself is unchanged (#645's constraint holds); only its two sibling functions gained an optional,
back-compat-default parameter.

**Selection rule** (feeds `EscalationSweepService.sweepIncident`'s existing
`buildEscalationChain({...})` call, never changing `buildEscalationChain` itself):

```
if incident.categoryConfirmed
     and org has a categoryEscalationPolicies entry for incident.category
     and that policy resolves to >= 1 usable level (live PagerDuty read)
  -> feed that policy's { policyRef, providerId, levels } as policyLevels/policyRef/providerId
else
  -> feed nothing (policyLevels/policyRef/providerId stay undefined) — byte-identical to today's
     call, so buildEscalationChain falls through to orgFallback exactly as it does now
```

This rule is re-evaluated on every sweep tick (never cached from incident-open or from the first
escalation attempt), so a category confirmed or changed mid-incident, or a policy edited mid-
incident, is picked up by the very next tick that resolves a new escalation step (spec.md
Acceptance Scenario 2.4, SC-005).

## 4. Extended: the escalation page's own content (no new persisted field — an existing event's payload gains one line of body text)

`libs/oncall/src/types.ts`'s `PagingInput` gains one new optional field:

```ts
interface PagingInput {
  // ...existing fields unchanged...
  /** research.md R6: present only when this page was routed via a category-specific
   * policy — renders one additional line in the body naming the policy/team and the
   * classification reason. Absent (today's exact body) for every org-fallback or
   * unrouted page. */
  routedPolicy?: {
    chainSource: EscalationChainSource; // always 'provider-policy' when this is set
    policyRef: string;
    category: string; // escaped the same way the existing incident notice is (untrusted text)
  };
}
```

No new timeline-event type and no new event payload field: `oncall.escalation.paged`'s payload
already carries `chainSource`/`policyRef`/`providerId` today (unchanged by this feature) — this is
purely the message *body* gaining a derived line from data the event already records, for the human
reading the page itself rather than one who separately opens the timeline (FR-009).

## 5. Entity relationship summary

```
Organization
  └─ IntegrationConfig (integrationId='pagerduty')
        └─ nonSecrets.categoryEscalationPolicies: "security=P123,..."   [NEW, this feature]
        └─ nonSecrets.escalationPolicyIds: "P999"                       [existing, unchanged]

Incident
  └─ category: string | null            [#639, read-only here]
  └─ categoryConfirmed: boolean         [#639, read-only here]

sweepTenant's own findMany (per tick, per tenant)
  select: { id, category, categoryConfirmed }   [R0/S2 — no separate getState() call]
  → sweepIncident(slug, incidentId, category, categoryConfirmed, config, approvalStatus)

EscalationSweepService.sweepIncident (per tick, per open incident)
  1. computes `outstanding` FIRST, exactly as today (R0/S1 — no PagerDuty call yet)
  2. only if outstanding: OnCallService.resolveCategoryEscalationPolicy(slug, category)
       via IntegrationsService.onCallReadPort(slug).categoryEscalationPolicyId(category)  [R0/M2 —
       NOT configWithSecrets directly]
       → CategoryPolicyResolution | undefined   [NEW, this feature, in-process only; .catch(()=>undefined)]
  3. buildEscalationChain({ policyLevels?, policyRef?, providerId?, orgFallback })  [UNCHANGED function]
  4. chainId = chainIdentity(chain)   [NEW, R0/M1]
  5. resolveNextEscalation(chain, roundEvents, resolution.lookupSeq, chainId)   [chainId param is NEW, R0/M1]
  6. OnCallService.sendEscalationPage(..., chainSource, policyRef, providerId)      [existing signature]
        → escalationIdempotencyKey(..., chainId?)  [chainId param is NEW, R0/M1 — only for
                                                      chainSource==='provider-policy']
        → buildPagingNotification({ ..., routedPolicy? })  [routedPolicy field is NEW]
```
