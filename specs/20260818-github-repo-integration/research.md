# Research: GitHub Source Control Integration

Every open question below was resolved by **reusing an existing Landfall subsystem** rather than
adding a new one — this feature is a new *provider*, not a new *pattern*, which is the load-bearing
finding of this research pass (Constitution Principle I: reuse Landfall's own core before building).

This feature is also the first one built under the constitution's v1.2.0 integration-requirements
amendment (docs-with-screenshots, dynamic agent access, incident-triggering, one shared
architecture page — see the constitution's "Integration requirements" bullet and this feature's
spec FR-016/FR-017–FR-022). D3 below already satisfies the dynamic-agent-access requirement by
construction (it was the original design, now also a binding policy); D8–D9 are the two decisions
added specifically to satisfy the incident-triggering and docs requirements.

## D1 — Connection lifecycle: reuse the `IntegrationAdapter` framework (`libs/integrations`)

**Decision**: GitHub becomes a new `IntegrationAdapter` (`apps/core-api/src/integrations` /
`libs/integrations`), registered in `IntegrationRegistry` next to `AwsIntegrationAdapter`,
`DatadogIntegrationAdapter`, etc. It gets an `id: 'github'`, a `configSchema` (org login/slug +
either a GitHub App installation flow or a PAT-style secret field — see D2), a `docsPath:
'integrations/github'`, and a `verify()` that calls the real GitHub API (`GET /orgs/{org}` /
`GET /installation/repositories`) with the user's config before the connection is persisted.

**Rationale**: This is the exact seam every other provider (AWS, Datadog, Coralogix, Azure, GCP,
PagerDuty, Opsgenie, Slack, Teams, Telegram) already goes through: config schema drives the admin
wizard, `verify()` proves the credential works before it's trusted, non-secret config lives in the
tenant-scoped, RLS-protected `ConfigStore` (feature 041), and secret *values* go through the
`SecretsBackend` port to AWS Secrets Manager — never a DB column, never source. Building a parallel
"connections" concept for GitHub would violate Principle I for no benefit; every property this
feature's spec asks for (FR-001, FR-002, FR-010, FR-011) is what this framework already provides.

**Alternatives considered**:
- A bespoke GitHub-only connection table/flow. Rejected — duplicates `ConfigStore` +
  `SecretsBackend` + the verify-before-save wizard for zero gain, and would need its own audit/RLS
  work that feature 041 already solved once.
- Reusing `SINGLE_CONNECTION_PROVIDERS`-style single-connection-per-tenant constraint (like
  Datadog). Rejected — an organization plausibly has more than one GitHub org (e.g. a product org
  and an infra org), and `libs/integrations` already supports multi-connection providers (AWS does,
  for multiple accounts) via `connectionId`. GitHub is **not** added to that restriction set.

## D2 — Authorization mechanism: GitHub App (org-installed), not a personal OAuth token

**Decision**: The `configSchema` models a **GitHub App installation** (org admin installs
Landfall's GitHub App on their org, selecting which repos it can see at install time — GitHub's own
native repo-scoping UI), with the resulting installation ID + a generated installation-access-token
flow held as the `secret` field. A raw personal-access-token field is *not* offered as the primary
path.

**Rationale**: A GitHub App is org-owned and repo-scoped by GitHub itself (satisfies FR-002's "admin
chooses which repos" without Landfall re-implementing repo-selection UI), is revocable by the org
independent of any one person's GitHub account, and short-lived installation tokens are
least-privilege by construction — directly satisfying Constitution Principle II ("Secrets MUST live
in a dedicated secret store under least privilege") better than a long-lived PAT tied to a human
would. It also cleanly satisfies FR-011 (disconnect = uninstall/revoke, immediate and total).

**Alternatives considered**:
- Personal OAuth token (a human's own GitHub OAuth grant). Rejected as the primary path — ties
  tenant-wide agent access to one person's GitHub identity and permission set, which breaks the
  moment that person leaves or has narrower repo access than the org needs; also harder to reason
  about for FR-010 (per-tenant isolation) since the same human could belong to multiple tenants'
  GitHub orgs. Left as a documented *fallback* only for a solo/personal-org tenant that cannot
  install a GitHub App (e.g. free personal accounts with restricted App installation), recorded as
  a follow-up, not built in this feature.
- Fine-grained PAT per tenant, entered manually. Rejected as primary — same least-privilege
  contract as a GitHub App in theory, but the admin (not GitHub) is trusted to scope it correctly
  and rotate it, and there is no native "select these repos" UI on GitHub's side for a bare PAT the
  way there is for an App installation.

## D3 — Runtime read access: a new `SourcePlugin` in `@landfall/signals`, not new bespoke MCP tools

**Decision**: GitHub's runtime read surface (search code, get file contents, list commits/PRs, diff
a commit/PR, blame a file/line, correlate a deploy SHA to commits) is implemented as a `github`
`SourcePlugin` (`libs/signals/src/plugins/github/github.plugin.ts`), registered in the same
`PluginRegistry` that already serves `cloudwatch`/`datadog`/`coralogix`. It is reached through the
**existing** `get_signal_catalog` / `query_signals` MCP tools (already in the edge-bridge contract,
`EDGE_AGENT_INTEGRATION.md` §9.1) — no new MCP tool names are introduced for reading.

**Rationale**: `SourcePlugin` is already provider-agnostic in its actual interface (`operations()` +
`invoke()`, raw pass-through, no normalization, no write methods, tenant-scoped via `TenantContext`,
graceful degradation on failure baked into `PluginRegistry.invoke()`). It was written for telemetry
providers but nothing about the interface is telemetry-specific, and PRODUCT_PLAN's own "two-way
MCP" architecture already names CI/CD-adjacent systems as tool adapters in the same family as
Datadog/CloudWatch/Grafana. Routing GitHub through it means: the investigator agent discovers
GitHub's operations the same way it discovers any other source (`get_signal_catalog`), dashboard
widgets can resolve GitHub data through the *same* `signals-data-proxy` used for metrics/log widgets
(a "commits since last deploy" table widget is then a normal generated widget, not a special case),
and every existing graceful-degradation / audit / credential-proxy guarantee (FR-013 of this
feature's spec) is inherited rather than re-implemented.

**Alternatives considered**:
- New dedicated MCP tools (`search_code`, `get_file`, `list_commits`, `blame`, …) on the edge
  bridge, parallel to `query_signals`. Rejected — this is exactly the "operations on a source" shape
  `query_signals` + `get_signal_catalog` already generalize; adding parallel tools would duplicate
  discovery, auditing, and the credential-proxy boundary for no capability gain, and would NOT get
  dashboard-widget reuse (`signals-data-proxy`) for free.
- A wholly separate "code intelligence" service. Rejected outright — no product requirement needs
  anything beyond read/search/diff/blame against the GitHub API; this is squarely inside the
  existing read-only, credential-proxied plugin contract.

## D4 — Service → repository mapping: reuse `ConfigStore`, not a new table

**Decision**: FR-005's service-to-repo mapping is additional, tenant-scoped configuration on the
`github` connection's `ConfigStore` entry (a `repoMappings: { service: string; owner: string; repo:
string }[]` field alongside the connection's own config), not a new database table.

**Rationale**: The mapping is small (bounded by the number of services an org names, not by
incident volume), changes rarely, and has no independent lifecycle from the connection it belongs
to — deleting the connection should delete the mapping, which falls out for free if it lives inside
the same config row. `ConfigStore` (feature 041) is already the tenant-scoped, RLS-protected,
non-secret-config home for exactly this shape of data.

**Alternatives considered**:
- A dedicated `service_repo_mappings` table. Rejected for v1 — no requirement needs independent
  querying, pagination, or a lifecycle separate from the connection; revisit only if mapping volume
  or query patterns outgrow a config blob (an explicit non-goal check, not a current need).
- Automatic mapping inference (from deploy tooling, CODEOWNERS, or repo topics). Out of scope per
  the spec's own Assumptions — admin-curated mapping is the v1 default; inference is a named future
  enhancement.

## D5 — Code-location provenance on findings: an additive payload field, not a schema rewrite

**Decision**: A source-control finding is an ordinary `finding.published` timeline event (feature
029's vetting/confidence model already treats `finding` as a first-class `ContextItemKind`) whose
payload gains one additive, optional field: a `codeRef` object — `{ provider: 'github', owner,
repo, ref (commit SHA), path?, lineStart?, lineEnd?, permalink }`. Nothing about the existing
`finding.published` shape, the vetting projection, or `ProvenanceRef` changes; `codeRef` is simply
present when the finding is code-related and absent otherwise.

**Rationale**: Every existing consumer of a finding (the vetting quorum/tally system, the shared
timeline, the manager brief) reads findings generically today — none of them assume a fixed payload
shape beyond what they specifically project. `EDGE_AGENT_INTEGRATION.md` §10.4 already lists "Code
locations when intentionally shared" as an anticipated field of the finding schema, so this is
completing a documented gap, not inventing new surface. This is the same "additive event
type/field, zero migration" discipline the platform has used repeatedly (e.g. feature 051's
`voice.recording_expired`, this repo's own 20260817 war-room fixes' three additive event types).

**Alternatives considered**:
- A new, separate `source-control-finding.published` event type. Rejected — a source-control
  finding is still a finding (it has a claim, confidence, evidence); splitting the event type would
  fork every downstream consumer (vetting, timeline rendering, the brief) for a distinction that is
  really just "this finding happens to carry a code reference," which a payload field expresses
  without forking anything.

## D6 — Read-only enforcement: at the credential layer, not by agent convention

**Decision**: The GitHub App installation itself is granted only read permissions (`contents:read`,
`metadata:read`, `pull_requests:read`) at install time — there is no write scope for the installed
app to exercise even if a call attempted one. `SourcePlugin.invoke()` additionally only ever calls
read-shaped GitHub REST/GraphQL endpoints; there is no code path capable of issuing a write call.

**Rationale**: Constitution Principle V ("Automation MUST NOT write to production or mutate tenant
state unattended") and this feature's own FR-004 require this to be true even under a compromised
prompt or a buggy plugin — "the agent is told not to write" is not an acceptable control on its own
anywhere else in this codebase (see `libs/mcp-gateway`'s `isReadOnlyTool` write-gate, or `libs/
signals`' own "deliberately no write/mutation methods" comment), and this feature follows the same
bar: the credential itself cannot write, so there is no reliance on application-layer discipline
alone.

**Alternatives considered**:
- A full-scope GitHub App (or PAT) with write access, relying on the plugin/tool layer to only ever
  call read operations. Rejected — a defense-in-depth failure (a bug, a future careless addition to
  the plugin, or a compromised dependency) would then be able to write to a customer's repository,
  which is exactly the failure mode Principle V exists to prevent.

## D7 — Docs: the existing per-provider docs page, not a new doc pattern

**Decision**: `docsPath: 'integrations/github'` resolves to a new `apps/docs/src/pages/integrations/
Github.tsx`, registered in `apps/docs/src/nav.ts` and the docs index card — the same shape as
`Aws.tsx` / `Coralogix.tsx`, per the constitution's binding "Integration requirements" policy
(v1.2.0, item 1) and this feature's FR-016. The page includes an annotated screenshot walkthrough
of the App-install flow (GitHub's own install/repo-selection screens, then Landfall's connection
confirmation) — screenshots are now a required part of every integration's setup guide, not this
feature's own embellishment.

**Rationale**: No reason to deviate from the established pattern; it is a direct requirement, not a
design choice.

## D8 — Incident triggering: a new `github` source in the existing multi-source trigger pipeline

**Decision**: A curated set of GitHub webhook event types (`code_scanning_alert`,
`secret_scanning_alert`, `dependabot_alert`, and `workflow_run` with a failing `conclusion` on a
tenant-designated "deploy-critical" workflow) can open an incident, via a new
`apps/core-api/src/triggers/github-webhook.controller.ts` alongside the existing
`pagerduty.controller.ts` / `opsgenie-webhook.controller.ts`, guarded by a new
`github-webhook-signature.guard.ts` that verifies GitHub's `X-Hub-Signature-256` HMAC against a
per-tenant webhook secret (`SecretsBackend`-held, mirroring `pagerduty-secrets.ts`). A verified,
qualifying delivery is normalized into the existing `CanonicalTrigger` shape and handed to the
same entity-resolution/severity/similarity/incident-creation pipeline every other trigger source
already goes through (`libs/triggers`) — `TriggerSource` widens additively to include `'github'`
(the same kind of additive union-widening D5 uses for `codeRef`, and the same shape of change the
codebase already made once to add `pagerduty` to that union).

**Rationale**: Satisfies FR-017–FR-019 and the constitution's incident-triggering requirement
(v1.2.0, item 3) by adding a new *source*, not a new *pipeline* — dedup/similarity, severity
resolution, and audit are inherited rather than re-implemented, exactly the same reuse discipline
as every other decision in this document. Signature verification before any incident-creation
logic runs mirrors the existing PagerDuty guard precisely (FR-018), and reuses the existing
`webhook-rejection-audit.ts` so a rejected delivery is itself auditable (satisfies SC-008).

**Alternatives considered**:
- Deriving incident-triggering from the read-only `SourcePlugin` (D3) by having the agent poll for
  new alerts. Rejected — polling is slower, less reliable (an agent has to be actively
  investigating something to notice), and duplicates work the existing *push*-based webhook
  pipeline already does well; alerts should reach Landfall the moment GitHub reports them, not
  when an agent happens to look.
- A bespoke GitHub-only incident-creation path parallel to `libs/triggers`. Rejected for the same
  reason as D1 rejected a bespoke connection framework — it would fork severity resolution and
  deduplication logic that already exists and is already tested.
- Treating every GitHub event type as trigger-eligible. Rejected — FR-017 curates to security
  alerts and deploy-critical workflow failures specifically; a routine `push` or `pull_request`
  event is not itself incident-worthy, and a tenant configures which workflows count as
  "deploy-critical" rather than the platform guessing from workflow names.

**Known gap** (explicit, not silently deferred — recorded in the constitution amendment and
`spec.md`'s Assumptions): this decision makes GitHub itself fully compliant with the
incident-triggering requirement, but does not retroactively add triggering to AWS, Azure, GCP,
Slack, Teams, or Telegram — those remain a separate backlog item.

**Docs-site consequence**: today's docs site has no dedicated "Triggering Integrations" section —
`apps/docs/src/nav.ts`'s `DocPage['section']` union is currently `'Get started' | 'Integrations' |
'Reference' | 'Legal'`, and the three providers that already trigger incidents (Datadog, PagerDuty,
CloudWatch/AWS) each just mention it inline on their single `Integrations` page. FR-020 requires
GitHub's triggering documentation to live in its *own* dedicated section, which means widening that
union (additively — `'Triggering integrations'` joins the existing four, nothing is removed or
renamed) rather than reusing the existing inline-mention pattern. This feature does not retrofit
Datadog/PagerDuty/AWS's existing pages into the new section — only GitHub gets the dedicated
section as the first mover; folding the other three in afterward is reasonable low-risk follow-up
work, not blocking this feature, and is noted alongside the other "known gap" backlog item above.

## D9 — One shared "Integrations Architecture" docs page, not a per-integration architecture doc

**Decision**: The constitution's item 4 (v1.2.0) — "one current Integrations Architecture page" —
is satisfied by a single page, `apps/docs/src/pages/architecture/Integrations.tsx`, covering the
connector framework (`IntegrationAdapter`/`ConfigStore`/`SecretsBackend`), the dynamic agent-access
model (`SourcePlugin`/`PluginRegistry`/`get_signal_catalog`/`query_signals`), and the
incident-triggering model (`libs/triggers`, webhook signature verification, dedup) at a
level appropriate for a technical customer/security-reviewer audience — not per-provider internals.
This feature is the first to create the page (no prior integration feature was required to); it
updates the page to include GitHub as a worked example (FR-022) rather than writing a GitHub-only
architecture doc.

**Rationale**: The constitution phrases this as ONE maintained page, not one page per integration —
otherwise it duplicates the same architecture description N times and drifts. A single shared page
is also what a customer/security-reviewer actually wants: how the platform's integration model
works as a whole, with each provider's setup guide (D7) linking to it for the shared parts rather
than re-explaining them.

**Alternatives considered**:
- An internal, repository-root architecture document (the `EDGE_AGENT_INTEGRATION.md` pattern) in
  place of a docs-site page. Rejected as the sole answer — that pattern serves engineers building
  the platform; the constitution's item 4 is explicitly under "the docs site" alongside items 1 and
  3, i.e. customer-facing. `EDGE_AGENT_INTEGRATION.md` remains the right place for implementation-
  level depth (referenced from the new page for anyone who wants it), but does not itself satisfy
  item 4.

Same `nav.ts` `DocPage['section']` union widening as D8's "Docs-site consequence" note covers this
too — `'Architecture'` joins `'Triggering integrations'` as the second new section value, added in
the same edit.
