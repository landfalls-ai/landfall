# Research — 046 Per-Tenant Signal Integrations

Phase 0. Every open question in `spec.md` was already resolved by the operator, so this document
records **mechanism decisions** the spec left to the plan, not product questions.

---

## D1 — Where the per-tenant substitution happens

**Decision**: `TenantPluginRegistry extends PluginRegistry`, registered as the provider for the
existing `PluginRegistry` DI token. `invoke()` is overridden to resolve the credentialed plugin from
`ctx.tenantId` at call time; `list()` is overridden to **throw**; a new `listFor(tenantId)` is the
per-organization capability listing.

**Rationale**: This is the whole reason SC-010 can hold. The five paths the superseded approach
missed — `vetting/verification.service.ts`, `diagnosis/chat-reaction.service.ts`,
`live-metrics/live-metrics.service.ts`, `incidents/watcher/watcher.service.ts` and
`libs/dashboard-engine`'s `SignalsDataProxy` — were verified by reading them: **all five reach the
provider through `PluginRegistry.invoke(source, op, params, ctx)` with a real `ctx.tenantId`,
and none of them constructs a registry.** They were handed one. Change what is handed to them and
all five become per-organization with zero edits. A *new* token, or a `resolveRegistry(tenantId)`
call, would have required editing every one of them — which is the definition of "the design has not
actually removed the duplication".

`list()` throwing rather than returning `[]` matters: an empty list is a plausible-looking answer
("this org has configured nothing") and would let a non-tenant caller silently degrade. There is
exactly one residual caller — `SloDefinitionsService.create` — and it is migrated to `listFor`.

**Alternatives rejected**:
- *A new `TenantRegistryFactory` token injected everywhere* — five bespoke edits; fails SC-010.
- *Nest `REQUEST`-scoped provider* — makes every consumer request-scoped by contagion, which breaks
  the watcher and the SLO evaluator (both run outside a request) and is a documented Nest
  performance footgun.
- *AsyncLocalStorage tenant context* — implicit, invisible at the call site, and the tenant is
  already an explicit parameter. Adding ambient state to remove an argument that is already there is
  strictly worse.

---

## D2 — How a caller names a specific connection

**Decision**: add an optional `connectionId?: string` to `TenantContext` (`libs/signals/src/model/raw.ts`).

**Rationale**: FR-023 requires "an explicit connection id always wins", and FR-035 requires a widget
descriptor to name one. The id has to travel with the call. `TenantContext` is already the
per-invocation caller context on every path, it is already threaded, and the spec's Assumptions
state `PluginRegistry`'s *interface* need not change — a new optional field on an existing context
object leaves every method signature untouched.

**Alternatives rejected**: a magic `params.__connectionId` key (collides with provider-shaped params,
which are passed verbatim to the AWS SDK, and would be attacker-influenceable from widget code); a
5th positional argument to `invoke()` (changes the interface the spec says not to change).

---

## D3 — Verifying credentials, and assuming a role (FR-026/FR-027)

**Decision**: add `@aws-sdk/client-sts` (`^3.700.0`, resolving to 3.1101.0 — the same line as every
other `@aws-sdk/*` in the repo) to `libs/integrations` and `libs/signals`. Verification is
`GetCallerIdentity`; role mode is `AssumeRole` → temporary credentials → `GetCallerIdentity`.

**Rationale**: `GetCallerIdentity` is AWS's own canonical "are these credentials usable" call — it
requires no IAM permission at all, so a successful call proves authentication without proving
anything about authorization, which is exactly the FR-027 question ("can this authenticate?") and
not a broader one. It answers for both credential styles with one code path. Role assumption is not
expressible without STS by any route; `@aws-sdk/credential-providers` would have pulled STS in
anyway, with more surface.

**Cost recorded**: this is the feature's only new dependency. It shares its entire transitive tree
with the five `@aws-sdk/*` clients already present.

**Alternatives rejected**: probing with `cloudwatch:ListMetrics` (conflates authentication with
authorization — a valid key with a narrow policy would be refused as "cannot authenticate", which is
a false and unactionable message); no verification at all (rejected by FR-027 by name).

---

## D4 — The secret namespace under multiple connections (FR-021/FR-024/FR-025)

**Decision**:

```
secretRef(tenantId, integrationId, connectionId) =
  connectionId === 'default'
    ? `${prefix}/${tenantId}/integrations/${integrationId}`            // EXACT legacy path
    : `${prefix}/${tenantId}/integrations/${integrationId}/${connectionId}`
```

and migration `0022` backfills `connection_id = 'default'` on every existing row.

**Rationale**: this makes FR-025/SC-012 hold **by construction with no data migration**. Every
pre-existing row keeps `connection_id='default'`, so its computed secret path is byte-identical to
the one its secrets already live at — nothing is renamed, nothing is orphaned, and no administrator
re-enters a Datadog API key. Reads are safer still: `PrismaConfigStore.get()` already reads
`row.secretRef` (the stored path), not a recomputed one, so even a mismatch would be tolerated on
read; the identity property matters for *writes*, where a recomputed path is used.

`'default'` is a reserved connection id, not a "default connection". It names *which* row this is,
never *which one to pick* — FR-023 forbids the latter and no code consults it for selection.

**Alternatives rejected**: a `secretRef` scheme keyed on the row's UUID (correct going forward, but
requires copying every existing secret to a new name and deleting the old — a migration that touches
the secret manager, can half-fail, and buys nothing); a per-tenant single secret blob holding all
connections (one read for all connections, but a rotation rewrites unrelated credentials and the
blast radius of a partial write is every provider at once).

---

## D5 — The 60-second cache (FR-010/FR-011/FR-012)

**Decision**: an in-process `Map<string, {plugin, expiresAt}>` on `TenantCredentialResolver`, keyed
`${tenantId}|${integrationId}|${connectionId}`, TTL 60_000 ms, with the TTL exported as a named
constant and documented where an operator sees it (FR-011).

**Rationale**: the key is exactly what FR-010 specifies, so no hit can cross an organization. What
is cached is the **constructed plugin**, not the credential map — the plaintext exists only inside
the AWS/Datadog SDK client's private fields, which is where it already lived before this feature.
Expiry drops the reference and the entry becomes garbage, which is the whole of FR-012.

A *negative* result (`not-configured`, `ambiguous`) is cached under the same TTL. That is
deliberate and is what makes FR-034 bounded-but-real: adding a connection takes effect within 60s
without a restart, and an organization with nothing configured does not hammer Postgres once per
watcher poll.

**Alternatives rejected**: Redis (rejected by FR-010 by name — it would put plaintext tenant cloud
credentials into the shared store for the first time); no cache (041's own premise, explicitly
invalidated by this spec).

---

## D6 — `config.demoAws` must go, but the sandbox endpoint must come from somewhere

**Decision**: delete the `demoAws` getter; add `demoSandbox` with the **same** `DEMO_AWS_*` env var
names. It is read at exactly two places, both *write* paths at organization-creation time: seeding
the tenant's `aws` connection, and planting the CTF flags into that same sandbox.

**Rationale**: FR-016 and SC-006 ban `config.demoAws` because it was a **second credential source on
the read path** — a parallel registry the read path chose between. After this feature the value is
never a credential source: it is a *seed value*, copied once into an ordinary tenant connection that
the administrator can then edit or replace like any other. FR-029 explicitly preserves SSM's role for
platform configuration, and "where the shared demo sandbox lives" is platform configuration.

The rename is not cosmetic evasion — it is the point. `demoAws` was named for a credential set;
`demoSandbox` is named for an endpoint. Keeping the env var names means `deploy/` needs no change
(and this feature is forbidden from touching it).

**Alternatives rejected**: hard-coding the sandbox URL (unconfigurable per environment; `dev` and
local use different hosts); keeping `demoAws` (banned by name in SC-006).

---

## D7 — Verify-before-save scope (FR-027)

**Decision**: `IntegrationsService.configure()` runs the adapter's `verify()` **before** persisting,
and refuses the save with the adapter's own `detail` message, for providers carrying the `telemetry`
or `cloud` capability — `aws`, `datadog`, `coralogix`, `azure`, `gcp`. Non-telemetry providers
(`slack`, `pagerduty`, `opsgenie`, `telegram`, `teams`, `mock`) keep the existing
configure-then-test-separately behaviour.

**Rationale**: FR-027 sits under "how credentials are supplied", in a feature whose subject is the
telemetry path, and its stated harm is "left to fail later **inside an incident**" — which is the
telemetry read path specifically. Scoping to the capability set this feature owns delivers the
requirement where it was asked for without silently changing the semantics of six providers this
feature is explicitly out of scope for ("Retro-fitting per-tenant configuration to non-telemetry
integrations — they already read per-tenant config correctly").

**Recorded as a deviation from a literal reading of FR-027**, which says "the provider", unqualified.

---

## D8 — Datadog: one config, one connection (FR-009)

**Decision**: the Datadog *signals plugin* is built from the tenant's `datadog` integration config —
the same row the wizard writes. `AppConfigService.datadog` and the `DATADOG_API_BASE/API_KEY/APP_KEY`
env entries are **deleted**. `IntegrationsService.configure('datadog', …)` refuses a second
connection with a 400 naming the cap.

Mapping from the wizard's fields to the plugin's `{apiBase, apiKey, appKey}`: `apiBase` is derived
from the wizard's `site` select (`https://api.${site}`), not stored separately — so an existing
Datadog configuration keeps working with **no key re-entry and no new field** (FR-009's explicit
requirement). A pre-existing row with no `site` resolves to `datadoghq.com`, the adapter's own default.

---

## D9 — The capability token (FR-030, FR-035–FR-041)

**Decision**: a compact `v1.<base64url(payload)>.<base64url(HMAC-SHA256)>` token signed with a
dedicated `WIDGET_TOKEN_SECRET`, distinct from the session key and from feature 042's connector key.
Claims: `aud: 'widget-data'`, `iss`, `exp` (5 min), `tenantId`, `integrationId`, `connectionId`,
`moduleId`, `viewerActorId`, `resources[]`. Minted per render from the viewer's session + the stored
descriptor; **never** written into a published module.

**Rationale**: FR-036 requires a capability, not a parameter set — so every scoping field is a signed
claim and the endpoint reads them **only** from the verified token, never from the request body. The
request body carries the operation and provider params; the organization, connection and permitted
resource set cannot be influenced by widget code because they are not inputs. FR-037's
audience-binding is one string compare, and it is what stops a `widget-data` token being replayed at
a session-authenticated route (and vice versa). FR-038's per-viewer property holds **by
construction**: mint requires a session, and the mint is what supplies `viewerActorId` — a viewer who
cannot open the incident never obtains a token at all.

A bespoke HMAC token rather than `jose`/JWT: Principle I says adopt, and `jose` **is** already a
dependency — but the thing being adopted here would be a general-purpose JWT verifier with algorithm
agility (`alg: none`, `alg` confusion), for a single-issuer, single-audience, single-algorithm,
single-consumer token that never leaves our own trust boundary. A fixed-algorithm HMAC with a
constant-time compare has strictly less to get wrong. **Recorded as a deliberate Principle I
judgement call, not an oversight.**

**Rate limiting** (FR-041) uses `@nestjs/throttler`, already adopted.

---

## D10 — What the sandbox becomes (FR-014/FR-040/SC-021)

**Decision**: `apps/sandbox-worker` stops importing `createPluginRegistry` and stops injecting
`AppConfigService` for credentials. Its `SandboxService` is constructed with a
`CapabilityTokenDataProxy` implementing the same `DataProxy` port over `fetch` to Landfall's
`POST /widget-data`, carrying the token it was given with the render request.

**Rationale**: SC-021 demands this be "asserted structurally, not by inspection of behaviour". After
this change the assertion is a **static** one — the worker's source contains no `@aws-sdk` import, no
`PrismaService`, no `SecretsBackend`, and no telemetry credential field — which is a far stronger
statement than any runtime test. This is also what removes the last global-credential construction
site, so FR-014's "the duplication is genuinely gone rather than documented as a residual" is true.

---

## D11 — Agent connection inference (FR-042)

**Decision**: a pure `inferConnection(context, connections)` scoring an incident's entity/resource
identifiers (account id in an ARN, region, an explicit `connectionId` on the incident's trigger
payload, an endpoint host) against each connection's non-secret configuration. It returns
`{resolved, connectionId, evidence}`, `{unresolved, reason:'no-match'}` or
`{unresolved, reason:'ambiguous', candidates}` — **never** a pick. The result is written **once**
into the durable `Scope` at build time, together with `evidence` (FR-042's "what the agent inferred
*from* SHOULD be recorded").

**Rationale**: FR-042c is the load-bearing part and it is the same shape as FR-023 — the two share
one refusal vocabulary on purpose, so "the agent could not tell" and "the read was ambiguous" are the
same failure mode with the same fail-closed answer. With exactly one connection, FR-023's
single-connection rule answers it and inference never runs.

---

## D12 — Proving isolation at the outbound boundary (SC-001/SC-011/SC-015)

**Decision**: the isolation tests intercept the **AWS SDK's own HTTP request handler**
(`client.config.requestHandler`) on the client the plugin actually constructed, and assert on the
`endpoint`/host and the `Authorization` header's credential scope of the request that left. No test
asserts isolation by reading configuration back.

**Rationale**: SC-001 says "asserted at the outbound boundary, not by inspecting configuration",
because the bug class this feature fixes is precisely *config that looked right and was not used*.
Asserting on the request that actually left is the only assertion that cannot be satisfied by a
correct-looking-but-unused configuration.
