# Research: Per-Incident Credential Proxy for War-Room Investigators

**Feature**: `specs/20260823-105523-incident-credential-proxy`
**Purpose**: Resolve every open question from `spec.md` against the *actual* source in this
repo before design, per Constitution v1.3.0's mandatory senior review.

**Revision note (2026-08-23)**: this document was rewritten after a senior design review
(run per the constitution's mandatory gate) found the first draft's headline premise false
and one design decision built on a table that doesn't exist. Both are corrected below, along
with a **live security gap the review surfaced that predates this feature and that closing
is now this feature's own job**, not a hypothetical this feature was invented to prevent.

## Headline finding (corrected)

This is **not** a green-field credential proxy, and it is **not** true that external
investigators have zero platform-mediated path to a connected integration. Both were wrong.
What's actually true, verified directly against source:

1. Landfall already has a working, tenant-isolated, credential-never-exposed-to-caller
   proxy (feature 002/046: `TenantCredentialResolver` → `TenantPluginRegistry`). D1 stands
   unchanged from the first draft.
2. **An incident-scoped, guarded, audited route onto that proxy already exists**:
   `SignalsController` (`apps/core-api/src/signals/signals.controller.ts`),
   `POST /o/:slug/incidents/:id/plugins/:source/invoke`, backed by `SignalsService`.
3. **That route is already reachable by an Edge Bridge investigator today — including a
   war-room guest with no organization membership at all** (D2 below). This is a real,
   currently-live gap, not a risk this feature is preventing pre-emptively — it's a risk
   this feature now has to close.

The genuinely new work this feature does is narrower than the first draft claimed:
harden an existing route so it actually enforces war-room participation (not just
edge-token/incident-id string equality), add incident-lifecycle-triggered revocation
(confirmed still fully new, D5), add blended human+agent attribution to its existing audit
write, and surface a denial in the war room's own timeline (FR-008, previously
undesigned).

## D1: Credential resolution — reuse, don't rebuild (unchanged)

**Decision**: Route every proxied call through the existing `TenantCredentialResolver` →
`TenantPluginRegistry`/`PluginRegistry` chain (`libs/signals/src/proxy/proxy.ts`,
`libs/signals/src/registry/registry.ts`, `apps/core-api/src/signals/
tenant-credential-resolver.ts`). Confirmed correct on review: 60s cache TTL
(`CREDENTIAL_CACHE_TTL_MS`), RLS via `withTenant`, fails closed, credentials held in the
plugins' private fields and never returned to a caller. `TenantContext` is `{ tenantId,
actorId, connectionId?, accountId? }` — all four fields, not three.

## D2: The route to harden already exists — and it currently has a real authorization gap

**Decision**: Extend `SignalsController.invoke`/`SignalsService` **in place**, rather than
adding a parallel route, per the review's finding that a second route would leave the
weaker original one callable with the same token — defeating every new check this feature
adds.

**The gap, verified directly**: `SignalsController` is guarded by `@RequirePermission
('member', { objectType: 'organization', param: 'slug' })`, enforced by
`PoliciesGuard.canActivate` (`libs/auth/src/policies.guard.ts`). But that guard has an
edge-session short-circuit (feature 024):

```ts
const edge = request.user?.edge;
if (edge) {
  const incidentId = params['incidentId'] ?? params['id'];
  if (slug === edge.slug && incidentId === edge.incidentId) {
    return true; // — skips the OpenFGA `member` check entirely
  }
}
```

`SignalsController.invoke`'s route param is literally named `id` (`@Post('incidents/:id/
plugins/:source/invoke')`), which is exactly the `params['id']` fallback this short-circuit
matches. And `edge-share.service.ts` mints edge sessions for **guests**
(`Organization.guestJoinEnabled`, `sub = guest:<uuid>`, no org membership row at all) with
an 8-hour TTL. Net effect, confirmed by reading both files: **a war-room guest can call this
route today and read anything the org has connected** — CloudWatch, Datadog, Grafana, Loki,
GitHub, Sentry — with zero membership check. This was true before this feature and is
independent of it; this feature is what finally closes it, by adding an explicit
investigator/participation check inside the route handler itself rather than relying on the
controller-level guard.

**Rationale**: `spec.md`'s own edge case already requires this ("a call from an agent that
isn't tied to any active human war-room membership… is denied") — the existing route simply
doesn't deliver that promise yet. Fixing it here, on the route this feature already touches,
is the natural place; leaving it while adding new checks alongside it would be adding a
second, better-guarded door next to an unlocked one.

## D3: Proxy Grant — a new standalone row, not a phantom foreign key

**Correction**: the first draft described a `1:1` FK from an `EdgeAgentSession` table.
**That table does not exist anywhere in this repo** — grepped the full schema and both
`apps/` and `libs/`, zero matches. Edge presence is event-sourced
(`edge.participant.joined`/`.left` events via `@landfall/edge-consolidation`,
`edge.service.ts`), with live presence held ephemerally in `RoomStateService`, not a durable
row (feature 116 deliberately removed the durable heartbeat table). `EdgeService.grant()`,
the existing per-call edge authorization check, reads only the `joined` event and **never
checks for a matching `left` event** — a departed agent still passes it today, which is a
second, independent reason FR-006 ("leaves the war room ⇒ access revokes") is genuinely new
and cannot lean on `grant()` as-is.

**Decision**: A new, standalone `SignalsProxyGrant` table, **not** foreign-keyed to
anything presence-related, keyed on `(tenantId, incidentId, humanActorId,
agentInstanceId)`. Minted on `join` (`agentInstanceId` is server-issued there via
`randomUUID()`, per `edge.service.ts` — not client-supplied, correcting the first draft's
claim that `join`'s body already carries it). Revoked on `leave` for that exact
`agentInstanceId`, or on the incident resolving (D5), whichever comes first — checked fresh
per call, the same discipline `resolveScope` already applies to `McpGrant` liveness.

The connector surface's `McpGrant.incidentId` (real, populated, enforced — reconfirmed on
review) remains a second, separate grant kind for the hosted-connector caller. See D4 for
why that surface is deferred rather than wired up in this pass.

## D4: Connector surface (`query_signals` MCP tool) — deferred, with reason

**Correction, must-fix from review**: the first draft's Surface B could not actually work
as designed. Every connector tool result passes through `serializeToolResult` →
`redact()` → `assertNoRawIdentifiers()` (`libs/mcp-gateway/src/mapping.ts`,
`redact.ts`), which **throws** if the serialized payload contains anything matching a UUID,
JWT, or opaque-token shape anywhere, and **silently drops** any key named `token`,
`secret`, `userId`, `clientId`, `incidentId`, etc. Real provider payloads routinely contain
UUID-shaped ids (Grafana datasource uids, AWS request ids, trace ids) and keys like
`userId` — a raw `RawResult` would either 500 on ordinary data or come back with fields
silently stripped. Wiring `query_signals` up also touches three more closed lists beyond
`McpScopeName` (`libs/auth/src/mcp-token.ts`'s scope-stripping verifier, `libs/mcp-gateway/
src/registration-policy.ts`'s DCR policy, the consent-screen scope filter in
`mcp-gateway.controller.ts`) plus an existing integration test that asserts
`scopes_supported` equals exactly `['mcp:read', 'mcp:ack']`.

**Decision**: **Defer the connector/hosted-MCP surface to a follow-up feature.** This is an
explicit, recorded deferral per the constitution's mandatory-review rule ("every finding
MUST be fixed, or explicitly and visibly deferred with a recorded reason"), not a silent
scope cut. The reason: making raw provider telemetry survive the connector's redaction
pipeline is its own design problem (an exemption path, or an opaque/pre-redacted envelope
scheme) that deserves its own spec rather than being solved as a side effect of this one.
This pass covers the **Edge Bridge** surface only (D2/D3), which has no such redaction
layer in its path (`edge.controller.ts` routes return data as-is, same as
`SignalsController` does today).

**Consequence for `spec.md`**: User Stories 1-3 and their acceptance scenarios are written
generically as "human or agent" and hold for the Edge Bridge surface as designed. Nothing
in the spec names the connector specifically, so no spec text needs to change — the
deferral is a plan/implementation-scope decision, recorded here.

## D5: Incident-lifecycle revocation — genuinely new, and here's the real mechanism

**Decision**: Subscribe to the incident-status NATS subject, the same way
`OrgMemoryExtractionService`/`ChatReactionService` already do
(`apps/core-api/src/org-memory/org-memory-extraction.service.ts`:
`NatsEventBus.subscribe('landfall.events.*.incident.*', …)`, filtering
`event.type === 'status.changed'` against a `RESOLVED_STATUSES` set). On a resolved
transition, revoke every live `SignalsProxyGrant` for that incident (and, symmetrically, a
matching `humanActorId` filter for the leave case, D3).

**Correction**: the first draft called this "an in-process event" — it's a NATS bus
subscription, and the existing precedent's own `onModuleInit` logs a warning and continues
if the subscribe fails, i.e. **this listener is defense-in-depth, not the primary
enforcement** — if it's ever down, a resolved incident's grants would still exist in the
table. The primary enforcement is the **per-request "incident still open" check** (D2/D6),
read fresh on every proxied call regardless of whether the listener ever fired. This
distinction is stated explicitly so the design isn't accidentally relied on as
single-layer.

**Also new**: `SignalsProxyGrant` needs its own index on `(tenantId, incidentId)` for the
revocation `updateMany` — `McpGrant`'s existing indexes (`tenantId`, `userId`,
`refreshTokenHash`) don't cover this access pattern and the new table doesn't inherit them.

**FR-011 (reopen ⇒ fresh window) consequence, previously undesigned**: for
`SignalsProxyGrant` this is simple — a new row on the next `join`. Note for the record
(not applicable to this pass since D4 defers the connector): had the connector surface
been in scope, "reopen" would necessarily mean the customer redoing OAuth consent, since
`McpGrant.revokedAt` is monotonic — a real user-visible consequence worth flagging if/when
that follow-up feature picks this up.

## D6: Deny before invoke; new failure mode this feature adds (FR-008)

**Decision** (unchanged from D1 in shape, corrected in scope): a hard deny — same
`{ status: 403, error: 'out-of-scope' }` shape `WidgetDataController` already uses — for a
missing/expired/revoked grant, incident-not-open, or investigator-not-present, all checked
*before* `SignalsService.invoke` is called. A genuine provider-side failure still uses the
registry's own existing `{ partial: true, error }` envelope, unchanged.

**New, previously undesigned**: FR-008 requires a denial to be **visible in the war room's
own timeline**, not only in the audit log. `SignalsService` doesn't append timeline events
today (only `SignalsService.recordInvoke` writes to the audit log, `action:
'signal.invoke'`). Reuse the same event-append mechanism `EdgeService` already uses for
`edge.participant.joined`/`.left` (via `@landfall/edge-consolidation`) to append one new
timeline event type — `edge.signals.denied` — **on denial only**, not on every allowed
call, to avoid flooding the timeline with routine reads.

## D7: Attribution — extend the existing audit write, don't invent a new action string

**Correction**: `SignalsService.recordInvoke` **already** writes exactly the audit shape
the first draft proposed reinventing as `'signals.proxy.query'` — `action: 'signal.invoke'`,
`metadata: { source, operation, params, incidentId, connectionId, partial, error }`. Extend
this existing call site rather than adding a parallel action string, which D7 of the first
draft argued against creating and then created anyway.

**Decision**: Add `agentInstanceId`, `agentClientName`/`agentClientVersion` (captured at
`join`, if the connecting client sends them — not currently captured anywhere; new field),
and `humanActorId` to the existing `metadata` object; set `actorType: 'agent'` (confirmed
on review: genuinely unused by any audit-log call site today — 44 `'human'`, 21
`'system'`, 0 `'agent'` — but **is** already used elsewhere on `TimelineEvent`, so "unused"
means unused *in the audit log specifically*, not unused platform-wide) with `actorId` set
to the acting `agentInstanceId`; keep `outcome: allowed | denied` (both existing
`AuditOutcome` values).

**New, previously undesigned — the audit read surface**: `GET /o/:slug/audit` →
`AuditQueryService.query` → `toContract()` projects only `{id, actorType, actorId, action,
targetType, targetId, outcome, occurredAt}` — **`metadata` is dropped**, and there is no
`incidentId` or `actorType` filter. As designed in the first draft, User Story 2 (a
reviewer sees the blended identity) was **unsatisfiable through the only read surface that
exists** — the human, the incident, the source, and the denial reason all live in the
dropped `metadata`. This feature brings a small, bounded extension of that existing
read surface into scope: add `metadata` to `AuditLogEntrySchema`/`toContract()`'s
projection, and add optional `incidentId`/`actorType` query filters to
`AuditQueryService.query`. This is minimal, additive, and the honest way to make SC-002
true rather than leaving it aspirational.

## D8: Write/remediation credentials — explicitly out of scope, not silently assumed covered

**Correction**: the first draft's spec Assumption claimed this feature "scopes the
credential used to execute an already-approved action." Verified false:
`remediation.service.ts` builds `new AwsRemediationAdapter({ ...this.config.aws, allowProd
})` from **process-wide `AppConfigService.aws` config** — not `TenantCredentialResolver`,
not tenant-scoped at all, pre-dating feature 046's per-tenant resolution. This feature does
not touch it. `spec.md`'s Assumptions section is corrected (see the spec diff) to state
this as a known, separately-tracked gap rather than something this feature resolves —
consistent with how the constitution already handles known gaps elsewhere (v1.2.0/v1.4.0's
"known gap, recorded not silently ignored" pattern) rather than papering over it.

## D5-addendum (implementation, 2026-08-23): closing a reopen race the design missed

**Found by the US3 integration test itself, not a review**: a resolve→reopen sequence with
no delay between the two (T020's own test) exposed that `isIncidentOpen` alone doesn't
guarantee FR-011 — if the NATS listener hasn't processed the resolve event yet by the time
the incident reopens, the old grant's `revokedAt` is still `null`, and `isIncidentOpen`
flips back to `true`, so the stale grant is live again. Waiting for/depending on listener
timing to close this would reintroduce exactly the coupling D5 argued against.

**Fix**: `SignalsController.invoke`'s incident-not-open branch now calls
`SignalsProxyGrantService.revokeAllForIncident` **synchronously, inline**, the first time
any call discovers the incident is resolved — not only via the NATS listener. This makes
revocation self-healing on the request path that already exists rather than adding new
timing dependencies: the first denied call after resolution durably closes every grant for
that incident, so a subsequent reopen has nothing stale left to revive, regardless of
whether the async listener has run yet.

**Residual, accepted limitation**: an incident that resolves and reopens with **zero**
proxied-call attempts in between still depends on the NATS listener's timing alone (there is
no call to hook the synchronous revoke off). Not covered by any test or explicit FR wording
beyond "no revival" — recorded here rather than silently glossed over. In practice a human
reopening an incident takes at minimum several seconds of UI interaction, comfortably longer
than NATS delivery, so this is a real but narrow gap, not a live risk.

## D9: Buy-vs-build (unchanged)

No new external OSS component. Composes existing pieces: the existing NATS bus
subscription pattern (D5), the existing audit log (D7), the existing plugin registry (D1),
one new narrowly-scoped table (D3). Per Principle I.

## Constitution Check corrections (integration requirements gate)

Per review: keep items 1 and 3 (per-provider setup guide, incident-triggering) **N/A** —
this adds no new provider. Item 2 (dynamic agent discovery) is satisfied **by
construction**, not N/A — stated explicitly now in `plan.md` rather than left implicit: both
call sites route through the same `@landfall/signals` catalog with zero per-provider
special-casing. Item 4 (the shared "Integrations Architecture" page) genuinely applies and
is promoted from plan-only prose to an explicit `spec.md` FR (FR-013) rather than
"polish work," since the constitution's own wording ties it to an FR, not a good intention.
v1.4.0 item 5 (local runnability without real credentials) is satisfied for free — the
Edge Bridge route already reaches the same locally-composed Grafana/Loki/Prometheus
services every other signals-based feature already documents; noted explicitly rather than
left unmentioned.
