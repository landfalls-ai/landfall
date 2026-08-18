# Research: GitHub Source Control Integration

Every open question below was resolved by **reusing an existing Landfall subsystem** rather than
adding a new one — this feature is a new *provider*, not a new *pattern*, which is the load-bearing
finding of this research pass (Constitution Principle I: reuse Landfall's own core before building).

This feature is also the first one built under the constitution's v1.2.0 integration-requirements
amendment (docs-with-screenshots, dynamic agent access, incident-triggering, one shared
architecture page — see the constitution's "Integration requirements" bullet and this feature's
spec FR-016/FR-017–FR-022).

**Revision note (2026-08-18, post-review)**: a senior review against the live source found that
several of this document's original claims about "existing, already-wired" mechanisms were
aspirational-doc claims (`EDGE_AGENT_INTEGRATION.md`) rather than shipped code, or named the wrong
concrete file/type. D3, D5, and D8 are rewritten below to reflect what actually exists today, with
the gaps each one closes named explicitly rather than papered over. D10–D12 are new decisions this
review pass added. Every other decision (D1, D2, D4, D6, D7, D9) was checked against source and
holds as originally written, with small corrections noted inline.

## D1 — Connection lifecycle: reuse the `IntegrationAdapter` framework (`libs/integrations`)

**Decision**: GitHub becomes a new `IntegrationAdapter` (`apps/core-api/src/integrations` /
`libs/integrations`), registered in `IntegrationRegistry` next to `AwsIntegrationAdapter`,
`DatadogIntegrationAdapter`, etc. It gets an `id: 'github'`, a `configSchema` (see D2 for exactly
which fields — corrected below), a `docsPath: 'integrations/github'`, and a `verify()` that calls
the real GitHub API with the tenant's installation before the connection is persisted.

**Rationale**: This is the exact seam every other provider (AWS, Datadog, Coralogix, Azure, GCP,
PagerDuty, Opsgenie, Slack, Teams, Telegram) already goes through: config schema drives the admin
wizard, `verify()` proves the credential works before it's trusted, non-secret config lives in the
tenant-scoped, RLS-protected `ConfigStore` (feature 041), and secret *values* go through the
`SecretsBackend` port to AWS Secrets Manager — never a DB column, never source. Building a parallel
"connections" concept for GitHub would violate Principle I for no benefit; every property this
feature's spec asks for (FR-001, FR-002, FR-010, FR-011) is what this framework already provides.

**Confirmed against source, two additions**:
- `VERIFY_BEFORE_SAVE` (`apps/core-api/src/integrations/integrations.service.ts:68`) is a literal
  `Set<string>` an engineer must add `'github'` to by hand — it is not inferred from the adapter.
  Named explicitly in `plan.md`'s Project Structure now; previously implied but not listed.
- `SINGLE_CONNECTION_PROVIDERS` (same file, line 76) is correctly **not** getting `'github'` added
  to it (see Alternatives below) — this was checked against the real `Set` literal, not assumed.

**Alternatives considered**:
- A bespoke GitHub-only connection table/flow. Rejected — duplicates `ConfigStore` +
  `SecretsBackend` + the verify-before-save wizard for zero gain, and would need its own audit/RLS
  work that feature 041 already solved once.
- Reusing `SINGLE_CONNECTION_PROVIDERS`-style single-connection-per-tenant constraint (like
  Datadog). Rejected — an organization plausibly has more than one GitHub org (e.g. a product org
  and an infra org), and `libs/integrations` already supports multi-connection providers (AWS does,
  for multiple accounts) via `connectionId`. GitHub is **not** added to that restriction set.

## D2 — Authorization: one platform-level GitHub App, per-tenant `installationId` — not a per-tenant credential

**Decision (revised)**: Landfall registers **one** GitHub App at the platform level (App ID + a
private key, used to sign short-lived JWTs and mint installation access tokens on demand — the
standard GitHub App auth flow). An org admin installs *that* App on their GitHub org, choosing
which repos it can see at install time (GitHub's own native repo-scoping UI) and is redirected back
to Landfall with an `installation_id`. The `github` connection's `ConfigStore` row stores
`orgLogin` and `installationId` **only** — both non-secret, tenant-identifying, but neither one a
credential. `IntegrationAdapter.verify()` and the `SourcePlugin`'s runtime calls both go through a
platform-level "App auth" component that: signs a JWT with the App's private key (`SecretsBackend`,
platform-scoped, not per-tenant), exchanges it for a per-`installationId` access token (GitHub
caps these at ~1 hour), and caches that token in memory keyed by `installationId` until shortly
before expiry. No installation access token is ever persisted to `ConfigStore` or `SecretsBackend`
— it is a runtime-only, short-lived artifact, re-minted on demand.

**Why this replaces the original design**: the original `research.md` described a per-tenant
`secret` field holding "the resulting installation ID + a generated installation-access-token" as
if it were one stable credential to store. It is not — GitHub App installation tokens expire in
about an hour, so persisting one produces a connection that silently breaks. The fix is not "store
a shorter-lived secret" but recognizing the credential shape is different in kind: **one shared
platform secret (the App private key) plus a per-tenant, non-secret pointer (`installationId`)**,
not N independent per-tenant secrets the way Datadog/AWS/PagerDuty work.

**Rationale**: A GitHub App is org-owned and repo-scoped by GitHub itself (satisfies FR-002's "admin
chooses which repos" without Landfall re-implementing repo-selection UI), is revocable by the org
independent of any one person's GitHub account, and short-lived, minted-on-demand tokens are
least-privilege by construction — better than a long-lived PAT tied to a human. It also cleanly
satisfies FR-011 (disconnect = uninstall/revoke, immediate and total).

**New isolation surface, named honestly (not "zero new isolation surface")**: because the App
private key can, in principle, mint a token for **any** installation of that App, the tenant
boundary is no longer "the tenant's own independent credential" (every other provider's model) —
it becomes "the `installationId` recorded against this tenant's `ConfigStore` row is correct, and
is written from nowhere except a GitHub-verified callback." Concretely: `installationId` MUST be
accepted only from the signed GitHub App install callback (`installation_id` + a verifiable `state`
parameter minted by Landfall at flow start and checked on return), **never** from a client-supplied
config body — the existing wizard pattern (admin types config into a form) does not apply to this
one field. `libs/integrations`' `IntegrationAdapter.verify(config, ctx)` signature
(`libs/integrations/src/types.ts:52`) only receives the tenant's config and a
`{ tenantId, fetchImpl, nowMs }` context — it cannot mint a token on its own, so the App-auth
component (JWT signing + token exchange + cache) is injected into the adapter the same way
`AwsIntegrationAdapter` receives its dependencies via `IntegrationsService` construction
(`integrations.service.ts:135`), rather than the adapter owning credential material itself.

**Alternatives considered**:
- Personal OAuth token (a human's own GitHub OAuth grant). Rejected as the primary path — ties
  tenant-wide agent access to one person's GitHub identity and permission set, which breaks the
  moment that person leaves or has narrower repo access than the org needs; also harder to reason
  about for FR-010 (per-tenant isolation) since the same human could belong to multiple tenants'
  GitHub orgs. Left as a documented *fallback* only for a solo/personal-org tenant that cannot
  install a GitHub App, recorded as a follow-up, not built in this feature.
- Fine-grained PAT per tenant, entered manually. Rejected as primary — same least-privilege
  contract as a GitHub App in theory, but the admin (not GitHub) is trusted to scope it correctly
  and rotate it, and there is no native "select these repos" UI on GitHub's side for a bare PAT the
  way there is for an App installation. It would also have sidestepped the token-TTL problem above,
  which is exactly why it looked simpler in the original pass — but it reintroduces the "admin
  responsible for rotation" weakness the App model exists to avoid.
- Storing a per-tenant installation token anyway, refreshed by a background job before each
  ~1-hour expiry. Rejected — needlessly stateful (a scheduler, a refresh failure mode, a stale-token
  window) for something the standard GitHub App auth flow already does statelessly on every call.

**Dependency naming** (was vague — "one new dependency", corrected): the GitHub App JWT+token flow
needs an App-auth client (`@octokit/auth-app`, which pulls in `@octokit/app`) plus a request client
(`@octokit/rest` and/or `@octokit/graphql`, needed for blame — see D3) and a JWT-signing library the
`@octokit/auth-app` chain already depends on transitively. This is a small dependency **family**,
not "one package" — name the actual packages added to whichever `package.json` hosts
`libs/signals`/`libs/integrations` (root `package.json` carries zero `dependencies` today; per-lib
`package.json` is where `@datadog/datadog-api-client` already lives, so `@octokit/*` follows the
same per-lib placement). No Renovate/Dependabot config exists in this repo today, so there is no
automated update path for a new dependency family — worth flagging at PR review time, not a blocker.

## D3 — Runtime read access: a new `SourcePlugin`, reached through the *existing generic* plugin endpoints — plus one new generic agent tool this feature must build

**Decision (revised)**: GitHub's runtime read surface (search code, get file contents, list
commits/PRs, diff a commit/PR, blame a file/line, correlate a deploy SHA to commits) is implemented
as a `github` `SourcePlugin` (`libs/signals/src/plugins/github/github.plugin.ts`), registered in
the same `PluginRegistry` that already serves `cloudwatch`/`datadog`/`coralogix`.

**Correction — what "reached through the existing tools" actually means**: the original research
claimed the investigator agent already reaches plugins via `get_signal_catalog`/`query_signals` MCP
tools "already in the edge-bridge contract." That citation was to `EDGE_AGENT_INTEGRATION.md` §9.1,
which is a **design document for a not-yet-built MCP surface** — neither tool exists in the live
edge-bridge tool set (`join_war_room`, `get_brief`, `get_updates`, `read_timeline`, `search_context`,
`post_finding`, `note`, `post_widget`, `upload_artifact`, `propose_action`, `record_activity`), and
neither exists as a diagnosis-agent tool either. What *does* exist and is genuinely generic today:

- `GET /o/:slug/plugins` and `POST /o/:slug/incidents/:id/plugins/:source/invoke`
  (`apps/core-api/src/signals/signals.controller.ts:37-64`) — a real, already-generic, per-source
  listing and invoke pair, gated only by session membership (`SessionAuthGuard` +
  `@RequirePermission('member')`; no finer per-capability grant exists at this boundary today).
- Generated dashboard-widget code, which already resolves data through this same registry via
  `signals-data-proxy` (`libs/dashboard-engine/src/proxy/signals-data-proxy.ts`) and the
  `WidgetRequestSchema`'s `{ source, operation, resource }` query shape
  (`libs/contracts/src/dto/agent.ts:72-81`) — this path is genuinely dynamic already: a widget
  naming `source: 'github'` needs no new dashboard-engine code once the plugin is registered.
- The diagnosis agent's own **fixed-shape** tools — `query_metric`/`discover_metrics`/
  `discover_log_groups` (`libs/contracts/src/dto/agent.ts:17-24`) — which is where the gap is:
  `QueryMetricInputSchema` requires a single `resource: z.string().min(1)`, shaped for a metric/log
  identifier. `searchCode({ query, owner, repo })`'s multi-field params don't fit it, and there is
  no existing agent tool that takes an arbitrary `{ source, operation, params }` triple the way the
  widget path already does.

So the dashboard-widget path already satisfies "dynamic, no per-provider code" today; the
**conversational investigator-agent** path does not, and FR-021 requires it to. Closing that gap is
D10, below — a small, generic, non-GitHub-specific addition this feature is responsible for
building, not a pre-existing wire this feature merely plugs into. The Constitution Check row for
integration-requirements item 2 is corrected in `plan.md` to say so honestly.

**Wiring is not just "register a plugin"**: the `SourcePlugin` interface itself
(`libs/signals/src/plugins/plugin.ts`) is genuinely provider-agnostic — `operations()` + `invoke()`,
raw pass-through, no write methods, `PluginRegistry.invoke()`'s graceful `partial: true` degradation
— but a new source must additionally be threaded through four separate, closed switches before it
is reachable at all:

1. `SignalsProxyConfig` / `createPluginRegistry()` (`libs/signals/src/proxy/proxy.ts`) — a closed
   `{ aws?, datadog?, coralogix? }` config and a three-arm if-chain that constructs the registry.
2. `TenantCredentialResolver.SOURCE_TO_INTEGRATION` and `INTEGRATION_TO_SOURCE`
   (`apps/core-api/src/signals/tenant-credential-resolver.ts:46,53`) — the file's own comment calls
   this "the ONLY place the two vocabularies meet; a source absent from it is not a telemetry source
   an organization can configure, and is therefore never offered."
3. `TenantCredentialResolver.buildRegistry()` (same file) — another closed if-chain
   (`cloudwatch`/`datadog`/`coralogix`, else `unknown-source`) that must grow a `github` arm.
4. `INTEGRATION_TO_SOURCE`, separately consumed by `apps/core-api/src/widget-data/
   widget-data.controller.ts:71` as an out-of-scope check for widget-data tokens — without an entry
   here, the widget-reuse benefit claimed above does not actually work.

All four are now named in `plan.md`'s Project Structure; the original plan named only #1 (partially)
and the plugin registration itself.

**Audit — corrected claim**: not every `PluginRegistry.invoke()` caller is audited automatically.
Auditing lives in `SignalsService.recordInvoke` (`apps/core-api/src/signals/signals.service.ts:124`)
and the widget-data controller's own recording — callers that reach the registry directly
(`slo-evaluator.service.ts`, `live-metrics.service.ts`, the incident watcher) bypass it. This
feature's data model (`data-model.md` §6) is corrected to say audit is guaranteed **only** for calls
through `SignalsService` or the widget-data proxy, and the `github` plugin must never grow a
direct-registry call site that skips both.

**Rationale (unchanged)**: `SourcePlugin` is provider-agnostic in its actual interface; nothing about
it is telemetry-specific. Once the four switches above are threaded and D10's generic tool exists,
GitHub inherits the same graceful-degradation / audit / credential-proxy guarantees every other
plugin has, and dashboard widgets get GitHub data for free through the existing generic proxy.

**Alternatives considered**:
- New dedicated, GitHub-specific agent tools (`search_code`, `get_file`, `list_commits`, `blame`, …)
  instead of a `SourcePlugin` + one generic tool. Rejected — this is exactly the "operations on a
  source" shape the generic `{source, operation, params}` pattern already generalizes (it's the same
  shape `WidgetRequestSchema` already uses); dedicated tools would duplicate discovery, auditing, and
  the credential-proxy boundary per provider, and would NOT get dashboard-widget reuse for free.
- A wholly separate "code intelligence" service. Rejected outright — no product requirement needs
  anything beyond read/search/diff/blame against the GitHub API; this is squarely inside the
  existing read-only, credential-proxied plugin contract, once properly wired.

## D4 — Service → repository mapping: reuse `ConfigStore`, not a new table

**Decision**: FR-005's service-to-repo mapping is additional, tenant-scoped configuration on the
`github` connection's `ConfigStore` entry (a `repoMappings: { service: string; owner: string; repo:
string }[]` field alongside the connection's own config), not a new database table.

**Rationale**: The mapping is small (bounded by the number of services an org names, not by
incident volume), changes rarely, and has no independent lifecycle from the connection it belongs
to — deleting the connection should delete the mapping, which falls out for free if it lives inside
the same config row. `ConfigStore` (feature 041) is already the tenant-scoped, RLS-protected,
non-secret-config home for exactly this shape of data. Confirmed against source:
`partitionSecrets`/`validateConfig` genuinely route unknown, non-secret keys straight into
`ConfigStore`'s opaque `nonSecrets` JSON, so this really is a zero-migration addition.

**Alternatives considered**:
- A dedicated `service_repo_mappings` table. Rejected for v1 — no requirement needs independent
  querying, pagination, or a lifecycle separate from the connection; revisit only if mapping volume
  or query patterns outgrow a config blob (an explicit non-goal check, not a current need).
- Automatic mapping inference (from deploy tooling, CODEOWNERS, or repo topics). Out of scope per
  the spec's own Assumptions — admin-curated mapping is the v1 default; inference is a named future
  enhancement.

See D11 below for how an admin *edits* `repoMappings` without clobbering the connection's stored
secret-adjacent fields — a real gap the original plan missed.

## D5 — Code-location provenance on findings: three explicit, additive schema edits — not a free-riding field

**Decision (revised)**: A source-control finding is posted as an ordinary `agent.finding` (or, from
the edge bridge, `edge.finding`) event — **not** `finding.published`, which does not exist anywhere
in this codebase (the original research's citation was to one web test fixture's made-up event
name, not a real type). The real event constants are `EDGE_EVENT_TYPES.finding = 'edge.finding'`
(`libs/edge-consolidation/src/types.ts:25`) and the diagnosis agent's own `agent.finding` counterpart
(`libs/contracts/src/dto/agent.ts`). Its payload gains one additive, optional field: a `codeRef`
object — `{ provider: 'github', owner, repo, ref (commit SHA), path?, lineStart?, lineEnd?,
pullRequestNumber?, permalink }`.

**Correction — this is NOT free-riding on an open payload shape**: the original rationale asserted
"none of them assume a fixed payload shape... `codeRef` is simply present." Checked against source,
this is false — both finding-authoring paths **whitelist** their payload fields explicitly, and
would silently drop an unlisted `codeRef`:

- `PostFindingInputSchema = z.object({ text, resource })`
  (`libs/contracts/src/dto/agent.ts:26-29`) — the diagnosis agent's own tool-input schema.
- `AgentFindingPayloadSchema = z.object({ text: z.string(), resource: z.string() })`
  (same file, line 63) — the resulting timeline-event payload schema. Zod strips unknown keys by
  default; a `codeRef` submitted today is discarded, not stored.
- `contributionEvent()`'s `'finding'`/`'note'` arms (`libs/edge-consolidation/src/events.ts:57-63`)
  — build `{ ...base(actor, at), text: String(body.text ?? ''), resource: body.resource,
  provenance: body.provenance }` from the edge bridge's `post_finding`/`note` calls. This does
  **not** spread the caller's full `body`; the whitelist is deliberate (the neighboring `action` and
  `widget` arms use the same pattern specifically to strip fields that shouldn't reach the
  timeline), so a `codeRef` sent by an edge agent is silently dropped exactly the same way.

**Fix**: three explicit, additive schema edits are required — none of them a migration, all of them
"add one optional field to a Zod object" — and are now named in `plan.md`'s Project Structure:
`PostFindingInputSchema`, `AgentFindingPayloadSchema` (both `libs/contracts/src/dto/agent.ts`), and
the `'finding'`/`'note'` arms of `contributionEvent()` (`libs/edge-consolidation/src/events.ts`).
Once those three land, every *reader* of a finding (vetting quorum/tally, timeline rendering, the
manager brief) is generic enough to need no change — that half of the original claim holds.

**Rationale**: `EDGE_AGENT_INTEGRATION.md` §10.4 already lists "Code locations when intentionally
shared" as an anticipated field of the finding schema, so this is completing a documented gap, not
inventing new surface — the *field* was always the right idea; the mistake was assuming it would
arrive for free. This is the same "additive event payload field, zero migration" discipline the
platform has used repeatedly (e.g. feature 051's `voice.recording_expired`), just requiring the
schema edits that discipline always actually needs.

**Alternatives considered**:
- A new, separate `source-control-finding` event type. Rejected — a source-control finding is still
  a finding (it has a claim, confidence, evidence); splitting the event type would fork every
  downstream consumer for a distinction a payload field expresses without forking anything.
- Widening `resource: z.string()` itself to carry a structured code reference (e.g. a URI-shaped
  string encoding owner/repo/ref/path). Rejected — `resource` is read elsewhere as a plain
  provenance string (e.g. by `PoliciesGuard`'s scope check, per the file's own comment on
  `PostFindingInputSchema`); overloading its meaning risks breaking that check for non-GitHub
  findings. A separate, optional `codeRef` field is additive and leaves `resource`'s contract alone.

## D6 — Read-only enforcement: at the credential layer, not by agent convention

**Decision**: The GitHub App itself is granted only read permissions (`contents:read`,
`metadata:read`, `pull_requests:read`, plus the trigger-specific read scopes D8 needs) — there is no
write scope for the installed app to exercise even if a call attempted one. `SourcePlugin.invoke()`
additionally only ever calls read-shaped GitHub REST/GraphQL endpoints; there is no code path
capable of issuing a write call.

**Rationale**: Constitution Principle V ("Automation MUST NOT write to production or mutate tenant
state unattended") and this feature's own FR-004 require this to be true even under a compromised
prompt or a buggy plugin — "the agent is told not to write" is not an acceptable control on its own
anywhere else in this codebase (see `libs/mcp-gateway`'s `isReadOnlyTool` write-gate, or `libs/
signals`' own "deliberately no write/mutation methods" comment), and this feature follows the same
bar: the credential itself cannot write, so there is no reliance on application-layer discipline
alone.

**Added consideration (review finding W1)**: the security-alert and Actions read scopes D8's
incident-triggering needs are not equivalent in sensitivity to `contents:read` even though both are
technically read-only. `secret_scanning_alerts:read` exposes the location/metadata of leaked
credentials across every granted repo, and Actions-run read exposes workflow logs, which routinely
contain secrets-adjacent output. Two mitigations, both now recorded as requirements:
- Trigger scopes are requested as an **install-time-optional** permission set — a tenant may enable
  code-browsing (`contents:read`/`pull_requests:read`) without granting security-alert read, and
  vice versa (this was already implied by the spec's independence between US2 and US6, now made an
  explicit permission-grant fact, not just a Landfall-side config toggle over a uniformly-broad
  grant).
- A `secret_scanning_alert` webhook payload MUST be redacted before it is persisted to an incident
  timeline (readable by every room participant including guests): retain the secret **type**, repo,
  and alert URL; drop the matched-secret location/fragment fields GitHub's payload otherwise
  includes. New FR added to `spec.md` for this.

**Alternatives considered**:
- A full-scope GitHub App (or PAT) with write access, relying on the plugin/tool layer to only ever
  call read operations. Rejected — a defense-in-depth failure (a bug, a future careless addition to
  the plugin, or a compromised dependency) would then be able to write to a customer's repository,
  which is exactly the failure mode Principle V exists to prevent.
- Two separate, narrowly-scoped GitHub Apps (one for code-browsing, one for security-alert
  triggering) instead of one App with an optional broader scope set. Considered seriously given W1
  above, but rejected for v1 — GitHub Apps support per-installation optional permission requests
  within a single App manifest, which gets the same "browsing without security-alert access"
  property without doubling the admin's install flow, the connection model, and the docs. Revisit if
  a customer's security review specifically objects to one App requesting both scope families.

## D7 — Docs: the existing per-provider docs page, not a new doc pattern

**Decision**: `docsPath: 'integrations/github'` resolves to a new `apps/docs/src/pages/integrations/
Github.tsx`, registered in `apps/docs/src/nav.ts` and the docs index card — the same shape as
`Aws.tsx` / `Coralogix.tsx`, per the constitution's binding "Integration requirements" policy
(v1.2.0, item 1) and this feature's FR-016. The page includes an annotated screenshot walkthrough
of the App-install flow (GitHub's own install/repo-selection screens, then Landfall's connection
confirmation) — screenshots are now a required part of every integration's setup guide.

**Rationale**: No reason to deviate from the established pattern; it is a direct requirement, not a
design choice.

## D8 — Incident triggering: a new `github` source in the existing multi-source trigger pipeline

**Decision (revised in three ways — webhook topology, trigger-vocabulary target, and dedup
mechanism)**:

**(a) Webhook topology — one platform-level route, not a per-tenant one.** The original design
proposed `POST /o/{slug}/triggers/github` with a per-tenant webhook secret "generated by Landfall
... given to GitHub during webhook setup." That is the shape of a *per-repository* webhook a repo
admin sets up by hand — a GitHub **App** has exactly **one** webhook URL and **one** webhook secret,
both configured once on the App itself at platform level, and GitHub cannot be told to call a
per-tenant URL. The corrected design: a single, un-slugged route (matching the existing
`POST /triggers/pagerduty/:slug`-style top-level `/triggers/...` prefix rather than the
session-authenticated `/o/:slug/...` prefix), HMAC-SHA256-verified against the **App's own** single
webhook secret (`SecretsBackend`, platform-scoped — the same tier as D2's App private key, not a
per-tenant `ConfigStore` field). The tenant is resolved **after** signature verification, from the
payload's `installation.id` looked up against the `github` connections table — never from a URL
segment, because GitHub never sends one.

**(b) Trigger-vocabulary target — `TriggerSourceSchema`, not `TriggerSource`.** There are two
disjoint "trigger source" vocabularies in this codebase, and their disagreement is already tracked
as open work (`libs/contracts/src/trigger-events.ts:50`, story #320):
`libs/triggers/src/types.ts`'s `TriggerSource = 'datadog' | 'coralogix' | 'grafana' | 'pagerduty'`
(used by `CanonicalTrigger`/similarity), and `libs/contracts/src/trigger-events.ts`'s
`TriggerSourceSchema` — the Zod enum (`datadog | cloudwatch | manual | edge-investigation |
pagerduty | opsgenie | coralogix`) that actually types `NormalizedTrigger.source`
(`apps/core-api/src/triggers/triggers.types.ts:12`) and stamps the real `incident.triggered`
payload. **`TriggerSourceSchema` is the one that matters for incident creation** — it widens
additively to admit `'github'` (a plain `z.enum` widening only ever admits more, per the file's own
comment). A matching arm must also be added to the severity resolver
(`apps/core-api/src/triggers/resolve.ts`), whose per-source if-chain the file itself flags, in
comments, as having already been the missed-arm bug twice.

**(c) Deduplication — an explicit `externalRef` lookup, not `similarity.ts`.** The original design
claimed `libs/triggers/src/similarity.ts` prevents duplicate incidents from a redelivered webhook.
Checked against source: `similarity.ts` (`findSimilarIncidents`) is a pure **ranking** function
surfaced at `GET /o/:slug/incidents/:id/similar` as a human-facing suggestion — it creates nothing
and suppresses nothing. Real duplicate prevention in this pipeline is per-source and explicit:
PagerDuty does a raw JSONB lookup on `payload->'externalRef'->>'deliveryId'`/`->>'id'` over
`incident.triggered` before creating anything (`apps/core-api/src/triggers/pagerduty.service.ts:
171-190`); Opsgenie goes further with a dedicated `OpsgenieAlertLink` table carrying a
`@@unique([tenantId, opsgenieAlertId])` constraint, written inside the same transaction as incident
creation (`triggers.service.ts:218-227`), specifically because "every Opsgenie redelivery landing in
that window opens ANOTHER war room." GitHub needs the same shape: every routed delivery is stamped
`externalRef: { system: 'github', deliveryId: <X-GitHub-Delivery header>, id: <alert node_id |
workflow_run id> }` on `incident.triggered`, and the controller performs the same `externalRef`
JSONB lookup `PagerDutyWebhookService` already does before creating an incident. No new table is
needed — this reuses the exact JSONB-lookup mechanism PagerDuty already established, not a new one.

**Event routing (unchanged from the original curation, still correct)**: `code_scanning_alert`,
`secret_scanning_alert`, `dependabot_alert` (create/reopen actions, above a configured severity
floor), and `workflow_run` (`completed`, `conclusion: 'failure'`) on a tenant-designated
"deploy-critical" workflow. `installation` and `installation_repositories` events are additionally
routed — not as incident triggers, but as **connection-state** events: `installation.deleted` or
`installation_repositories.removed` (covering the repos the tenant granted) transitions the
`github` connection straight to `disconnected` and evicts any cached credential, rather than waiting
for the next scheduled health check (closing a gap the original design left at "next health check,"
which is slower than SC-006 promises and is free to fix since the webhook channel already exists).

**Rationale**: Satisfies FR-017–FR-019 and the constitution's incident-triggering requirement
(v1.2.0, item 3) by adding a new *source*, not a new *pipeline* — severity resolution and audit are
inherited, and dedup is inherited **in mechanism** (the `externalRef` pattern) even though it
requires a GitHub-specific `externalRef` shape, exactly as every other source already has its own.
Signature verification before any incident-creation logic runs mirrors the existing PagerDuty guard
precisely (FR-018), including its **uniform-401** invariant: `pagerduty-signature.guard.ts` states
explicitly (and the file's own comment forbids "improving" this into a 404) that an unresolvable
tenant and a bad signature must return an *identical*, reason-free 401 — otherwise the endpoint
becomes an oracle for enumerating which orgs/installations are connected. The GitHub guard follows
the same rule; the distinct reason (bad signature vs. unknown installation) goes only to
`webhook-rejection-audit.ts`, never to the HTTP response.

**Alternatives considered**:
- Deriving incident-triggering from the read-only `SourcePlugin` (D3) by having the agent poll for
  new alerts. Rejected — polling is slower, less reliable, and duplicates work the existing
  *push*-based webhook pipeline already does well.
- A bespoke GitHub-only incident-creation path parallel to `libs/triggers`. Rejected for the same
  reason D1 rejected a bespoke connection framework — it would fork severity resolution and
  deduplication logic that already exists and is already tested.
- Treating every GitHub event type as trigger-eligible. Rejected — a routine `push` or
  `pull_request` event is not itself incident-worthy; a tenant configures which workflows count as
  "deploy-critical" rather than the platform guessing from workflow names.
- A per-tenant webhook secret, kept despite the App-level reality, by fronting it with a Landfall
  relay that re-signs/re-routes per tenant. Rejected as needless complexity solving a problem that
  doesn't exist — `installation.id` in the payload already disambiguates the tenant; there is no
  reason to simulate per-tenant secrets on top of a single-webhook system.

**Known gap** (explicit, not silently deferred — recorded in the constitution amendment and
`spec.md`'s Assumptions): this decision makes GitHub itself fully compliant with the
incident-triggering requirement, but does not retroactively add triggering to AWS, Azure, GCP,
Slack, Teams, or Telegram — those remain a separate backlog item.

**Docs-site consequence**: today's docs site has no dedicated "Triggering Integrations" section —
`apps/docs/src/nav.ts`'s `DocPage['section']` union is currently `'Get started' | 'Integrations' |
'Reference' | 'Legal'`, and the three providers that already trigger incidents (Datadog, PagerDuty,
CloudWatch/AWS) each just mention it inline on their single `Integrations` page. FR-020 requires
GitHub's triggering documentation to live in its *own* dedicated section, which means widening that
union (additively — `'Triggering integrations'` joins the existing four) **and** adding it to the
separate `SECTIONS` render-order array (`apps/docs/src/nav.ts:128`, consumed by
`apps/docs/src/Layout.tsx:21` to build the sidebar) — the union alone makes a page type-check but
not render; both are needed, and both are now named in `plan.md`. This feature does not retrofit
Datadog/PagerDuty/AWS's existing pages into the new section — only GitHub gets the dedicated section
as the first mover; folding the other three in afterward is reasonable low-risk follow-up work, not
blocking this feature.

## D13 — NEW (found during implementation, not during review): one small migration is needed after all — a `SECURITY DEFINER` installation→tenant resolver

**Decision**: `github-webhook.controller.ts` (T005) must resolve which tenant a verified delivery belongs to from `payload.installation.id` alone (research D8(a): one platform-wide webhook route, no `:slug` in the URL — confirmed correct, GitHub Apps genuinely have no per-installation webhook URL). Every tenant-scoped read in this codebase runs inside `withTenant(tenantId, …)`, which requires already knowing the tenant — but here the installation id is what's used to *discover* the tenant in the first place, the exact chicken-and-egg `libs/persistence/src/tenant/resolve-tenant.ts` documents for slug resolution. Under the production `landfall_app` role (`NOBYPASSRLS`, every table `FORCE ROW LEVEL SECURITY`), a plain query for "which tenant configured this `installationId`" matches zero rows by construction. The fix is the same one already used for slug resolution: a narrow `SECURITY DEFINER` Postgres function — `landfall_resolve_github_installation(installation_id text) RETURNS TABLE(tenant_id uuid, connection_id text)` — added by a real migration, that runs as the table owner and exposes only this one lookup (nothing else about the row), mirroring migration `0006_app_role`'s `landfall_resolve_tenant_by_slug` exactly, including its fallback: `resolveTenantIdBySlug`'s pattern of trying the function and falling back to a direct query on Postgres `42883 undefined_function` (dev/CI's `prisma db push` schema, which never runs raw-SQL migrations and always connects as superuser there) must be replicated for this new function too.

**Correction this makes to every prior artifact**: `spec.md`, `plan.md`, `data-model.md`, and this file's own D1–D12 all say "zero migrations" — that claim is retracted. This is genuinely **one** small, narrowly-scoped migration (one `SECURITY DEFINER` function + a supporting index on the installation-id lookup path), not a schema change to any existing table's shape, and not a new table (`data-model.md`'s "no new table" claim for connection storage itself still holds — `ConfigStore`'s existing `integration_configs` table is unchanged; only a function reads it from outside tenant scope, exactly as `landfall_resolve_tenant_by_slug` already does for `organizations`).

**Rationale**: PagerDuty and Opsgenie's webhook guards never hit this problem because their route topology is different — the tenant is named in the URL (`/triggers/pagerduty/:slug`), so they resolve slug→tenant via the *already-migrated* `landfall_resolve_tenant_by_slug`, and the signature check happens after. A GitHub App's webhook has no per-tenant URL at all (confirmed against GitHub's real product design, not assumed) — the tenant is only discoverable from data *inside* the verified payload, which is a materially different shape of problem and needs its own resolver, not a reuse of the slug one.

**Why this wasn't caught by the mandatory senior review (constitution v1.3.0)**: that review verified the *design's* claims against source — and at the design stage, "one platform-wide webhook route, tenant resolved from `installation.id`" was itself already a correction the review produced (research D8(a), fixing the original per-tenant-URL design). What neither the original design nor that review checked was whether the *resolution mechanism* for "installation.id → tenant" was actually buildable under this codebase's enforced RLS — that only became apparent while implementing the guard and tracing how `resolveTenantIdBySlug` actually works. Recorded as a lesson for `tasks.md`-generation going forward: a task description naming a lookup that has no obvious existing tenant-scoped query path is worth a source check *before* implementation starts, not only at the design-review stage — the same discipline the v1.3.0 review gate established, applied one level deeper.

**Alternatives considered**:
- A dedicated `github_installations(installation_id PK, tenant_id, connection_id)` lookup table, maintained alongside (not instead of) the `ConfigStore` row, instead of a `SECURITY DEFINER` function over the existing table. Considered — it would let the lookup be an ordinary indexed read with no RLS involvement, at the cost of a second migration (the table) and a second place that can drift from `ConfigStore`'s own row (create/update/disconnect must keep both in sync). Rejected in favor of the function for now, matching the existing slug-resolution precedent exactly rather than introducing a new pattern; revisit if `installationId` lookups turn out to be a hot enough path that avoiding the function-call overhead matters (unlikely — this runs once per webhook delivery, not once per read).
- Embedding a tenant identifier in the webhook URL after all (e.g. a Landfall-chosen per-tenant path segment GitHub is told to call). Rejected — GitHub Apps have exactly one configured webhook URL, platform-wide, with no per-installation override; this is a hard product constraint, not a design preference this feature could route around.

## D9 — One shared "Integrations Architecture" docs page, not a per-integration architecture doc

**Decision**: The constitution's item 4 (v1.2.0) — "one current Integrations Architecture page" —
is satisfied by a single page, `apps/docs/src/pages/architecture/Integrations.tsx`, covering the
connector framework (`IntegrationAdapter`/`ConfigStore`/`SecretsBackend`), the dynamic agent-access
model (the generic plugin-listing/invoke endpoints, the widget-data proxy, and D10's new generic
agent tool), and the incident-triggering model (`libs/triggers`, webhook signature verification,
`externalRef` dedup) at a level appropriate for a technical customer/security-reviewer audience —
not per-provider internals. This feature is the first to create the page; it updates the page to
include GitHub as a worked example (FR-022) rather than writing a GitHub-only architecture doc.

**Rationale**: The constitution phrases this as ONE maintained page, not one page per integration —
otherwise it duplicates the same architecture description N times and drifts. A single shared page
is also what a customer/security-reviewer actually wants: how the platform's integration model
works as a whole, with each provider's setup guide (D7) linking to it for the shared parts.

**Alternatives considered**:
- An internal, repository-root architecture document (the `EDGE_AGENT_INTEGRATION.md` pattern) in
  place of a docs-site page. Rejected as the sole answer — that pattern serves engineers building
  the platform; the constitution's item 4 is explicitly under "the docs site" alongside items 1 and
  3, i.e. customer-facing. `EDGE_AGENT_INTEGRATION.md` remains the right place for implementation-
  level depth, but does not itself satisfy item 4. It is, however, worth correcting *in that
  document itself* (a small follow-up, not part of this feature) that its §9.1 MCP tool contract is
  aspirational, not shipped — this review found it being taken at face value once already.

Same `nav.ts` `DocPage['section']` **and** `SECTIONS` array widening as D8's "Docs-site consequence"
note covers this too — `'Architecture'` joins `'Triggering integrations'` as the second new value,
added in the same edit, in both places.

## D10 — RETRACTED: no new tool is needed at all — the live diagnosis agent's existing mechanism is already fully generic

**This decision is wrong and is kept here, struck through in spirit, for the same reason the
research-pass corrections above are kept rather than silently rewritten — so the mistake and its
fix are both on the record.**

The original D10 (below, preserved) proposed building a new `query_signal_source` tool because the
only agent-facing schemas checked at the time were `libs/contracts/src/dto/agent.ts`'s Zod DTOs —
which turned out to be a validation/event-payload layer, not the live agent's actual tool
execution path. Reading the real path — `libs/diagnosis-agent/src/tools.mjs` (`query_metric`'s
actual `{source, operation, resource, params}` signature), `guards.mjs` (`inScope`/`canDiscover`,
driven entirely by `ctx.scope.capabilities` — no hardcoded source list anywhere), and
`apps/core-api/src/diagnosis/live-data.ts`/`opening-context.ts` (`buildLiveScope()` builds
`ctx.scope.capabilities` from `SignalsService.listPlugins(tenantId)` — the *same* per-tenant
listing `TenantCredentialResolver` already serves once a source is registered;
`widenResourcesForConfiguredSources()` gives every *non-canonical* connected source a generic
`${source}/query` scope-resource key with **zero source-specific code**) — shows the entire
mechanism is already exactly what D10 set out to build, and has been since feature 051/079/112.

**What this actually means for GitHub**: the moment a tenant has a `github` connection (T007-T008)
and `TenantCredentialResolver`/`PluginRegistry` know about it (T009-T011 — all already done, before
this correction was even written), `github` is automatically:
- listed in `SignalsService.listPlugins(tenantId)`,
- folded into `ctx.scope.capabilities` by `buildLiveScope()`, carrying its real
  `OperationDescriptor`s (search/read/diff/blame/correlate) verbatim,
- given the scope-resource key `github/query` by `widenResourcesForConfiguredSources()`,
- reachable by the live agent's existing `query_metric` tool (misleadingly named — it is generic:
  `source`/`operation`/`resource`/`params`) the instant the model names `source: 'github'`,
  `resource: 'github/query'`, and whatever `params` the operation needs (`query`, `owner`, `repo`,
  `path`, `ref`, …, per that operation's own `OperationDescriptor.params` hints, taught to the model
  verbatim in the opening prompt's capability list),
- and gated by `offers(source)` in `buildLiveDataPorts` — the source-configured check that is
  already the platform's real "capability gate," not a new `source:read` grant layer.

**No code change is needed anywhere in this path for GitHub specifically.** FR-021 is satisfied by
work this feature's Foundational phase already did (T007-T011), not by anything new. `data-model.md`'s
"Capability model addition" (a proposed new `source:read` capability distinct from `signal:read`) is
retracted for the same reason — there is no such per-capability grant layer in the live path to add
a new value to; the real, already-binding gate is "is this source in `ctx.scope.capabilities` at
all," which is exactly `offers(source)`/`listPlugins()`, unchanged.

**Why the mandatory senior review (constitution v1.3.0) didn't catch this either**: the review
verified the *design's* citations against source and correctly found `get_signal_catalog`/
`query_signals` (the edge-bridge MCP names D3 originally cited) don't exist — but it didn't
independently go looking for what *does* reach the live diagnosis agent, because nothing in the
plan pointed it at `libs/diagnosis-agent/` at all (the plan's own file list never named that
directory). This is a second-order lesson beyond v1.3.0's first one: a review that verifies every
citation in a plan is still bounded by which files the plan thought to cite — it does not by itself
discover a simpler solution the plan never considered. That gap is what caught this correction:
implementing T012 required actually reading the live tool-dispatch code to wire a new tool into it,
and reading it revealed the new tool was unnecessary. Recorded as a possible future refinement to
the v1.3.0 review instructions (not made here, to avoid scope-creeping a constitution amendment onto
a documentation fix): a review pass could be asked to also search for whether an existing mechanism
already solves what a plan proposes to build, not only whether the plan's own citations hold up.

**Original decision, preserved for the record (do not build this):**

> Add one new tool to the diagnosis agent's existing capability-scoped tool set
> (`libs/contracts/src/dto/agent.ts`, alongside `query_metric`/`discover_metrics`/
> `discover_log_groups`): `query_signal_source`, input `{ source: string, operation: string, params:
> Record<string, unknown> }`, routed generically through `SignalsService` to
> `PluginRegistry.invoke(source, operation, params, ctx)`.

**Decision**: Add one new tool to the diagnosis agent's existing capability-scoped tool set
(`libs/contracts/src/dto/agent.ts`, alongside `query_metric`/`discover_metrics`/
`discover_log_groups`): `query_signal_source`, input `{ source: string, operation: string, params:
Record<string, unknown> }`, routed generically through `SignalsService` to
`PluginRegistry.invoke(source, operation, params, ctx)` — so it inherits `SignalsService`'s existing
audit recording (closing the D3 audit gap for this call site specifically) and the registry's
graceful `partial: true` degradation. `query_metric`/`discover_metrics`/`discover_log_groups` are
unchanged; `query_signal_source` is additive and exists specifically because their `resource:
string` shape cannot carry GitHub's (or any future plugin's) multi-field params. The exact
capability/permission check gating this tool (per the constitution's default-deny `source:read`,
distinct from whatever gates `query_metric` today) is confirmed against the diagnosis agent's actual
tool-capability-scoping mechanism at `/speckit.tasks` time rather than asserted here — this document
was itself caught overclaiming a mechanism from a design doc once already (D3), so this decision
deliberately does not repeat that mistake by naming a guard class that hasn't been verified to
exist.

## D11 — NEW: repo-mapping and trigger-rule edits use a merge-preserving partial update, not a whole-config PUT

**Decision**: `IntegrationsService.configure()` (`apps/core-api/src/integrations/
integrations.service.ts`) runs `partitionSecrets` then a whole-entry `store.save()`, and secret
values are never returned to a client by design (see the `healthCheck` comment near line 310-320,
carried over from feature 081, explaining why). A naive "PUT the connection config with an updated
`repoMappings`" would therefore silently drop `installationId` and any other stored field the
client didn't echo back. The fix: `repoMappings` and the incident-trigger rule fields (`data-model.md`
§7) are edited through a merge-preserving endpoint (e.g. `PATCH /o/:slug/integrations/github/
connections/:connectionId/config`) that reads the currently-stored config, applies only the fields
the request actually names, and re-saves the result — never a blind overwrite.

**Rationale**: This is a correctness requirement, not a design choice — the alternative silently
corrupts a working connection the first time an admin edits a service mapping after initial setup,
which would be a bad first impression of a brand-new integration.

## D12 — NEW: GitHub API limits are named risks, not folded silently into "graceful degradation"

**Decision**: Two GitHub-specific constraints are called out explicitly rather than assumed covered
by the platform's generic `partial: true` degradation:

- **Code search cannot return line numbers.** `GET /search/code` returns file-level matches (with
  `text_matches` text fragments when requested), not line numbers. FR-003/US2's "line locations"
  language is corrected — see the matching `spec.md` edit — to describe a two-step flow (search
  locates a file; a follow-up `getFileContents` + local text search locates the line) rather than
  claiming the search operation alone returns a line number.
- **Two independent, tighter rate limits exist**: GitHub App installations get roughly 5,000
  REST requests/hour, but the code-search endpoint carries its own much tighter ~30 requests/minute
  limit, and a 403 from either is not distinguishable from a plain permissions failure by status
  code alone without reading GitHub's rate-limit response headers. The `github` plugin's `invoke()`
  MUST surface `x-ratelimit-remaining`/`x-ratelimit-reset`/`retry-after` (when present) inside the
  `RawResult` envelope's existing `error`/`partial` fields rather than only a generic error string,
  so a caller (agent or generated widget code) can tell "you are rate-limited, wait until X" apart
  from "this operation/repo is not accessible" and avoid retrying straight into the limit.

**Rationale**: FR-013 ("degrade gracefully... rate-limited") is not concretely actionable without
this — `PluginRegistry.invoke()`'s generic catch-into-`partial` behavior is real and sufficient for
*not crashing*, but silently swallowing rate-limit-specific information would make the agent retry
in a loop against a limit it cannot see, which is a worse outcome than the generic case this pattern
handles well for a one-off provider failure.

## D14 — NEW (found live, post-ship, connecting the real `landfall` tenant): the install-callback route was unreachable — `SessionAuthGuard` cannot be satisfied by a browser redirect

**This is the same "keep the mistake visible" norm D10/D13 already established.** T013 shipped
`GET /o/callback/github/install` behind `@UseGuards(SessionAuthGuard)`, on the explicit written
assumption (this controller's own now-corrected header comment) that "this route ... still carries
the Landfall session cookie from step 1 (a same-origin, top-level navigation)". That assumption was
never checked against how this app's session actually works, and it is wrong: Landfall has **no
cookie-based session at all** — `SessionAuthGuard.extractBearerToken()`
(`session-auth.guard.ts:295`) reads only an `Authorization: Bearer` header, and `apps/web/src/api/
client.ts` stores the session token in `localStorage`, attaching it only to `fetch`/`XHR` calls the
app's own JS makes. A browser's plain top-level GET navigation — exactly what GitHub's Setup URL
redirect is — can never carry that header. The guard was therefore unconditionally unsatisfiable on
this route: every real install, for every tenant, forever, would have hit a 401
`{"error":"authentication_failed"}` — discovered live, first time an admin actually tried to connect
GitHub through the shipped UI, after the feature had already merged (PR #1951) and been deployed.

**Why the mandatory senior review (constitution v1.3.0) didn't catch this either**: that review
checked reuse claims against live source for the mechanisms this feature *reused* (D1-D9's
corrections), but this particular sentence was checked as a **plausible-sounding architectural
assumption about session transport**, not verified against the concrete guard implementation it
actually runs behind. The lesson generalizes past this one bug: a claim of the shape "X will carry
credential Y across boundary Z" needs the SAME "read the actual code" bar as a reuse claim, even when
it isn't phrased as one.

**The fix**: the route is now genuinely unguarded — no session check of any kind. This is not a
weakening; it is recognizing that the signed `state` parameter (already present, already verified,
already HMAC'd with `authSessionSecret`) **is** the authorization proof, exactly the way it is on
every other OAuth-style callback in this codebase (`tenant-auth.controller.ts`'s SSO callback is the
same shape and has never carried a session guard). `state` can only have been minted by
`installUrl`, which IS `SessionAuthGuard` + admin-permission-gated — forging a valid `state` requires
`authSessionSecret`, not a browser session. The redundant guard was not an extra layer of real
security; it was a second, independently-wrong check layered on top of the one that actually
mattered.

**Bundled into the same fix, discovered while making the callback usable**: the callback returned
raw JSON (`{status, integrationId, connectionId}`) directly to the browser on every outcome — on a
real GitHub redirect, an admin would see an unstyled JSON blob instead of landing back on the
Integrations page. Fixed to `302` redirect to `${WEB_BASE_URL}/?slug=<slug>&tab=integrations&github=
<connected|pending|error>`, mirroring `tenant-auth.controller.ts`'s own SSO-callback redirect
pattern exactly. `state`'s payload gained a base64url-encoded `slug` field (cosmetic — the redirect
target only, never the authorization decision, which stays on `tenantId` + the HMAC alone) so the
callback knows where to send the browser back to without a second lookup.

**Alternatives considered**: adding a cookie-based session specifically for this one route
(rejected — introduces a second session transport into an app that has deliberately had exactly one,
for one callback); having the WEB APP poll for connection status instead of a redirect (rejected —
more moving parts than the standard OAuth-callback-redirect shape already used elsewhere in this
same codebase, for no benefit).

## D15 — NEW, found live investigating a real incident: `repoMappings` is wired one-way — the diagnosis agent has no way to learn a service's repo, only to guess it

**Found investigating incident `01a0162b-1430-7bf1-9165-c793691bff3e` (a real Datadog log-volume
alert on `core-api`) with an actual joined edge-agent**, after the diagnosis agent's own
`github/listCommits` and `github/listPullRequests` calls both came back `HTTP 404` —
`/repos/landfall/core-api/commits` and `.../repos/landfall/core-api/pulls`. It had guessed
`owner=landfall, repo=core-api` directly from the incident's entity (`{"id":"core-api",
"kind":"service"}`) — treating the service name as if it were the repo name. The real repo is
`landfalls-ai/landfall`, a monorepo, with `core-api` living at the path `apps/core-api`.

**The gap**: `repoMappings` (data-model.md §1, T004/T016/T034) is genuinely wired into the
**trigger** direction — `github-webhook.controller.ts`'s `mappedService()` uses it to resolve
which Landfall *service* a GitHub *repo* alert belongs to, when opening an incident. It was
**never wired into the reverse direction** — telling the diagnosis agent which *repo* a service's
*incident* should be investigated against. Checked directly against source: `ConnectedPlugin`
(`libs/signals/src/registry/registry.ts`) — what `SignalsService.listPlugins()` hands to
`buildLiveScope()` (`apps/core-api/src/diagnosis/live-data.ts`) — carries `source`, `operations`,
`connectionId`, `label`, `accountId`. No `nonSecrets`, no `repoMappings`, nothing config-shaped at
all. `opening-context.ts`'s `entityHintFrom()` only ever produces plain text like `"service
core-api"` from the entity itself — it has no access to `ConfigStore` and, by design (this file's
own security-invariant comment: narrative text only ever shapes the prompt's framing sentence, and
is deliberately kept free of config/DB access to stay provably impervious to prompt injection),
shouldn't reach into it directly either. The UI copy this feature shipped (`GitHubConnection.tsx`:
"Lets Beacon jump straight to the right repository for an alerting service, instead of searching
for it") describes the intended behavior accurately — it just was never actually implemented on
the read side, only the write (trigger) side, and nothing caught that gap until a real
investigation exercised it.

**Why the earlier reviews didn't catch this**: research D4 ("Service → repository mapping: reuse
`ConfigStore`, not a new table") correctly identified WHERE the mapping is stored and confirmed the
webhook controller reads it — it did not separately check whether the LIVE AGENT PATH also reads
it, because at design time there was no live incident to investigate against. This is the same
shape of gap as D14: a claim ("Beacon jumps straight to the right repo") that reads as obviously
true and was never checked against the actual runtime code path it depends on.

**Not fixed in this pass** — deliberately left as a documented follow-up rather than a rushed
change, because the correct fix touches the plugin registry's own generic types
(`ConnectedPlugin`), not just GitHub: `nonSecrets`/config-shaped data would need to become a
generic, source-agnostic field on `ConnectedPlugin` (mirroring how `label`/`accountId` already are)
so this stays "one connector framework, not per-provider special-casing" — the same principle
`SC010-no-bespoke-wiring.spec.ts` already guards elsewhere in this codebase. Doing that properly
needs its own research pass on exactly what's safe to widen (config vs. secrets; every source or
just ones that ship one) rather than a github-only patch bolted on under time pressure.

**Live workaround applied instead**: the `core-api -> landfalls-ai/landfall` mapping was added
through the shipped UI (`Settings -> Integrations -> GitHub -> Service -> repository mapping`) —
this doesn't fix the underlying wiring gap, but it means THIS specific service now resolves
correctly, because... **it still doesn't, until D15 is actually fixed**: the mapping is stored,
but nothing in the live agent path reads it yet. The workaround makes the config *correct and
ready* for when D15 lands, not a functional fix on its own. The actual root cause was diagnosed
and posted to the incident as an `edge.finding` by a real second investigator agent (Claude Sonnet
5, joined via `join_war_room` on the incident's own agent share link — the exact CLI-facing
capability `EDGE_AGENT_INTEGRATION.md` describes) reading the real source directly: the log line
is `apps/core-api/src/slo/slo-evaluator.service.ts:52`,
`this.logger.debug('another instance holds the evaluator tick — skipping')`, inside
`SloEvaluatorService.evaluateAll()`'s cluster-wide single-flight lock — routine, expected output on
every 5-minute tick for every replica that loses the race, proposed to downgrade to `.verbose`.

**Follow-up task**: widen `ConnectedPlugin` with a generic, non-secret config field; have
`buildLiveScope()` or `diagnosis.service.ts`'s opening-context assembly fold a matching
`repoMappings` entry into the narrative/entityHint as a plain-text hint (never into `ctx.scope`
itself, preserving the existing prompt-injection-proof security invariant) when the incident's
entity matches a configured mapping. Tracked in `tasks.md` as T044.
