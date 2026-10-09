# Contract: category-aware escalation-policy configuration and selection

**Status**: Design (this feature's own plan — not yet implemented). Verified against `dev` at
commit `291fb8b5`. **Revised 2026-09-11** per the mandatory senior design review's 3 must-fix
findings (M1 critical) — see `research.md` R0 for the full record. This document reflects the
POST-REVIEW, corrected contract.

**Audience**: implementers of this feature's two stories (#644 config, #645 wiring), and any future
feature that needs to read what category a given org has routed to which policy (e.g. a settings
UI, an audit surface, or a future non-PagerDuty on-call provider adding the same capability).

## 1. Configuration surface (story #644)

Extends `PagerDutyIntegrationAdapter.configSchema` (`libs/integrations/src/pagerduty-adapter.ts`)
with one new optional field, alongside the existing `escalationPolicyIds`:

```ts
{
  key: 'categoryEscalationPolicies',
  label: 'Category-specific escalation policies',
  type: 'text',
  required: false,
  help: 'Route a specific incident category to its own escalation policy, e.g. '
      + '"security=PABC123,billing=PXYZ789". Categories with no entry here use the '
      + 'default escalation policy above.',
}
```

Read/written through the existing generic path — `POST/PATCH .../integrations/pagerduty/configure`
(and the multi-connection variants) — with no new endpoint. The `admin`-permission guard already on
`IntegrationsController` (`@RequirePermission('admin', {objectType: 'organization', param: 'slug'})`)
applies unchanged; this feature introduces no new authorization decision.

**Save-time validation** (new `IntegrationAdapter.validateReferences?` hook, called from BOTH
`IntegrationsService.configureForTenant` AND `patchConfig` — senior design review M3 — immediately
after the existing `checkUrlFields` SSRF check, per S4's ordering fix):

```ts
// libs/integrations/src/types.ts — new, optional member of IntegrationAdapter
validateReferences?(config: IntegrationConfigValues, ctx: VerifyContext): Promise<string | undefined>;
// returns undefined = OK; a string = rejection reason, surfaced as a 400 to the caller
```

PagerDuty's implementation parses `categoryEscalationPolicies` (via the canonical
`parseCategoryEscalationPolicies`, exported from this same file — research.md R0/M2), and for every
named policy id calls its own `readEscalationPolicy` once per id (already-shipped, read-only),
rejecting the save only when an id's lookup comes back as a genuine NOT-FOUND (`status === 404`,
a property this feature adds to `readEscalationPolicy`'s existing thrown `Error`). A transient
network/5xx failure during this check is passed through, never blocking the save (S3) — PagerDuty
is deliberately NOT added to `VERIFY_BEFORE_SAVE`. This hook is generic — any future adapter MAY
implement it; both `configureForTenant` and `patchConfig` MUST call it when present and MUST NOT
call it when absent (so every other existing adapter is unaffected by this feature).

**`patchConfig`'s call is against the secret-completed merged config, not just the partial
update.** `patchConfig` never receives a resubmitted secret (`apiToken`), so its call passes
`{ ...existing.secrets, ...existing.nonSecrets, ...partial }` — mirroring `healthCheck`'s own
existing "verify what's stored" merge — rather than just `{ ...existing.nonSecrets, ...partial }`.
Without this, the realistic "admin adds a category mapping without re-entering the API token" path
(exactly what `patchConfig` exists for) would always fail to verify for lack of a token.

**Read-back shape**: reading the org's PagerDuty connection back (the existing "list connections"/
"get connection" reads) returns `categoryEscalationPolicies` as the same raw string it was saved
as — this feature does not introduce a separate parsed-object read shape at the API boundary; a
consumer that needs the parsed map imports the shared parse function (§3), the same way
`escalationPolicyIds` is already parsed by its own consumers rather than by the API layer.

## 2. Escalation-chain selection (story #645)

New `OnCallProvider`/`OnCallReadPort` member (senior design review M2 — this is the actual, legal
route to the tenant's PagerDuty config; `IntegrationsService.configWithSecrets` is private):

```ts
// libs/integrations/src/oncall-provider.ts — new member of OnCallProvider
categoryEscalationPolicyId(category: string, ctx: OnCallProviderContext): Promise<string | undefined>;

// libs/integrations/src/capability-ports.ts — new member of OnCallReadPort, wired in bindOnCallReadPort
categoryEscalationPolicyId(category: string): Promise<string | undefined>;
```

Implemented by `PagerDutyOnCallProvider` (resolves the tenant's config the same way
`defaultEscalationPolicyIds` already does, parses `categoryEscalationPolicies` via the canonical
parser, looks up `category`) and by `InMemoryOnCallProvider` (a new `categoryEscalationPolicies?:
Record<string,string>` seed field). Both collapse "not configured" and "no entry for this category"
to the same `undefined` — never throw for that expected case, matching
`defaultEscalationPolicyIds`'s own contract.

New `OnCallService` method (`apps/core-api/src/oncall/oncall.service.ts`):

```ts
async resolveCategoryEscalationPolicy(
  slug: string,
  category: string,
): Promise<{ policyRef: string; providerId: string; levels: EscalationLevel[] } | undefined>
```

(`providerId: string`, never a `'pagerduty'` literal type — senior design review nit, folded into
M2 — taken from whichever provider actually answered, `port.providerId`.)

**Contract**:
- Returns `undefined` (never throws to the caller for an expected "nothing to route" case) when:
  PagerDuty is not connected for `slug`; the connected config has no
  `categoryEscalationPolicies` entry for `category`; or the mapped policy resolves to zero usable
  levels.
- Throws only for a genuine unexpected failure (secrets-backend outage, transport error) — the
  caller (`EscalationSweepService`) catches this the same way it already catches any per-incident
  sweep failure today, and treats it identically to `undefined` for that tick (research.md R5).
- Never fabricates a responder or a level — every returned `EscalationLevel` traces to a real,
  live-resolved PagerDuty escalation-policy level, widened through the same responder-mapping
  (`mapResponders`) every other PagerDuty-sourced chain in this codebase already uses.

**Caller-side change** — `EscalationSweepService.sweepIncident`
(`apps/core-api/src/oncall/escalation-sweep.service.ts`). `category`/`categoryConfirmed` are now
parameters threaded in from `sweepTenant`'s own `findMany` (its `select` grows to include both
columns — no separate `getState()` call, senior design review S2), and the category-policy resolve
happens AFTER the existing outstanding-timeout gate, not before it (senior design review S1 — the
original ordering ran a live PagerDuty call + Slack lookups on every tick regardless of whether a
page was even possible):

```ts
// sweepIncident(slug, incidentId, category, categoryConfirmed, config, approvalStatus) — signature
// grows by two plain parameters (S2), no new read.

const chain = buildEscalationChain({ orgFallback: config.fallbackResponders.map(widenFallbackResponder) });
// ... existing outstanding-timeout computation, UNCHANGED, using this org-fallback-only chain's
// timing exactly as today (the "outstanding" gate must stay chain-agnostic — research.md R0) ...
if (!outstanding) return; // S1: nothing below this line runs unless a page is actually possible

// NEW, only reached once we know a page might go out this tick:
let categoryPolicy: Awaited<ReturnType<OnCallService['resolveCategoryEscalationPolicy']>>;
if (categoryConfirmed && category) {
  categoryPolicy = await this.oncall
    .resolveCategoryEscalationPolicy(slug, category)
    .catch(() => undefined); // R5: a lookup failure degrades to "no mapping" for this tick
}

const routedChain = categoryPolicy
  ? buildEscalationChain({
      policyLevels: categoryPolicy.levels,
      policyRef: categoryPolicy.policyRef,
      providerId: categoryPolicy.providerId,
      orgFallback: config.fallbackResponders.map(widenFallbackResponder),
    })
  : chain; // byte-identical to before this feature when there is no category policy this tick

const chainId = chainIdentity(routedChain); // NEW — senior design review M1
const step = resolveNextEscalation(routedChain, roundEvents, resolution.lookupSeq, chainId); // chainId param is NEW
```

**Invariant this contract guarantees**: when `categoryPolicy` is `undefined` (unclassified,
unconfirmed, unmapped, or a lookup failure), `routedChain` is exactly the pre-this-feature
org-fallback-only chain, and `chainId` is deployment-constant for that org — this call is
byte-identical to the pre-this-feature call in every observable way, including the timeline events
it produces. `buildEscalationChain`'s own "no usable policy levels → fall through to `orgFallback`"
rule (`libs/oncall/src/escalation.ts`, unchanged) does the rest. This feature adds no new branch
inside `buildEscalationChain` itself — only its two sibling functions
(`attemptedEscalationLevels`/`resolveNextEscalation`) gain an optional `chainId` parameter (senior
design review M1, research.md R0), which is what makes a mid-round category switch correctly
restart level-numbering at the NEW chain's own level 1 rather than inheriting the OLD chain's
attempted count — the exact scenario the review's M1 finding reproduced.

## 3. Shared parse function

**Location corrected (senior design review M2, research.md R0)**: the canonical parser lives in
`libs/integrations/src/pagerduty-adapter.ts`, not `apps/core-api/src/oncall/pagerduty-oncall-
provider.ts` — `libs/integrations`' own `validateReferences` hook (§1) needs the identical parse,
and `libs/integrations` cannot depend on `apps/core-api`.

```ts
// libs/integrations/src/pagerduty-adapter.ts (sibling to the configSchema field it parses)
export function parseCategoryEscalationPolicies(raw: unknown): Record<string, string> {
  // "security=P1,billing=P2" -> { security: 'P1', billing: 'P2' }
  // malformed entries are skipped, never thrown (defensive — read on every sweep tick)
}
```

`apps/core-api/src/oncall/pagerduty-oncall-provider.ts` imports this directly from
`@landfall/integrations` (it does NOT redefine it) for `categoryEscalationPolicyId`. Any future
caller needing "what policy does category X map to for org Y" imports the same function rather
than re-deriving the parsing.

## 4. Paging-notification content (research.md R6) + the chain-scoped idempotency key (R0/M1)

`libs/oncall/src/paging.ts`'s `buildPagingNotification` renders one additional body line **only**
when the input's new `routedPolicy` field is present:

```
Routed to the "<category>" escalation policy (<policyRef>) based on this incident's classification.
```

Placed immediately after the existing incident-notice line, before the acknowledgement/dashboard
links. Absent entirely (byte-identical body to today) when `routedPolicy` is not supplied — which
is every page for an org that has not configured category routing, or any page still resolved
against `org-fallback`. **Nit fix**: the gate for rendering this line is `routedPolicy.category`
being present, not `chainSource === 'provider-policy'` alone (the latter would also match a future,
category-agnostic default-policy branch with nothing to report).

**`escalationIdempotencyKey` gains a chain-scoped variant (senior design review M1)**:

```ts
// libs/oncall/src/paging.ts
export function escalationIdempotencyKey(
  incidentId: string,
  responderId: string,
  resolutionSeq: number,
  level: number,
  chainId?: string, // NEW, optional
): string {
  const base = `${pagingIdempotencyKey(incidentId, responderId, resolutionSeq)}:L${level}`;
  return chainId === undefined ? base : `${base}:C${chainId}`;
}
```

`OnCallService.sendEscalationPage` computes `chainId` via `chainIdentity({source: args.chainSource,
policyRef: args.policyRef, providerId: args.providerId})` and passes it **only when
`args.chainSource === 'provider-policy'`** — never for `org-fallback`, which is the only chain
source any currently-open incident has ever actually used (research.md R2), so its key format must
never change (a mid-flight incident escalating at deploy time must not be re-paged because its
idempotency key suddenly looks new). Without this, a responder who happens to sit at level 1 of
both the default chain and a category-mapped chain would collide on the SAME idempotency key across
chains, and the new chain's level 1 would silently never record as attempted (see research.md R0
point 6 for the full failure trace this closes).
