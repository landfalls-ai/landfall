# Research: Palo Alto Cortex XDR integration

## Decision 1 — Real auth model (corrects the epic's "OAuth2" framing)

**Decision**: Cortex XDR authenticates every public API call with a static **API Key + API
Key ID pair**, sent as two headers — `Authorization: <api_key>` and `x-xdr-auth-id: <key_id>`
— against a tenant-specific FQDN base URL (`https://api-<fqdn>/public_api/v1/...`). This
feature supports the **Standard** key type only (the raw key is sent as-is). The **Advanced**
key type (a nonce+timestamp HMAC-style hash computed before every request) is real and
documented but deliberately deferred.

**Rationale**: Confirmed against Palo Alto's own current documentation:
- "Manage API keys" (cortex-docs.paloaltonetworks.com/r/Cortex-XDR/Cortex-XDR-5.x-Documentation/Manage-API-keys):
  "The API Key ID is your unique token used to authenticate the API Key... the header used
  when running an API call is `x-xdr-auth-id:{key_id}`." Two key types exist, Advanced and
  Standard; cURL does not support Advanced (it requires client-side hashing), Standard does.
- "Get started with Cortex XDR 5.x APIs" (cortex-docs.paloaltonetworks.com/xdr-5-api): states
  the base URL shape `https://api-{fqdn}/...` and the two required headers
  (`Authorization:{key}`, `x-xdr-auth-id:{key_id}`).
- There is no token endpoint, no client-credentials grant, no bearer-token refresh cycle
  anywhere in Cortex XDR's real API. OAuth2 does not describe this system.

**Alternatives considered**:
- Force-fit an OAuth2 client-credentials adapter shape (rejected — there is no grant to
  exchange; it would be fictional plumbing around two static headers).
- Support Advanced keys in this pass too (deferred — Advanced requires computing a nonce +
  SHA-256(api_key + nonce + timestamp) hash client-side per request; Standard is what every
  comparable single-secret/two-secret adapter in this repo already models, and the epic's own
  stories don't call out Advanced specifically). Recorded as an owed follow-up in plan.md.

## Decision 2 — Adapter shape: closest to Datadog's two-secret pair, not Sentry's single token; `apiBase` stores the FULL origin (M3 correction)

**Decision**: `CortexXdrIntegrationAdapter` (`libs/integrations/src/cortex-xdr-adapter.ts`)
implements `IntegrationAdapter` (`libs/integrations/src/types.ts`) with four config fields:
`apiKey` (`type: 'secret'`), `apiKeyId` (`type: 'secret'` — it authenticates a specific key,
treated as sensitive the same way Datadog's `appKey` is, even though Palo Alto's own docs call
it an "id" rather than a "secret"), `apiBase` (`type: 'url'`, required — see the correction
below), and `keyType` (`type: 'select'`, `'standard' | 'advanced'`, default `'standard'` — see
Decision 11).

**Correction (senior review M3, binding)**: the original design named this field `fqdn` and
documented it as stored with "no scheme, no path" (a bare hostname like
`api-example.xdr.us.paloaltonetworks.com`). That is wrong and breaks the very SSRF reuse this
plan is built on: `findUrlFields` picks up every `type: 'url'` field, and
`checkUrlFields`/`resolveAndValidate` runs `new URL(rawUrl)` on the RAW stored value —
`new URL('api-example.xdr.us.paloaltonetworks.com')` throws (`invalid_url`), so every
`configure()`/`patchConfig()` call would throw `BadRequestException('url_refused')` before the
connection could ever be saved. The field is renamed `apiBase` and now stores the FULL origin
(scheme + host, no path — e.g. `https://api-example.xdr.us.paloaltonetworks.com`), exactly
Sentry's `apiBase` field shape (`sentry-adapter.ts`), which is the actual precedent this repo's
`type: 'url'` mechanism is built around. The adapter no longer prepends `https://` itself (that
was the bug's other half); it uses the stored origin as-is, matching `sentry-adapter.ts`'s own
`apiBase` handling exactly.

**Rationale**: `datadog-adapter.ts` is structurally the nearer template for the credential pair
— two credential fields (`apiKey`/`appKey`) plus a host-selection field (`site`) plus an
optional `apiBase` override — versus `sentry-adapter.ts`'s single `Authorization: Bearer`
token. Cortex XDR's `apiKey`+`apiKeyId` pair is exactly Datadog's `apiKey`+`appKey` shape, but
for the *host field itself* Sentry's `apiBase` (a full-origin URL field, not a bare host) is the
correct template, since there is no "Cortex XDR Cloud" default the way Datadog has
`datadoghq.com` — every tenant's `apiBase` is mandatory, not optional-with-a-default.

**Alternatives considered**: keeping a bare-hostname `fqdn` field and writing a Cortex-XDR-
specific pre-validation step that tolerates a schemeless value (rejected — would duplicate/
special-case the existing generic `findUrlFields`/`checkUrlFields` mechanism for no benefit,
and every other URL-typed field in this codebase already stores a full origin); modeling
`apiBase` as optional like Sentry's self-hosted override (rejected — Sentry's field is optional
with a real SaaS default; Cortex XDR has no default host, so making it "optional" would be
misleading).

## Decision 3 — `verify()`'s real low-privilege call

**Decision**: `verify()` calls `POST {apiBase}/public_api/v1/incidents/get_incidents/` with a
minimal `request_data` envelope — **`{"request_data": {"filters": [], "search_from": 0,
"search_to": 1}}`** (S6 correction: `filters: []` is REQUIRED in the body, not optional —
the contract previously omitted it, drifting from this file; both now agree on this exact
shape) and treats `2xx` as connected, `401` as "credentials rejected," `403` as "credentials
valid but under-scoped for this call" (a distinct message — S6: a real under-scoped-but-valid
key returns 403 from the live API, and folding that into a generic "host unreachable" message
would misinform an admin whose key is fine but too narrowly scoped), any network/DNS failure or
other non-2xx as "host unreachable / Cortex XDR error," mirroring Sentry/Datadog's verify()
branching (`sentry-adapter.ts` lines 44-51, `datadog-adapter.ts` lines 35-38) with one added
branch for the 403 case.

**Rationale**: `incidents/get_incidents` is documented (community-corroborated, see Decision 4)
as a `POST` with a `request_data` envelope wrapping `filters`/`sort`/pagination — the cheapest
real read available (no resource is created or mutated), and it is the same operation the read
plugin's `listIncidents` will call, so `verify()` exercises the exact code path the read plugin
depends on rather than a separate, potentially-drifting probe endpoint.

**Alternatives considered**: a dedicated "whoami"/health endpoint (Palo Alto's public API does
not document one distinct from the resource endpoints themselves, unlike Sentry's
`/organizations/{slug}/` or Datadog's `/v1/validate` — there is no equivalent lightweight probe,
so reusing `get_incidents` with a 1-row bound is the closest available analogue); folding 403
into the same "credentials rejected" bucket as 401 (rejected per S6 — a 403 on a syntactically
valid key is an actionable, distinct signal: "add API read scope to this key," not "regenerate
the key").

## Decision 4 — Webhook payload shape (owed live-verification item)

**Decision**: The `TriggerProvider`'s discriminator and normalizer target the following field
set for a Cortex XDR incident-notification webhook: `incident_id` (required marker),
`severity`, `status`, `creation_time`/`modification_time` (epoch-ms), `alert_count`,
`description`, `assigned_user_mail`, `alert_sources` (string array), `xdr_url` (S4 — mapped to
`ExternalTriggerRef.url`, matching `datadog.provider.ts`'s own `link` → `externalRef.url`
mapping, for a one-line click-through back into Cortex XDR from the war room), and optionally
`network_artifacts`/`file_artifacts` (arrays of enrichment objects). All fields besides
`incident_id` are treated as optional in the mapping.

**Rationale**: Palo Alto's own webhook-forwarding doc ("Forward notifications to webhook",
cortex-docs.paloaltonetworks.com) confirms the mechanism (Settings → Configurations →
Integrations → External Applications → Webhook, HTTPS only, JSON body, "Cortex sends webhook
notifications using its own predefined payload format") but does **not** publish a versioned
formal schema the way Sentry's Integration Platform payload is documented. The field set above
is corroborated by (a) a community-published incident JSON-schema description matching Cortex
XDR's own incident object shape (`incident_id`, `creation_time`, `modification_time`, `status`,
`severity`, `alert_count`, `low/med/high_severity_alert_count`, `description`,
`assigned_user_mail`, `alert_sources`, `network_artifacts`, `file_artifacts`, `xdr_url`), and
(b) is structurally identical to the real `incidents/get_incidents`/`get_incident_extra_data`
API response fields this feature's read plugin also targets (Decision 5) — the webhook payload
and the read API describe the same underlying incident object, so their field sets should
agree.

**This is explicitly NOT closed**: capturing one real webhook delivery from the operator's own
Cortex XDR tenant during implementation is an owed item (see plan.md Deferred Work), the same
class of debt this repo already tracks for Buzz's real-relay-event capture (T071/T072). Every
field mapped from this shape is optional in `normalize()`, so a wrong presence assumption
degrades gracefully (a hint not derived) rather than corrupting or rejecting a real delivery.

**Alternatives considered**: blocking the whole feature on a captured payload before writing
any code (rejected — no other trigger provider in this repo was built this way; CloudWatch/
Datadog/Sentry were all implemented from documented/community-corroborated shapes first and
hardened against real traffic after, per this repo's own established practice).

## Decision 5 — Read plugin scope: three operation families, matching GuardDuty's shape; `kind: 'changes'` (S2)

**Decision**: `CortexXdrPlugin` (`libs/signals/src/plugins/cortex-xdr/cortex-xdr.plugin.ts`)
exposes three operations: `listAlerts` (`POST /public_api/v1/alerts/get_alerts/`),
`listIncidents` (`POST /public_api/v1/incidents/get_incidents/`), and `getIncidentExtraData`
(`POST /public_api/v1/incidents/get_incident_extra_data/`) — each filterable by at least
severity, status, and a time window (`creation_time`/`modification_time` range filters in the
`request_data.filters` array), and each returning Cortex XDR's raw JSON response verbatim
inside the existing `rawResult()` envelope (`libs/signals/src/plugins/plugin.ts`). All three
operations declare `kind: 'changes'`, not `'logs'` (S2 correction).

**S2 rationale for `'changes'` over `'logs'`**: Cortex XDR alerts/incidents are discrete,
addressable records with identity and mutable status (open → in-progress → resolved) — the
same shape GuardDuty/Security Hub/WAFv2 findings have, and those three plugins document exactly
this reasoning for choosing `'changes'`: a finding/incident list is not a continuous log stream,
it is a bounded set of records you re-fetch and diff. Sentry's own plugin uses `'logs'` for its
issue-event stream, so `'logs'` is not unprecedented for a security-adjacent source either — but
Cortex XDR's `get_incidents`/`get_alerts` shape (paginated record lists with a stable id and a
status field, not an append-only event stream) matches the GuardDuty precedent more closely than
Sentry's. This choice cascades into `kinds.spec.ts`'s `EXPECTED_KINDS` map, the marketplace
kinds column, and `window.spec.ts`'s `WINDOWED` map (this plugin declares static `WINDOWS` since
`listAlerts`/`listIncidents` take `from`/`to`) — all updated together (see plan.md's M1
registration list). Because the kind is `'changes'`, not a normalized-timeseries kind,
`shape-registry.ts` needs no new entry, matching the GuardDuty/Security Hub/WAFv2 precedent
exactly.

**Rationale**: `guardduty.plugin.ts`'s own three-operation shape (`listDetectors` → discover,
`listFindings` → discover ids, `getFindings` → full detail) is the direct template for a
security-findings source with a "list ids, then get full detail" split. Cortex XDR's real API
splits the same way: `get_incidents`/`get_alerts` return summary rows;
`get_incident_extra_data` is the analogous full-detail call (hosts, users, network/file
artifacts) — the direct counterpart of GuardDuty's `getFindings`. Without it, US3's "full
detection context" acceptance scenario would fail (an incident read would be title/counts
only). Unlike GuardDuty, Cortex XDR needs no `ListDetectors`-style discovery step first — there
is no per-region detector id to discover; every call goes straight to the tenant's one FQDN.

**Alternatives considered**: exposing only `get_incidents` (rejected — fails the "full
detection context" acceptance scenario in spec.md US3); exposing Cortex XDR's much larger
surface (endpoints, scripts, response actions) (rejected — spec.md and issue #648 both scope
this to alerts/incidents only; this repo is suggest-only/read-first for every integration, and
response actions are explicitly out of scope).

## Decision 6 — SSRF guard treatment of the admin-supplied API base (field renamed `fqdn` → `apiBase`, M3)

**Decision**: The `apiBase` config field (renamed from `fqdn`, storing the full origin per
Decision 2's M3 correction) is declared `type: 'url'` (not merely `urlPolicy: true`, since it IS
the field rendered as a URL input) so `libs/integrations/src/validate.ts`'s `findUrlFields()`
picks it up automatically. No new adapter-specific SSRF code is written:
`IntegrationsService.checkUrlFields()` (`apps/core-api/src/integrations/integrations.service.ts`)
already runs on every `configure`/`patchConfig`/`healthCheck` call for every adapter, generically,
by iterating `findUrlFields(adapter.configSchema)`. `addressPolicyForProvider()`
(`integrations.service.ts` line ~170) defaults an unlisted provider id to the strict
`'public-only'` tier — Cortex XDR is **not** added to `ALLOW_PRIVATE_ADDRESS_PROVIDERS`
(that set is reserved for self-hosted-infrastructure providers like Prometheus/Loki/Grafana/
remote-source; Cortex XDR is always Palo Alto's own hosted SaaS tenant, structurally identical
to "Datadog/Sentry's self-hosted-override `apiBase`" in that function's own header comment,
which explicitly keeps the strict tier).

For the READ path (the signals plugin's actual HTTP calls, not just config-time validation),
`cortex-xdr` is added to `TenantCredentialResolver.GUARDED_FETCH_SOURCES`
(`apps/core-api/src/signals/tenant-credential-resolver.ts` line ~378) — the set of sources
whose `deps.fetchImpl` is wrapped in `guardedFetch()` (re-validating the address at read time,
per specs/107-url-read-time-revalidation) — alongside `datadog`/`sentry`/`coralogix`. It is
**not** added to `LAX_ADDRESS_SOURCES` (same file, line ~349), for the identical
"hosted-SaaS-tenant, not self-hosted-infra" reasoning as above, so it inherits the strict
`'public-only'` policy at read time too.

**Rationale**: This is exactly the existing, generic SSRF-boundary mechanism (specs/106,
specs/107) that Sentry/Datadog/Coralogix already use for their own admin-supplied
host/override fields — Cortex XDR's `apiBase` is the same class of field (an admin-typed network
destination Landfall's server then calls), so it is covered by declaring the field type
correctly and adding the source id to two existing sets, not by writing new guard logic. AWS's
`awsEndpointGuard`/`@landfall/net-policy`'s AWS-SDK request-handler path (used by
`guardduty.plugin.ts`) does **not** apply here — that guard is AWS-SDK-specific (spec 334); a
plain-HTTP plugin like this one is the `guardedFetch`/`safeFetch` family's case, matching
Sentry/Datadog/Coralogix exactly, not GuardDuty.

**Alternatives considered**: writing a Cortex-XDR-specific SSRF check (rejected — would
duplicate an existing, tested, generic mechanism for no benefit); adding `cortex-xdr` to the
lax/allow-private sets (rejected — it is never a self-hosted address the org controls; it is
always Palo Alto's own SaaS tenant host, so the strict default is correct and safer).

## Decision 7 — Trigger auth mode: `hmac-sha256`, not the shared ingest-token surface (M4+M5 correction, supersedes the original ordering-position decision)

**Decision**: `cortexXdrProvider`'s `auth` block is `{ mode: 'hmac-sha256', header:
'X-XDR-HMAC-SHA256', secretRef: 'integration:cortex-xdr.webhookSecret' }` — the same dedicated
HMAC verification mode PagerDuty/GitHub already use — NOT `{ mode: 'ingest-token' }` on the
shared bearer-token surface the original design proposed. `cortexXdrProvider` is still appended
to `TRIGGER_PROVIDER_IDS` (`libs/contracts/src/trigger-sources.ts`) and `TRIGGER_PROVIDERS`
(`apps/core-api/src/triggers/registry.ts`) at the end of both ordered lists (unchanged position,
now for simple "new entry" reasons rather than "narrowest discriminator last" reasons), but its
relative position no longer matters for correctness the way it did in the original design,
because `TriggerProviderRegistry` dispatches by `auth.mode` before ever calling `detects()` —
an `hmac-sha256`-mode provider is only ever checked against a request whose signature already
verified against that provider's own secret, never field-sniffed against the `ingest-token`-mode
providers' `detects()` at all.

**Why this replaces the original design (M4 — real collision found, M5 — real vendor
capability missed)**: the original design planned `{ mode: 'ingest-token' }` and relied on
placing `cortex-xdr` last in the ordered list to avoid swallowing an earlier provider's payload.
The senior design review's mandatory collision audit (deferred in the original research.md,
now done) found a REAL collision: Datadog's own webhook detector (`isDatadogWebhook`) matches
on `typeof body['alert_type']==='string' || Array.isArray(body['tags'])`, and Cortex XDR
incident objects carry `tags`/`original_tags` arrays — so a Cortex XDR delivery's `tags` field
would satisfy Datadog's `Array.isArray(body['tags'])` branch and, since Datadog is checked
*before* Cortex XDR in registration order, be misdetected as a Datadog delivery (wrong source,
wrong category) regardless of where in the list Cortex XDR itself sits — appending it "after
remote" never prevented this, because the collision is with an *earlier* provider, not a later
one. (Audited and confirmed clean: CloudWatch/Coralogix/Sentry/Grafana/Remote detectors do not
collide with Cortex XDR's field set.)

Separately, Cortex XDR actually documents a first-class signed-webhook capability the original
design missed: it signs every webhook delivery with `X-XDR-HMAC-SHA256`, computed from a secret
configured in Cortex XDR's own notification settings (Palo Alto's webhook-forwarding docs).
This repo already has a dedicated `hmac-sha256` `TriggerAuthMode` for exactly this class of
provider (PagerDuty, GitHub) — using it here resolves the Datadog collision *structurally*: an
HMAC-authenticated provider's payload is never run through `detects(body, { mode:
'ingest-token' })` at all, so there is no field-sniffing collision to avoid by list position in
the first place. This is strictly better than a manual field-disambiguation fix to
`isDatadogWebhook` (which would still leave the shared surface's collision risk latent for the
*next* new ingest-token provider).

**Rationale**: matches this repo's own established pattern — PagerDuty and GitHub are already
proof that a provider needing stronger delivery authenticity than a shared bearer token uses its
own dedicated `hmac-sha256` mode and its own secret, rather than being shoehorned onto the
ingest-token surface. Cortex XDR is the same class of provider (a vendor that signs its
deliveries), so it gets the same treatment.

**Consequence for `detects()`**: `isCortexXdrWebhook` is simplified to a single required-field
check (`incident_id` present, string or number) — it no longer needs a second co-occurring
marker (`creation_time`) to disambiguate against other *ingest-token* providers, because it is
never evaluated against their payloads. It is still reasonable defense-in-depth to keep the
`creation_time` check (guards against a malformed/wrong body that happens to have an
`incident_id`-named field but isn't actually a Cortex XDR delivery, even post-HMAC-verification)
— kept for that reason, not for collision-avoidance.

**Consequence for the connection surface**: Cortex XDR's webhook secret (`webhookSecret`) is one
more `type: 'secret'` field on `CortexXdrIntegrationAdapter.configSchema` — a per-CONNECTION
value stored via the exact same `ConfigStore`/secrets mechanism `apiKey`/`apiKeyId` already use,
resolved per-tenant through a new `CortexXdrWebhookSecrets` collaborator that mirrors
`PagerDutyWebhookSecrets` verbatim (60s cache, fails closed per-connection, not per-tenant).
This is deliberately PagerDuty's shape, not Opsgenie/Alertmanager/Buzz's (an `organization`-level
hashed-secret column) — those three use a direct string-compare (store a hash, compare hashes),
which cannot work for HMAC (the verifier needs the actual secret bytes to compute a signature,
not just its hash). Unlike GitHub's platform-wide App secret, and unlike PagerDuty's own flow
(PagerDuty generates the secret when the subscription is created), Cortex XDR's webhook settings
do not generate a secret for the admin — so the admin picks any value and enters it in both
places: Landfall's connection panel and Cortex XDR's own signing-secret field.

**Alternatives considered**: keeping `ingest-token` mode and hand-fixing `isDatadogWebhook` to
exclude Cortex XDR's shape (rejected — resolves this one collision but leaves the systemic risk
that the *next* ingest-token provider collides with Cortex XDR or Datadog again; the review
explicitly preferred the structural fix); inserting cortex-xdr before `pagerduty`/`opsgenie` in
the ingest-token list (N/A — moot once cortex-xdr is not on that surface at all).

**S3 drive-by fixes**: two factual errors found in the original ordering-position writeup
(now superseded above, but recorded so they aren't silently reintroduced): (a) the original
"providers whose relative order matters" list wrongly included `grafana` — Grafana is actually
`mode: 'shared-header'`, not part of the `ingest-token` relative-order set at all, so it was
never actually in scope for a collision check; (b) `sentry.provider.ts`'s own comment claims to
be checked "LAST of the shared-surface providers" — already stale since `remote` was added, and
staler still now. Both are fixed as part of this feature's diff even though cortex-xdr's own
move to `hmac-sha256` makes the ordering claim moot for cortex-xdr specifically.

## Decision 8 — Category mapping

**Decision**: One new line in `TRIGGER_SOURCE_CATEGORY_MAP`
(`libs/contracts/src/incident-category.ts`): `'cortex-xdr': 'security'`. No other line in that
file changes.

**Rationale**: Confirmed directly from the live source (already read this session) — the map
is `Partial<Record<TriggerSource, IncidentCategory>>`, and the file's own header comment
states a newly-registered `TriggerSource`'s classification "requires exactly one new line
here... no other file changes." `IncidentCategory`'s vocabulary already contains `'security'`
(epic #639). The comment at line 47 of that file already names `cortex-xdr` as one of the
epics expected to add this line.

## Decision 9 — Severity mapping

**Decision**: `libs/triggers/src/cortex-xdr.ts` exports `cortexXdrSeverity(nativeSeverity:
string | undefined)`, mapping Cortex XDR's documented severity enum
(`informational`/`low`/`medium`/`high`/`critical`) onto the shared `SEV-1`..`SEV-4` vocabulary:
`critical → SEV-1`, `high → SEV-2`, `medium → SEV-3`, `low`/`informational`/unrecognized/absent
→ `SEV-4`.

**Rationale**: Matches the established one-function-per-source-file pattern
(`libs/triggers/src/sentry.ts`'s `sentrySeverity`, `alertmanager.ts`'s `alertmanagerSeverity`,
`github.ts`'s `githubSeverity`) — living beside the provider file specifically so a second
inline copy in `resolve.ts` cannot silently drift, per those files' own stated reasoning.
Cortex XDR's severity enum (`informational, low, medium, high, critical`) is documented across
multiple Palo Alto Cortex XDR API references (the `severity` field on both alerts and
incidents) and is a five-value enum, one more granular than Sentry's four-value
`fatal/error/warning/info+absent`, mapped onto the same four-bucket `SEV-1..4` scale used
throughout this codebase.

## Decision 10 — Dedup / attach-by-identity

**Decision**: `normalizeCortexXdr` sets `externalRef: { system: 'cortex-xdr', id:
"cortex-xdr:incident:${incident_id}", deliveryId: contentHash([status, severity,
modification_time, alert_count]) }` and `deliveryIdSource: 'derived'` (Cortex XDR's webhook
payload does not document a distinct per-delivery event id the way Datadog's `event_id`/
PagerDuty's do), with `kind: 'trigger'` unless `status` indicates the incident was resolved/
closed, in which case `kind: 'recovery'`.

**S5 — this is a deliberate choice, not an incidental one**: including `modification_time` in
the hash input makes `deliveryId` unique per-delivery (a per-delivery nonce that changes on
every redelivery, even a no-op resend) rather than a stable key that would be identical across
redeliveries of the same status. That is intentional: `deliveryIdSource: 'derived'` exists
precisely to flag this — the attach-by-identity guarantee (FR-010) is carried entirely by
`externalRef.id` (`cortex-xdr:incident:${incident_id}`, stable across every delivery for the
same incident), while `deliveryId` only needs to be locally unique enough to log/dedupe a
single delivery event, not to be a stable replay key. This mirrors `datadog.provider.ts`'s own
honest comment about the identical pattern on its title+tags fallback branch — recorded here
explicitly so it doesn't read as an oversight.

**Rationale**: Matches `datadog.provider.ts`'s exact identity/delivery/kind pattern (the
provider whose `TriggerNormalizeContext`-free identity derivation is closest to what Cortex
XDR's webhook offers): a stable `id` derived from the provider's own resource id
(`incident_id`, i.e. exactly the CASE `datadog:alert:${alertId}` models) attaches repeat
deliveries to the same incident (FR-010), while `deliveryId` being a derived hash (not a
`provider`-sourced one) is honestly reported via `deliveryIdSource: 'derived'`, following
`datadog.provider.ts`'s own comment on the same distinction for its title+tags fallback branch.

**Alternatives considered**: treating every delivery as a new incident (rejected — directly
violates FR-010 and the epic's explicit "attach a real Cortex XDR alert to a Landfall
incident" framing, which implies repeat status-change notifications on the same incident must
not fork).

## Decision 11 — `keyType` selector and fail-fast Advanced-key handling (S1)

**Decision**: The connection form (and `configSchema`) adds a fourth field, `keyType: { type:
'select', options: ['standard', 'advanced'], default: 'standard', required: true }`. `verify()`
checks `keyType` FIRST, before making any network call: if `keyType === 'advanced'`, it returns
`{ ok: false, status: 'failed', detail: "Advanced API keys are not yet supported — generate a
Standard key instead" }` immediately.

**Rationale**: FR-005 originally promised that presenting an Advanced-type key would "surface as
a clear, distinguishable message" from `verify()`'s own response-handling logic — but Cortex
XDR's real API returns a generic 401 for both a wrong Standard key and a syntactically-valid
Advanced key (the server has no way to tell "wrong secret" from "right secret, wrong hashing
scheme" from a raw, unhashed request), so that promise was unimplementable as originally
scoped. Asking the admin to self-declare `keyType` and failing client-side before any API call
is the only way to actually deliver a distinguishable message for this specific case, and it is
cheap: Advanced-key *support* stays out of scope (Decision 1), only the failure message
improves.

**Alternatives considered**: softening FR-005 to a docs/help-text-only requirement (rejected —
the fail-fast `keyType` select is not materially more expensive to build than the help text
alone, and it actually prevents the admin from submitting an unsupported key silently rather
than only warning them in prose they may not read).

## Mandatory senior design review

Run (Opus, adversarial) against the pre-review version of this plan/research/data-model/
contracts: 5 must-fix (M1 incomplete registration list, M2 wrong capability tags, M3 SSRF-
breaking bare-hostname storage, M4 a real Datadog/Cortex-XDR trigger-detection collision, M5 a
missed vendor HMAC-signing capability that resolves M4 structurally), 6 should-fix (S1-S6), and
4 nits. All resolved in this revision — see the M-numbered/S-numbered corrections inline above
(Decisions 2, 3, 5, 6, 7, 10, 11) and spec.md's updated FR-001/003/005/006/007/008, plan.md's
expanded registration-point list, and the contracts/ updates. This research.md's every reuse/
mechanism claim (adapter shape, verify() call, SSRF sets, registry/auth-mode choice, category
map, severity helper location, externalRef pattern) remains cited against a concrete file this
session actually read (see the "Rationale" of each decision above), rather than restated from
general knowledge of comparable integrations.
