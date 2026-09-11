# Contract: Cortex XDR trigger webhook (`POST /triggers`)

Reuses the existing shared `POST /triggers` route and controller — no new controller, no new
route. Auth mode is `hmac-sha256` (**M4+M5 correction**, supersedes the original ingest-token
design — see research.md Decision 7), the same dedicated verification mode PagerDuty/GitHub
already use, NOT the shared ingest-token/bearer-token surface CloudWatch/Datadog/Coralogix/
Sentry/Grafana/Remote authenticate with. `cortexXdrProvider: TriggerProvider`
(`libs/triggers/src/provider.ts`) is registered in `TRIGGER_PROVIDERS`
(`apps/core-api/src/triggers/registry.ts`) and `TRIGGER_PROVIDER_IDS`
(`libs/contracts/src/trigger-sources.ts`), both appended at the end (a plain "new entry"
position now, not a collision-avoidance one).

## Why HMAC, not ingest-token (M4+M5)

The original design put `cortex-xdr` on the shared `ingest-token` surface and relied on list
position to avoid a detection collision. The mandatory senior design review's collision audit
found a REAL one: Datadog's `isDatadogWebhook` matches on
`typeof body['alert_type']==='string' || Array.isArray(body['tags'])`, and Cortex XDR incident
objects carry `tags`/`original_tags` arrays — since Datadog is checked *before* Cortex XDR in
registration order regardless of where Cortex XDR itself sits in the list, a Cortex XDR
delivery would be misdetected as Datadog (wrong source, wrong category). Separately, Cortex XDR
actually documents signing its webhook deliveries with `X-XDR-HMAC-SHA256` (a secret configured
in Cortex XDR's own notification settings) — a real vendor capability the original design
missed. Using this repo's existing `hmac-sha256` `TriggerAuthMode` (already used by PagerDuty/
GitHub) resolves the collision structurally: an HMAC-authenticated provider's payload is never
run through the `ingest-token` surface's `detects()` chain at all, so there is nothing for it to
collide with, now or for any future ingest-token provider.

## `auth`

```ts
{ mode: 'hmac-sha256', header: 'X-XDR-HMAC-SHA256', secretRef: 'integration:cortex-xdr.webhookSecret' }
```

Mirrors the PagerDuty `hmac-sha256` provider shape exactly: `webhookSecret` is one more
`type: 'secret'` field on `CortexXdrIntegrationAdapter.configSchema` (optional, since it is not
needed until the trigger is set up) — stored via the SAME `ConfigStore`/secrets mechanism as
`apiKey`/`apiKeyId`, resolved per-tenant through a new `CortexXdrWebhookSecrets` collaborator
(`apps/core-api/src/triggers/cortex-xdr-secrets.ts`) that is a near-verbatim copy of
`PagerDutyWebhookSecrets` (same 60s cache, same fail-closed-per-connection posture). Unlike
GitHub's platform-wide App secret, this is per-organization and per-connection, and unlike
PagerDuty's flow (PagerDuty generates the secret when the admin creates the webhook
subscription), Cortex XDR's own webhook settings do not generate one for the admin — so the
admin picks any value and enters the SAME value in both places: Landfall's connection panel and
Cortex XDR's own signing-secret field.

## `detects(body)` — `isCortexXdrWebhook`

```ts
function isCortexXdrWebhook(body: Record<string, unknown>): boolean {
  const incidentId = body['incident_id'];
  const hasIncidentId = typeof incidentId === 'string' || typeof incidentId === 'number';
  // Defense-in-depth only, NOT collision-avoidance (M4/M5 moved this provider off the
  // ingest-token surface entirely, so there is no other provider's detects() to avoid
  // swallowing). Kept as a second check purely to guard against a malformed/wrong body that
  // happens to carry an `incident_id`-named field after HMAC verification has already passed.
  const creationTime = body['creation_time'];
  const hasCreationTime = typeof creationTime === 'number';
  return hasIncidentId && hasCreationTime;
}
```

Only ever evaluated against a request whose `X-XDR-HMAC-SHA256` signature already verified
against `integration:cortex-xdr.webhookSecret` — never evaluated against, and never in
contention with, cloudwatch/datadog/coralogix/sentry/grafana/remote's own `detects()` calls on
the `ingest-token` surface.

## `normalize(body, receivedAt)` — `normalizeCortexXdr`

Maps the fields in data-model.md §3 onto `NormalizedTrigger`:

```ts
{
  source: 'cortex-xdr',
  title: body.name ?? body.incident_name ?? `Cortex XDR incident ${body.incident_id}`,
  occurredAt: toIsoInstant(body.creation_time) ?? receivedAt.toISOString(),
  entityHints: [
    ...(body.alert_sources ?? []),
    ...(body.network_artifacts ?? []).map(a => a.network_remote_ip && `ip:${a.network_remote_ip}`).filter(Boolean),
    ...(body.file_artifacts ?? []).map(a => a.file_sha256 && `sha256:${a.file_sha256}`).filter(Boolean),
  ],
  severityHints: { priority: body.severity, state: body.status },
  rawSummary: body.description ?? title,
  rawPayload: body,   // unredacted — matches every other automated source
  externalRef: {
    system: 'cortex-xdr',
    id: `cortex-xdr:incident:${body.incident_id}`,
    url: body.xdr_url,   // S4 — click-through back into Cortex XDR, matching datadog.provider.ts's `link` -> externalRef.url
    deliveryId: contentHash([body.status, body.severity, body.modification_time, body.alert_count]),
  },
  deliveryIdSource: 'derived',   // S5 — deliberate: a per-delivery hash, not a stable replay key; FR-010's attach guarantee is carried by externalRef.id, not deliveryId
  kind: isResolvedStatus(body.status) ? 'recovery' : 'trigger',
}
```

`toIsoInstant` and `contentHash` are the existing shared helpers
(`apps/core-api/src/triggers/providers/shared.ts`) — no new date/hash utility.
`isResolvedStatus` checks Cortex XDR's documented closed-family status values
(`resolved_*` / `closed` — confirm the exact literal set against a real payload per the owed
live-verification item, research.md Decision 4).

## `resolveEntity` / `severity` / `capabilities`

```ts
resolveEntity: resolveEntityFromHints,   // shared helper, same as sentryProvider
severity: (trigger) => toTimelineSeverity(cortexXdrSeverity(trigger.severityHints.priority)),
capabilities: () => ({ detection: true, identity: true, recovery: true, formBody: false, urlSlug: true }),
```

`identity: true` and `recovery: true` (unlike `sentryProvider`, which has neither) because
Cortex XDR's webhook carries a stable `incident_id` and a `status` that can indicate
resolution — matching `datadogProvider`'s capability declaration, the closest analogue.
`urlSlug: true` (unlike `datadogProvider`) because — like `pagerdutyProvider` — the tenant is
resolved from the route's `:slug`, not from a shared bearer token.

## Contract guarantees (spec FR-007/FR-008/FR-010/FR-011)

- A body recognized as neither Cortex XDR's shape (after HMAC verification) nor any other
  registered provider's shape still 422s via `normalizeAutomated`'s existing
  `UnprocessableEntityException`, no partial incident (unchanged code path).
- Because `cortex-xdr` is on its own `hmac-sha256` auth mode, it is dispatched to by
  `TriggerProviderRegistry` on a different code path than the `ingest-token`-mode providers
  entirely — it cannot change what any `ingest-token`-mode provider's `detects()` accepts, by
  construction, not by list position (M4/M5 correction — this is the structural guarantee that
  replaces the original "narrowest-last" ordering argument).
- A repeat delivery for the same `incident_id` attaches via `externalRef.id`, using the
  existing alert-dedup/recovery mechanism (specs/20260904-090804) unchanged.
- **Precision note (found during implementation, `providers.spec.ts`'s own M4 test)**: the
  guarantee above is about cortex-xdr's OWN registration not perturbing other providers'
  `detects()` — it is NOT a claim that a Cortex XDR-*shaped* body could never satisfy Datadog's
  own pre-existing, independently-loose `tags`-array check if it were somehow POSTed to the
  ingest-token surface with a valid bearer token for some organization (it still would; that is
  Datadog's own detector, unrelated to and unfixed by this feature). The actual guarantee that
  matters is narrower and still holds completely: a GENUINE Cortex XDR delivery is signed with
  `X-XDR-HMAC-SHA256` and sent to its own `/triggers/cortex-xdr/:slug` route, so it never carries
  a valid ingest-token bearer credential and never reaches `verifyIngestToken`/`detect(body,
  {mode:'ingest-token'})` in the first place.

## `maxBodyBytes`

`12 * 1024 * 1024` (matching `sentryProvider` — Cortex XDR incident payloads with artifact
enrichment can be sizeable, and this repo's existing generous cap for a similarly-shaped
source is the safer starting default over inventing a smaller one with no evidence).
