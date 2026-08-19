# Phase 0 Research: Sentry Integration

**Feature**: `20260819-121117-sentry-integration`
**Date**: 2026-08-19
**Method**: every codebase claim below was verified by reading the live file in this worktree
(`/Users/pickjonathan/WorkSpace/landfall/.claude/worktrees/agent-ad8f20ccd37e96e57`), not inferred
from a sibling spec. Every Sentry-API claim was verified against Sentry's public documentation over
the network this pass — see **Verification status** on each decision, and the summary table in
Decision 12.

> **Network access WAS available this pass.** `WebFetch`/`WebSearch` reached `docs.sentry.io`
> successfully. Items marked *inference* below are inferences drawn from documented material, not
> failures to reach the network; items marked *documented* were read verbatim from Sentry's docs.

---

## Decision 1: Connection adapter shape and file placement

**Decision.** Add `libs/integrations/src/sentry-adapter.ts` exporting
`class SentryIntegrationAdapter implements IntegrationAdapter`, modelled field-for-field on
`libs/integrations/src/coralogix-adapter.ts` (44 lines — the closest precedent, because it is
bearer-token + a derived API host, unlike Datadog's custom `DD-API-KEY` header or AWS's role
assumption).

Concrete shape:

| member | value | precedent |
| --- | --- | --- |
| `id` | `'sentry'` | `coralogix-adapter.ts:17` |
| `name` | `'Sentry'` | `coralogix-adapter.ts:18` |
| `capabilities` | `['telemetry'] as const` | `coralogix-adapter.ts:19` |
| `docsPath` | `'integrations/sentry'` | `coralogix-adapter.ts:20`, `datadog-adapter.ts:14` |
| `configSchema.fields` | `authToken` (`secret`, required) · `orgSlug` (`text`, required) · `projectSlug` (`text`, optional) · `apiBase` (`url`, optional) | `datadog-adapter.ts:15-27` |
| `verify(config, ctx)` | injected-fetch call, `try/catch` → `HealthResult` | `coralogix-adapter.ts:28-42` |

**Rationale.**

- `Capability` is a closed union at `libs/integrations/src/types.ts:8`
  (`'paging' | 'chat' | 'telemetry' | 'cloud' | 'oncall-read' | 'source-control'`). `'telemetry'`
  already exists and already carries the meaning Sentry needs — **no union widening is required**,
  which matters because `apps/web/src/features/integrations/integrationGroups.ts:40` maps
  `telemetry → 'context-source'`, so declaring `telemetry` is what automatically files Sentry under
  the app's "Context sources" group with zero frontend work.
- `ConfigField.type` is `'text' | 'secret' | 'url' | 'select'` (`types.ts:11-18`). `partitionSecrets`
  (`libs/integrations/src/validate.ts:27-39`) routes a field to the secrets backend **purely because
  its `type` is `'secret'`** — so declaring `authToken` as `secret` is the entire mechanism that keeps
  the token out of Postgres. Nothing else needs to know about it.
- `verify()` must never throw: `IntegrationRegistry.runHealthCheck`
  (`libs/integrations/src/registry.ts:41-53`) already wraps it in `try/catch` and stamps `checkedAt`,
  but every existing adapter *also* catches internally and returns
  `{ ok: false, status: 'failed', detail: (e as Error).message }` — this is what satisfies spec
  FR-003 and the "verify times out / self-hosted base unreachable" edge cases. Mirror
  `coralogix-adapter.ts:39-41` exactly.
- `ctx.fetchImpl ?? globalThis.fetch` (`coralogix-adapter.ts:33`) is the injected-fetch seam every
  adapter spec uses. Required — the test pattern in Decision 10 depends on it.

**Alternatives considered.**

- *Model on `datadog-adapter.ts` instead.* Rejected: Datadog's `site` is a `select` from a fixed
  list because Datadog has a closed set of regional hosts. Sentry has one cloud host plus an
  arbitrary self-hosted URL, which is a free-text `url` override — structurally Coralogix's
  `apiBase`-override shape (see `tenant-credential-resolver.ts:90-98`), not Datadog's enum.
- *An OAuth flow (Sentry supports OAuth for public integrations).* Rejected per spec Assumption and
  per the buy-over-build/consistency principle: no adapter in this repo owns an OAuth dance today
  (GitHub's App install is the one non-token flow and it needed a whole feature). A Sentry
  **Internal Integration** token or Organization Auth Token is a plain bearer credential, which is
  exactly the shape `ConfigField.type: 'secret'` + `verify()` already handles.
- *Store `apiBase` as a required field.* Rejected: it would break the "Sentry Cloud in two fields"
  onboarding target (SC-001) and diverges from `datadogApiBase`/`coralogixApiBase`, both of which
  treat the override as optional-with-a-default.

**Verification status.** Codebase: fully verified (all files read). Sentry: see Decisions 12.1–12.3.

---

## Decision 2: Adapter registration + verify-before-save

**Decision.** Three edits in `apps/core-api/src/integrations/integrations.service.ts`:

1. **Import** — add `SentryIntegrationAdapter` to the `@landfall/integrations` import block at
   lines 8-31 (alphabetically it sits near `SlackIntegrationAdapter` on line 23; the block is not
   strictly sorted, so appending near the other telemetry adapters is fine).
2. **Register** — append `.register(new SentryIntegrationAdapter())` to the registry builder chain
   at **lines 116-126**, immediately after `.register(new GcpIntegrationAdapter())` on line 126.
   *Note the asymmetry:* AWS and GitHub are **not** in that chain — they are `register`ed in the
   constructor body at **lines 154-155** because they are DI-injected singletons shared with the
   signals path. Sentry needs no such sharing (its credential is a plain stored secret, resolved
   independently in `tenant-credential-resolver.ts` — Decision 7), so it belongs in the
   `new`-in-the-chain group with Datadog/Coralogix, **not** the constructor group.
3. **Verify-before-save** — add `'sentry'` to the `VERIFY_BEFORE_SAVE` set at **line 70**
   (`new Set(['aws', 'datadog', 'coralogix', 'azure', 'gcp', 'github'])`).

**Rationale.** Point 3 is load-bearing and easy to miss. `VERIFY_BEFORE_SAVE` is documented at
lines 57-69 as feature 046's FR-027: it is the set of providers whose credentials are verified
against the provider **before** the connection is persisted. Spec FR-002/FR-003 and User Story 1's
Independent Test ("never partially saved in between") are *only* satisfied if `'sentry'` is in this
set. Registering the adapter alone would give Sentry the paging/chat providers' looser
configure-then-test-separately semantics, which the spec explicitly refuses.

**Do NOT add `'sentry'` to `SINGLE_CONNECTION_PROVIDERS` (line 78).** That set contains only
`'datadog'`, and its own comment records it as an operator scoping choice, not a structural limit.
The spec's Key Entities says "One per org, matching how other single-connection adapters are stored
today" — but the *actual* default in this codebase is multi-connection (Coralogix, AWS, Azure, GCP,
GitHub are all absent from that set). Leaving Sentry out is the smaller, more consistent change; a
per-project or per-Sentry-org second connection then works for free via the existing
`connectionId` machinery. **Flag for the plan:** this is a mild divergence from the spec's Key
Entities wording and should be stated explicitly rather than left implicit.

**Alternatives considered.** Injecting `SentryIntegrationAdapter` via DI like AWS/GitHub — rejected,
no shared state to justify the extra module wiring (and feature 20260818's own `OnboardingModule`
cycle incident is a live reminder that gratuitous module edges cost real debugging time).

**Verification status.** Fully verified against live source.

---

## Decision 3: Trigger source enum widening (`libs/contracts`)

**Decision.** Add `'sentry'` to `TriggerSourceSchema` in
`libs/contracts/src/trigger-events.ts` — the `z.enum([...])` at **lines 55-87**, appended after
`'github'` on **line 86** — with a doc comment in the same style as the `'coralogix'` (lines 64-76)
and `'github'` (lines 77-86) entries.

**Rationale.**

- This is the enum that **actually types the incident timeline**. Confirmed by reading
  `apps/core-api/src/triggers/triggers.types.ts:5` (`import type { TriggerSource } from
  '@landfall/contracts'`) and `:12` (`source: TriggerSource` on `NormalizedTrigger`), plus
  `IncidentTriggeredPayloadSchema.source` at `trigger-events.ts:116`. Without this member,
  `normalizeSentry` cannot even typecheck.
- Widening a `z.enum` is purely additive: every previously-written `incident.triggered` payload
  still validates. Both prior additions say this in their own comments; state it again for Sentry.
- **`IncidentTriggeredPayloadSchema.ingest` (line 141) needs NO change.** Sentry arrives on
  `POST /triggers` under the per-tenant ingest token, so its ingest kind is the already-existing
  `'token'`. `'pagerduty'`/`'opsgenie'`/`'github'` exist there only because those three have their
  own signature-verified routes with different blast radii.
- **`libs/triggers/src/types.ts:7-12` `TRIGGER_SOURCES` needs NO change.** That is feature 011's
  *separate* session-authenticated preview vocabulary (`datadog | coralogix | grafana | pagerduty`);
  it deliberately does not contain `cloudwatch`, `opsgenie` or `github`. Reconciling the two enums
  is story #320's job, and the GitHub feature set the precedent of not touching it. Adding
  `'sentry'` there would drag in `normalizeTrigger()`'s dispatcher (`libs/triggers/src/normalize.ts:88-105`)
  and a `CanonicalTrigger` mapping this feature does not need.

**Alternatives considered.** Reusing `'datadog'` or a generic `'webhook'` source — rejected outright:
provenance on the timeline is a Constitution IV commitment, and mis-stamping the source is the exact
class of bug Decision 5 exists to prevent.

**Verification status.** Fully verified. (Independently corroborated by a peer agent working the
same spec.)

---

## Decision 4: Trigger normalizer — discriminator, ordering, and field mapping

**Decision.** Two edits in `apps/core-api/src/triggers/normalize.ts` plus one new section:

1. **Dispatch** (`normalizeAutomated`, **lines 45-60**): insert a fourth branch
   ```ts
   if (isSentryWebhook(body)) {
     return normalizeSentry(body);
   }
   ```
   **after** the Coralogix branch at lines 54-56 and **before** the `UnprocessableEntityException`
   throw at lines 57-59. Update the throw's message (line 58) to name Sentry, and extend the
   "ORDER IS PART OF THE CONTRACT" doc block at **lines 31-44** to record that Sentry is now the
   last-checked branch for the same stated reason.
2. **New section** appended after **line 606** (end of the Coralogix section), headed
   `// --- Sentry -----------------------------------------------------------------`, containing
   `SENTRY_MARKER_*`, `isSentryWebhook()` and `normalizeSentry()`, documented in the same voice as
   `CORALOGIX_MARKER_FIELDS` (lines 506-532) and `normalizeCoralogix` (lines 542-606).

**No controller, guard, module, or body-parser change is required.** Verified:

- `apps/core-api/src/triggers/triggers.controller.ts:34-49` — `TriggerIngestController.ingest`
  calls `normalizeAutomated(body)` then `this.triggers.ingestAutomated(normalized, req.triggerOrg!)`.
  A new `normalize.ts` branch is the *complete* wiring.
- `apps/core-api/src/triggers/ingest-token.guard.ts:38-77` — resolves the tenant from the SHA-256
  hash of the presented bearer token via `resolveOrgByIngestTokenHash`. Reused unchanged; this is
  exactly what spec Clarification #2 adopted (authentication is independent of adapter state).
- `apps/core-api/src/triggers/triggers.module.ts:55-74` — `TriggerIngestController` is already
  registered; Sentry adds no controller, so no module edit.
- `apps/core-api/src/main.ts:39-72` — the route-scoped strict body parsers exist only for the three
  *public, signature-authenticated* webhook routes (`/triggers/pagerduty`, `/triggers/opsgenie`,
  `/triggers/github`). `POST /triggers` uses the global `'12mb'` JSON limit (line 72) like Datadog,
  CloudWatch and Coralogix. Sentry event payloads are large (full stack traces) but well inside
  12 MB, and the route is token-authenticated rather than open, so **no new body-limit file**
  (`webhook-body-limit.ts`'s pattern) is needed.

### Discriminator (`isSentryWebhook`)

Must be **narrow and checked last**, per `normalize.ts:36-44`'s stated contract. Verified there is
**no field collision** with the three existing recognizers:

| existing recognizer | fields it matches | Sentry payload? |
| --- | --- | --- |
| `isCloudWatchAlarm` (`:422-427`) | top-level `AlarmName` / `NewStateValue` strings | absent |
| `isDatadogWebhook` (`:476-480`) | top-level `alert_type` string **or** top-level `tags` **array** | Sentry's `tags` array is nested at `data.event.tags`, never top-level; no `alert_type` |
| `isCoralogixWebhook` (`:535-540`) | `alertName`/`alert_severity`/`applicationName`/`subsystemName`/`logQuery` | none present |

Recommended predicate (accepting both Sentry shapes — see Decision 12.4):

```ts
// Integration-Platform issue alert: { action, actor, data: { event, triggered_rule }, installation }
// Legacy "WebHooks" plugin:         { id, project, project_slug, culprit, level, url, message, event }
function isSentryWebhook(body: Record<string, unknown>): boolean {
  const event = asRecord(asRecord(body['data'])['event']);
  const legacyEvent = asRecord(body['event']);
  const idOf = (e: Record<string, unknown>) => str(e, 'event_id');
  return (
    (Boolean(idOf(event)) && (Boolean(str(event, 'issue_id')) || Boolean(str(event, 'issue_url')))) ||
    (Boolean(idOf(legacyEvent)) && Boolean(str(body, 'project_slug')))
  );
}
```

Both arms require **two** co-occurring Sentry-specific fields, which is stricter than Coralogix's
single-marker rule and appropriate given this branch sits immediately before a 422.

### Field mapping (`normalizeSentry`)

Read defensively through the file's existing `str()`/`asRecord()` helpers (`normalize.ts:18-29`) —
every field degrades, nothing throws, matching `normalizeOpsgenie`'s documented posture (lines
218-237). This function sits behind a token-authenticated but otherwise untrusted-shape endpoint.

| `NormalizedTrigger` field | source, in precedence order |
| --- | --- |
| `source` | literal `'sentry'` |
| `title` | `data.event.title` → `data.event.message` → legacy top-level `message` → `data.event.culprit` → `'Sentry issue'` |
| `occurredAt` | `data.event.timestamp` → legacy `event.timestamp` → legacy `event.datetime` → receipt time |
| `entityHints` | `service:<project slug>` — see below |
| `severityHints.priority` | `data.event.level` → legacy top-level `level` (raw string; bucketing is `resolveSeverity`'s job, per `normalize.ts:596-598`) |
| `rawSummary` | `title` plus `(culprit: …)` when `data.event.culprit` is present — mirrors `normalizeCoralogix`'s `"${title} (signal: ${signal})"` at `:603` |
| `rawPayload` | the full body |

**`occurredAt` — reuse, do not re-derive.** Sentry's documented `data.event.timestamp` is a
**float epoch-seconds number** (`1566248777.677`), not an ISO string. `normalize.ts` already owns a
magnitude-detecting converter for exactly this class of problem: `toIsoInstant(value)` at
**lines 328-345** and `fromEpoch(value)` at **lines 348-362**, written for Opsgenie's epoch-
microseconds quirk. They are module-private but in the **same file**, so `normalizeSentry` can call
`toIsoInstant(event['timestamp']) ?? new Date().toISOString()` with **zero refactor**. `1566248777.677
< EPOCH_SECONDS_MAX (1e11)` → `* 1000` → correct milliseconds. This is materially better than
`normalizeDatadog`/`normalizeCoralogix`'s receipt-time fallback, because Sentry actually sends a
usable timestamp.

**Senior design review correction (must-fix #4):** the legacy WebHooks-plugin shape's `event`
sub-object is transcribed in 12.4 below as `{ event_id, tags, ... }` with no confirmed timestamp key.
Third-party documentation of that legacy shape consistently names the field `datetime` (an ISO-8601
string), not `timestamp` — so a naive `event.timestamp` fallback would silently miss it on every
legacy-shape delivery. `toIsoInstant` already parses ISO strings via its `Date.parse` branch
(`normalize.ts:333-341` — confirmed by re-reading the function), so the fallback chain is corrected to
`data.event.timestamp → event.timestamp → event.datetime → receipt time`, at zero additional cost.

**`entityHints` — the one real tension with the spec.** Spec Clarification #1 and FR-007 commit to
`service:<project-slug>` taken "directly from the issue's Sentry project". **Sentry's documented
Integration-Platform issue-alert payload carries `data.event.project` as a NUMERIC project id
(`"project": 1`), not a slug** — verified verbatim from Sentry's own example (Decision 12.4). The
project *slug* is present only in the **legacy** webhook shape (`project_slug`). Recommended
resolution, and the reason Decision 4's discriminator accepts both shapes:

```ts
const slug = str(event, 'project_slug') ?? str(body, 'project_slug') ?? str(body, 'project');
const entityHints = slug ? [`service:${slug}`] : [];
// numeric-only project id: carry it for provenance under a key no resolver reads
if (!slug && event['project'] != null) entityHints.push(`project:${String(event['project'])}`);
```

`service:` is the prefix `resolveEntity`'s `SERVICE_KEYS` already reads
(`apps/core-api/src/triggers/resolve.ts:27`), so nothing in resolution learns about Sentry — the
same property `normalizeCoralogix` (`:556-558`) and `normalizePagerDutyTrigger` (`:75-76`) rely on.
The `project:<n>` fallback matches Coralogix's `subsystem:` provenance-only hint (`:587-589`):
it matches no resolver key, so the incident degrades to `{ kind: 'unknown', id: title }`
(`resolve.ts:89`) rather than resolving to a meaningless `service:1`.

**Flag for the plan / senior review:** FR-007 as written ("an entity hint of `service:<project-slug>`
drawn directly from the issue's Sentry project") is not literally achievable from the
Integration-Platform payload alone. Either the spec is amended to say "when the payload carries a
project slug", or the docs guide instructs users to configure the legacy webhook. The plan must pick
one explicitly rather than let the implementation quietly degrade.

**Privacy note — record, do not silently ignore.** `rawPayload` lands on `incident.triggered`, which
`normalize.ts:120-131` (`redactSecretScanningPayload`) documents as readable by *every room
participant including guests*. A Sentry event payload can contain request bodies, headers, user IPs
and PII. Recommendation: **do not redact** (unlike GitHub secret-scanning, the error detail *is* the
incident content, and redacting it would gut the integration's value), but state the decision and
its rationale in the plan and in the docs guide so it is a choice on the record rather than an
oversight.

**Alternatives considered.**

- *A dedicated `POST /triggers/sentry` route with `Sentry-Hook-Signature` verification.* Rejected:
  spec FR-005 explicitly requires the existing shared ingest path, Clarification #2 adopted
  ingest-token-only auth, and the signature scheme has a documented quirk for issue alerts
  (Decision 12.6). Recorded as a clean future hardening, not this feature.
- *Placing the Sentry branch earlier for "efficiency".* Rejected: violates the file's own stated
  contract and SC-002 (zero regression in existing recognition).
- *A single-marker discriminator (e.g. just `data.event.event_id`).* Rejected on the exact reasoning
  `CORALOGIX_MARKER_FIELDS`' comment gives at `:506-525` — a loose discriminator at the end of the
  chain converts a loud, correct 422 into a quiet, mis-attributed incident.

**Verification status.** Codebase: fully verified. Sentry payload: documented (Decision 12.4).

---

## Decision 5: Severity resolution — the arm that is easy to miss

**Decision.** Add a `sentry` arm to `resolveSeverity` in
`apps/core-api/src/triggers/resolve.ts`, inserted **after** the `github` arm (**lines 233-239**) and
**before** the `datadog` arm (**line 241**). Delegate the mapping table to a new pure
`sentrySeverity()` in `libs/triggers/src/sentry.ts`, exported from `libs/triggers/src/index.ts`
(alongside `export * from './github';`).

```ts
if (trigger.source === 'sentry') {
  const mapped = sentrySeverity(priority);
  return { severity: mapped.severity.toLowerCase().replace('-', ''), basis: mapped.basis };
}
```

**This is not optional polish.** `resolveSeverity` ends in an unguarded **CloudWatch fallthrough**
(`resolve.ts:255-269`). A source without its own arm is silently stamped
`basis: "cloudwatch state=ALARM"` — a provenance string that is simply false, on a timeline whose
whole contract is that nothing is unsourced (Constitution IV). The file's own comments record this
as a **real, live bug caught four separate times**: `edge-investigation` (lines 138-154),
`opsgenie` (lines 172-198, "Without this arm an Opsgenie trigger fell through … and was stamped
`basis: 'cloudwatch state=ALARM'`"), `coralogix` (lines 200-221, "adding a fourth source without its
arm would be the third"), and `github` (lines 223-239). Sentry would be the fifth. The regression is
invisible to typecheck and to any test that only asserts `proposedSeverity`.

**Mapping table** (`sentrySeverity`, modelled on `githubSeverity` at `libs/triggers/src/github.ts:114-135`):

| Sentry `level` | canonical | timeline |
| --- | --- | --- |
| `fatal` | `SEV-1` | `sev1` |
| `error` | `SEV-2` | `sev2` |
| `warning` | `SEV-3` | `sev3` |
| `info`, `debug`, `sample`, absent, anything unknown | `SEV-3` (floor) | `sev3` |

`basis` string: `` `sentry level=${normalized}` `` (matching `githubSeverity`'s
`` `github severity=${normalized}` ``), so the `severityBasis` assertion in the spec test
(Decision 10) can be `expect(basis).toMatch(/^sentry /)` and
`expect(basis).not.toContain('cloudwatch')` — exactly what `normalize-github.spec.ts:71` asserts.

**Rationale for the SEV-3 floor rather than SEV-4 for `info`/`debug`.** Both sibling tables
(`coralogixSeverity` at `libs/triggers/src/normalize.ts:45-54`, `githubSeverity`) floor at SEV-3, and
the semantics agree: a Sentry *alert rule* fired, meaning a human configured this to be worth
knowing about. `sev4` in this codebase means "recovered" (`cloudwatch state=OK`) or "provisional,
unconfirmed" (`edge-investigation`) — neither describes a fired alert.

**Rationale for putting the table in `libs/triggers` rather than inline.** `resolve.ts:200-212`
states it explicitly: two copies of a severity table drift silently, and both keep returning a
valid-looking answer. `pdSeverity`, `coralogixSeverity` and `githubSeverity` all live there for this
reason. Note honestly: `githubSeverity` has **no dedicated spec under `libs/triggers/test/`** (only
`pagerduty.spec.ts` and `triggers.spec.ts` exist there); its behaviour is asserted through
`apps/core-api/src/triggers/normalize-github.spec.ts:67-113` via `resolveTrigger`. Following that
precedent is acceptable; adding a small direct unit test is strictly better.

**Alternatives considered.** Inline mapping in `resolve.ts` — rejected on the file's own recorded
reasoning. Reading severity from `data.event.tags`' `["level","error"]` pair instead of
`data.event.level` — rejected: `level` is a documented first-class field and the tags array is a
customer-shaped list; reading it would be re-deriving what the payload already states.

**Verification status.** Codebase: fully verified. Sentry `level` vocabulary: documented (the value
`"level": "error"` appears verbatim in Sentry's own payload example) — the *full* enumeration
(`fatal|error|warning|info|debug|sample`) is Sentry SDK-level knowledge and is an **inference**, but
the mapping is written with a catch-all default so an unlisted value degrades safely to the SEV-3
floor rather than mis-resolving.

---

## Decision 6: Read plugin shape and file placement

**Decision.** Add `libs/signals/src/plugins/sentry/sentry.plugin.ts` exporting
`SentryPlugin implements SourcePlugin` and `interface SentryPluginConfig`, modelled on
`libs/signals/src/plugins/coralogix/coralogix.plugin.ts` (plain `fetch` + bearer token — the closest
structural match) with `github.plugin.ts`'s URL-building/`enc()` discipline for path params.

```ts
export interface SentryPluginConfig {
  apiBase: string;    // 'https://sentry.io' or a self-hosted origin
  authToken: string;
  orgSlug: string;
  defaultProjectSlug?: string;
}

export class SentryPlugin implements SourcePlugin {
  readonly source = 'sentry';
  constructor(config: SentryPluginConfig, fetchImpl: typeof fetch = fetch) { … }
  operations(): OperationDescriptor[]                         // two descriptors, below
  async invoke(op, params, _ctx): Promise<RawResult>           // → rawResult(this.source, op, params, raw)
  private async dispatch(op, params): Promise<unknown>         // switch; default → throw
}
```

The `SourcePlugin` contract (`libs/signals/src/plugins/plugin.ts:22-37`) is `source` +
`operations()` + `invoke()`; `rawResult()` (`:40-53`) builds the envelope. Raw passthrough (spec
FR-010) is satisfied by returning `res.json()` verbatim as `raw` — `coralogix.plugin.ts:140`.
Read-only (FR-011) is satisfied structurally: only `GET`s, no mutating verb in `dispatch`.

**Operation descriptors** (FR-009; params documented so they land in the agent's capability list,
which is rendered from `OperationDescriptor` by `libs/diagnosis-agent/src/runner.mjs:97-101`):

| `operation` | endpoint | params |
| --- | --- | --- |
| `listIssues` | `GET {apiBase}/api/0/projects/{orgSlug}/{projectSlug}/issues/` | `projectSlug` (defaults to the connection's `defaultProjectSlug`), `query` (Sentry search, default `is:unresolved`), `statsPeriod`, `limit`, `sort` |
| `listIssueEvents` | `GET {apiBase}/api/0/organizations/{orgSlug}/issues/{issueId}/events/` | `issueId` (required), `full` (`true` for stack traces), `statsPeriod`/`start`/`end`, `environment`, `per_page` |

Auth header: `Authorization: Bearer ${authToken}` — identical to `coralogix.plugin.ts:132`.
Non-2xx: `throw new Error(\`Sentry HTTP ${res.status} for ${path}\`)`, which
`PluginRegistry.invoke()` converts to the platform-wide `partial` + `error` envelope
(`github.plugin.ts:251-255` documents this contract). This is exactly what satisfies the spec's
"Sentry's own 404 surfaced verbatim, not swallowed" edge case.

**Alternatives considered.**

- *An official Sentry SDK client.* Rejected on the reasoning `github.plugin.ts:1-9` records: no
  plugin in this repo uses a vendor SDK for reads (Datadog is the one exception and predates the
  pattern), ESM-only packages do not survive this repo's ts-jest transform, and a two-endpoint
  surface does not justify a dependency. CNCF-first/buy-over-build does not apply — this is not
  infra plumbing, it is two HTTP GETs.
- *Normalizing issues/events into a common shape.* Rejected — spec FR-010 and the platform-wide
  raw-passthrough rule (`plugin.ts:1-8`).
- *Using the newer `GET /api/0/organizations/{org}/issues/` instead of the project-scoped list.*
  Considered seriously: Sentry's docs mark the project-scoped issues endpoint **"deprecated in
  favor of the Organization Issues endpoint"**. Recommendation: expose `listIssues` backed by the
  **project-scoped** path (it matches the spec's "list issues for a project" wording and the
  per-connection `projectSlug` field) but record the org-scoped endpoint as the migration target,
  and consider adding it as a third operation if the plan wants project-agnostic search. **Flag for
  the plan** — this is a genuine, documented deprecation and the senior review will ask.
- *A `discover` operation like Coralogix's.* Not required by the spec; `listIssues` with the default
  `is:unresolved` query is already the discovery surface for Sentry. Recorded as out of scope.

**Verification status.** Codebase: fully verified. Sentry endpoints: documented (Decision 12.5).

---

## Decision 7: Plugin registration — the three exact wiring points

**Decision.** Three edits, all confirmed by reading the live files:

1. **`libs/signals/src/proxy/proxy.ts`**
   - import block (lines 27-43): add
     `import { SentryPlugin, type SentryPluginConfig } from '../plugins/sentry/sentry.plugin';`
   - `interface SignalsProxyConfig` (**lines 50-59**): add `sentry?: SentryPluginConfig;` after
     `github?: GithubPluginConfig;` (line 58).
   - `createPluginRegistry` (**lines 66-73**): add
     `if (config.sentry) registry.register(new SentryPlugin(config.sentry));` after line 71.
   The `if (config.X)` guard is what makes the source **optional** — proxy.ts:20-25 documents why
   that matters: an unconfigured source must be *not offered*, never offered-and-failing, because
   "an agent told CloudWatch exists WILL try to use it, burn a turn on a failing call and then
   reason about the failure". This is spec FR-013's mechanism, for free.

2. **`libs/signals/src/plugins/index.ts`** (**lines 16-20** pattern): add
   ```ts
   export { SentryPlugin, type SentryPluginConfig } from './sentry/sentry.plugin';
   ```

3. **`apps/core-api/src/signals/tenant-credential-resolver.ts`** — three edits:
   - `SOURCE_TO_INTEGRATION` (**lines 47-57**): add `sentry: 'sentry'`. The map's own comment
     (lines 44-46) says it is "the ONLY place the two vocabularies meet; a source absent from it is
     not a telemetry source an organization can configure, and is therefore never offered."
     `INTEGRATION_TO_SOURCE` (lines 60-62) derives from it automatically.
   - a new exported `sentryApiBase(config)` helper next to `coralogixApiBase` (**lines 84-98**):
     ```ts
     export function sentryApiBase(config: Record<string, unknown>): string {
       const override = typeof config.apiBase === 'string' ? config.apiBase.trim() : '';
       return (override || 'https://sentry.io').replace(/\/+$/, '');
     }
     ```
     Same override-wins shape as its two siblings, and the trailing-slash strip prevents a
     self-hosted `https://sentry.acme.com/` from producing `//api/0/…`.
   - a new arm in `buildRegistry()` (**lines 338-427**), inserted after the `github` arm
     (lines 409-424) and before the final `return { reason: \`unknown-source: …\` }` on line 426:
     ```ts
     if (source === 'sentry') {
       const authToken = typeof config.authToken === 'string' ? config.authToken.trim() : '';
       const orgSlug = typeof config.orgSlug === 'string' ? config.orgSlug.trim() : '';
       if (!authToken) return { reason: 'invalid-config: sentry connection has no authToken' };
       if (!orgSlug)   return { reason: 'invalid-config: sentry connection has no orgSlug' };
       return {
         registry: createPluginRegistry({
           sentry: {
             apiBase: sentryApiBase(config),
             authToken,
             orgSlug,
             ...(typeof config.projectSlug === 'string' && config.projectSlug.trim()
               ? { defaultProjectSlug: config.projectSlug.trim() } : {}),
           },
         }),
       };
     }
     ```
     Note `const config = { ...entry.nonSecrets, ...entry.secrets }` at **line 317** — the merged
     view is why the arm can read the secret `authToken` and the non-secret `orgSlug`/`projectSlug`
     from one object.

**Rationale.** This file is, in its own words (lines 1-8), "THE one place a stored per-organization
integration configuration becomes a credentialed, usable telemetry plugin." Tenant safety is a
property of the key, not of a check: the `ConfigStore` read runs inside `withTenant` (RLS), the
secret name embeds the tenant id, and the cache key is `(tenantId, integrationId, connectionId,
accountId)` (`:174-184`). Sentry inherits all three unchanged.

**Nothing else needs to change for the agent to see Sentry** — verified end to end:

- `apps/core-api/src/signals/tenant-plugin-registry.ts:93-124` `listFor()` iterates
  `resolver.configuredConnections()` and `resolved.registry.list()` generically. `contextHintFor`
  (`:134-146`) early-returns `undefined` for any `source !== 'github'`, so Sentry needs no hint.
- `apps/core-api/src/diagnosis/opening-context.ts:116-118` `widenResourcesForConfiguredSources`
  maps any configured source to `` `${s}/query` `` and its own comment (lines 109-114) states it
  "never enumerates providers by name … a newly added `SourcePlugin` becomes reachable with zero
  changes here." `deriveLiveResources` (`:149-158`) composes it. Sentry gets `sentry/query` for free.
- `libs/diagnosis-agent/src/runner.mjs:90-127` renders each capability's `source`, `operations`,
  `description` and `params` into the opening prompt from data alone.

**Verification status.** Fully verified against live source.

---

## Decision 8: "Zero agent-side special-casing" — verified, not assumed

**Decision.** Record as a verified finding: adding Sentry requires **no change whatsoever** inside
the diagnosis agent (constitution v1.2.0 item 2, spec FR-012/SC-004).

**Evidence** (read directly this pass, not inferred from a prior spec):

- `libs/diagnosis-agent/src/tools.mjs:272-282` — `TOOL_NAMES` is a frozen, test-asserted, exhaustive
  list: `discover_metrics`, `discover_log_groups`, `query_metric`, `read_room_activity`,
  `post_finding`, `add_widget`, `raise_hypothesis`, `propose_remediation`, `query_org_memory`.
  **No provider name appears in it, and no per-provider tool exists.**
- `tools.mjs:31-92` — `discover_metrics`, `discover_log_groups` and `query_metric` all take
  `source: z.string().describe('one of your scope sources')` and `operation: z.string()` as free
  model input; the callback routes generically through `ports.discover` / `ports.data.query`. The
  comment at lines 27-30 records this as feature 079's FR-004: "tool guidance is provider-NEUTRAL —
  no concrete provider or operation name appears as the general example."
- `libs/diagnosis-agent/src/guards.mjs:23-49` — `pairedCapability`/`inScope`/`canDiscover` enforce
  the source↔operation pairing purely by matching against `ctx.scope.capabilities`, which is data.
  A scope without `capabilities` refuses everything (fail-closed).
- `grep -rn "datadog\|cloudwatch\|coralogix" libs/diagnosis-agent/src apps/core-api/src/diagnosis`
  returns only: `scenario.mjs:30` (the fixed demo/eval scenario's own fixture), `guards.mjs:16` (a
  *comment* citing a historical bug), `opening-context.ts:116/152` (the `canonicalSource =
  'cloudwatch'` **default parameter** of the two generic functions above), `diagnosis.service.ts:327`
  (a comment), and spec files. **No branching on provider identity in any executable agent path.**

So the claim holds structurally, and SC-004's "verified structurally, not just by code review" can
be satisfied by a test that registers a fake Sentry connection and asserts `listFor()` returns a
`sentry` entry — no agent file is touched.

**Verification status.** Fully verified.

---

## Decision 9: Storage — no migration required

**Decision.** Sentry's four connection fields fit the existing generic per-org integration storage
with **no Prisma migration**.

**Evidence.** `libs/persistence/prisma/schema.prisma`, `model IntegrationConfig` (~line 832):

- `integrationId String @map("integration_id")` — free-form registry id; its doc comment already
  says "('slack', 'pagerduty', 'datadog', …)". `'sentry'` needs no schema change.
- `nonSecrets Json @map("non_secrets")` — "Non-secret wizard values, exactly as partitioned by
  `partitionSecrets()`". Holds `orgSlug`, `projectSlug`, `apiBase` as-is.
- `secretKeys String[] @default([]) @map("secret_keys")` — names only; `['authToken']`.
- `secretRef String? @map("secret_ref")` — the secrets-manager entry name; the token's value never
  touches Postgres.
- `connectionId String @default("default")`, `label String?`, `configured`, `configuredAt`,
  `lastHealthCheckAt`, `lastHealthStatus` — all provider-agnostic.

The `ConfigStore` port (`libs/integrations/src/config-store.ts:36-58`) is likewise provider-agnostic
(`save`/`get`/`list`/`remove`/`recordHealth` keyed by `(tenantId, integrationId, connectionId)`).

**This confirms the spec's Assumption** ("No new database migration is assumed necessary … this is
confirmed or corrected during planning research"). **Confirmed, not corrected.**

**Frontend needs no bespoke *form* work** (verified):
`apps/web/src/features/integrations/ProviderDetail.tsx` renders the connection form generically from
the adapter's `configSchema`, and `apps/web/src/features/integrations/integrationGroups.ts:36-64`
routes any provider declaring the `telemetry` capability into the "Context sources" group by the
`CAPABILITY_TO_GROUP` map at line 40 (with an explicit fallback at line 64 so an unrecognized
capability set surfaces rather than vanishing).

**Senior design review correction (must-fix #1): two small display-label maps are NOT covered by the
above and DO need a `sentry` entry.** These are cosmetic-only (both degrade gracefully to an honest
fallback), but they are real hardcoded per-source maps the original research pass missed:

- `apps/web/src/lib/sourceMeta.ts:24-28` — `KNOWN_SOURCES`, a display label + 2-3 letter glyph for a
  signals-plugin source id, consumed by `SourceBadge` in chat/widget provenance badges. Its own doc
  comment (`:21-23`) reads *"Add an entry here when a new plugin ships under
  libs/signals/src/plugins/"* — the immediately-preceding signals-plugin feature (GitHub) already did
  exactly this (`github: { label: 'GitHub', glyph: 'GH' },`). Without an entry, Sentry still renders
  (`sourceMeta()`'s fallback at `:38-40` produces `{ label: 'sentry', glyph: 'SE' }`), just plainer
  than a curated one. Add `sentry: { label: 'Sentry', glyph: 'SEN' }` (or similar).
- `apps/web/src/lib/alertSourceLabel.ts:23-32` — `ALERT_SOURCE_LABELS`, a display label for
  `incident.triggered.source` on the incident list/tile, already carrying `coralogix: 'Coralogix'`
  from the last new-trigger-source feature. Without an entry, `alertSourceLabel()`'s fallback (`:37`)
  renders the raw lowercase `sentry` instead of `Sentry`. Add `sentry: 'Sentry'`.

(Honest note, not a blocker: `github` is itself absent from `alertSourceLabel.ts` today — the GitHub
feature made this same omission. Not this feature's job to backfill, but worth naming so it isn't
mistaken for a new pattern.)

**Alternatives considered.** A dedicated `SentryConnection` model — rejected: it would fork the
per-tenant secret handling, the RLS shape, the health-check history and the connection-resolution
logic that five providers already share, for zero benefit.

**Verification status.** Fully verified. (Independently corroborated by a peer agent.)

---

## Decision 10: Test strategy — reuse the three established patterns

**Decision.** Three new spec files, each mirroring an existing one exactly. No new test
infrastructure, no jsdom, no Testcontainers.

1. **`libs/integrations/test/sentry-adapter.spec.ts`** — mirror
   `libs/integrations/test/coralogix-adapter.spec.ts` (24 lines, read in full). Its
   `fetchReturning(ok, status)` helper (lines 4-6) returns a fake `Response`; `ctx` is
   `{ tenantId: 't', fetchImpl }`. Cover: capability + field types/`secret` marking; `connected` on
   200; `failed` on 401 (bad token), 404 (unknown org slug), 500, missing `authToken`, missing
   `orgSlug`; `failed` with the thrown message when `fetchImpl` rejects (the network/timeout edge
   case). Note the test dir is `libs/integrations/test/`, **not** co-located with `src/`.

2. **`libs/signals/test/sentry.plugin.spec.ts`** — mirror `libs/signals/test/github.plugin.spec.ts`
   (the only spec under `libs/signals/test/`). Its `jsonResponse(status, body, headers)` helper
   (lines 7-14) builds a fake `Response` including a `headers.get` shim. Cover: `operations()`
   returns exactly `['listIssues', 'listIssueEvents']`; each operation's **captured URL** is the
   exact Sentry path (the `capturedUrl` assertion pattern at lines 36-49); the response body is
   returned **verbatim** as `result.raw` (raw passthrough, FR-010); a non-2xx throws with the status
   in the message; an unknown operation throws.

3. **`apps/core-api/src/triggers/normalize-sentry.spec.ts`** — mirror
   `apps/core-api/src/triggers/normalize-coralogix.spec.ts` (237 lines, read in full). It is the
   canonical template for adding a branch to `normalizeAutomated`, and its four `describe` blocks
   map one-to-one onto this feature's needs:
   - *mapping* — title/entityHints/severityHints/rawSummary/rawPayload from a realistic fixture;
     plus `occurredAt` derived from the float epoch-seconds timestamp (assert it parses and equals
     the expected instant, not merely "is a string").
   - *"the discriminator is narrow on purpose"* — `it.each` over near-miss bodies that must still
     422 (a bare `data` object, a bare `event_id`, a bare `installation`).
   - *"the pre-existing branches are unchanged"* (SC-002) — CloudWatch/Datadog/Coralogix fixtures
     still resolve to their own sources, **including** bodies that also carry a Sentry-ish field,
     asserting precedence (lines 188-204 are the exact template).
   - *"severity resolution has honest provenance"* — `resolveTrigger(normalizeAutomated(body))` with
     `expect(r.severityBasis).toMatch(/^sentry /)` and
     `expect(r.severityBasis).not.toContain('cloudwatch')`. **This is the test that catches
     Decision 5's omission**; `normalize-github.spec.ts:67-71` is the exact precedent.

4. **Required** (promoted from "recommended, optional" — senior design review should-fix #10): a
   direct unit test for `sentrySeverity` under `libs/triggers/test/`. Honest note: `githubSeverity`
   has none — only `pagerduty.spec.ts` and `triggers.spec.ts` exist there — so the precedent this
   feature is breaking from is real, but `sentrySeverity` is the pure function behind this feature's
   single highest-risk item (Decision 5); a cheap, direct table test is not optional polish here,
   it is the one piece of coverage that does not depend on remembering to wire `resolve.ts`'s arm
   correctly at the same time.

5. *(recommended)* a small structural test for SC-004: build a `TenantCredentialResolver` over an
   `InMemoryConfigStore` seeded with a `sentry` connection and assert `configuredSources()` /
   `configuredConnections()` include `'sentry'` — proving discovery works with no agent-side change.

**Alternatives considered.** An integration test against a real Sentry org — impossible in this
environment (no Sentry account), and out of line with every other adapter, all of which use injected
`fetch` and never make a real call.

**Verification status.** Fully verified (all three template specs read in full).

---

## Decision 11: Docs-site wiring (constitution v1.2.0 gate)

**Decision.** Two new pages plus four registry edits. `apps/docs` has **no router dependency** and
**no test files** — the page registry in `nav.ts` is the single source of truth that drives the
sidebar, prev/next, per-route `<title>`/description/canonical/JSON-LD (`head.ts` + `head-data.ts`),
and build-time `sitemap.xml` (`nav.ts:1-7`).

1. **`apps/docs/src/pages/integrations/Sentry.tsx`** — export `SentryDoc()`. Structure copied from
   `apps/docs/src/pages/integrations/Coralogix.tsx` (read in full, 208 lines):
   `div.content-narrow` → `div.eyebrow` ("Integrations · Telemetry") → `h1` → `p.lead` →
   `div.flow` (a 2- or 3-node flow diagram, lines 15-25) → `h2 What you'll need` →
   numbered `ol.steps` with `li > h3 + p + figure` → `div.callout warn` troubleshooting →
   `h2 Reference` + `div.table-wrap > table`.

   **Screenshots are real markup, not narrative.** Confirmed by reading the files: the
   `<figure><div className="browser-frame"><div className="browser-chrome"><div className="dot3"/>×3
   <div className="url">…</div></div><img src="/images/<provider>/<shot>.jpg" alt="…"/></div>
   <figcaption>…</figcaption></figure>` block is the house pattern
   (`Coralogix.tsx:47-60, 71-85, 93-106, 119-133, 137-151`; `Aws.tsx:124, 145, 174`;
   `Github.tsx:76, 102, 138`), with CSS at `apps/docs/src/ds/base.css:433`
   (`/* ---------- figure / screenshot frames ---------- */`).

   **For a provider with no live account, the established placeholder convention is
   `Telegram.tsx:37-50` / `Opsgenie.tsx:43-56` / `Gcp.tsx:41-54`**: the same full `figure` markup,
   with an `alt` beginning `"Placeholder: …. Real screenshot pending."` and
   `<figcaption>Screenshot pending — see this guide's tracked follow-up.</figcaption>`. **Use that
   convention verbatim** — it satisfies FR-014's "at least one figure/screenshot placeholder" while
   being honest, and it is precedent rather than invention.

2. **`apps/docs/src/pages/triggering/Sentry.tsx`** — export `SentryTriggeringDoc()`, modelled on
   `apps/docs/src/pages/triggering/Github.tsx` and on `integrations/AlertWebhooks.tsx` (read in
   full — the closest content match: it documents `POST /triggers`, how to mint the ingest token via
   two `curl` calls, the exact body template to paste into the provider, a "what each field becomes"
   mapping table, worked `curl` examples, and a troubleshooting table with 401 / 422 / "no service
   attached" rows). Reuse `CodeBlock` (`../../components/CodeBlock`) and `OnThisPage`, and the
   `const API_URL = (import.meta.env.VITE_API_URL as string | undefined) ?? 'https://api.landfalls.ai'`
   line (`AlertWebhooks.tsx:5`).

   **Recommendation on FR-015's wording.** FR-015 says the setup guide must document the webhook
   "under its own 'Triggering Integrations' subsection". `nav.ts:13` defines a real top-level
   section named `'Triggering integrations'`, and the GitHub feature's precedent is a **separate
   page** at `/triggering/github` cross-linked from the setup guide (`Github.tsx` ↔
   `triggering/Github.tsx`, mirrored by the architecture page's link at
   `architecture/Integrations.tsx:160`). Recommend the two-page split and a "Triggering
   Landfall from Sentry" subsection *heading* inside the setup guide that links to it — satisfying
   both readings. **The plan should state this choice explicitly** so the review does not read it as
   a missed FR.

3. **`apps/docs/src/nav.ts`** — two `PAGES` entries, each `{ path, label, section, title,
   description }`:
   - `{ path: '/integrations/sentry', label: 'Sentry', section: 'Integrations', … }` — insert after
     the GitHub entry ending at **line 149** (array order drives prev/next, `nav.ts:1-7`).
   - `{ path: '/triggering/sentry', label: 'Sentry', section: 'Triggering integrations', … }` —
     insert after the `/triggering/github` entry ending at **line 180**.
   No change to `SECTIONS` (**lines 207-213**) — both sections already exist.

4. **`apps/docs/src/App.tsx`** — add two imports alongside lines 20-21 and two `ROUTES` entries in
   the map at **lines 33-55** (`'/integrations/sentry': () => <SentryDoc />` after line 51;
   `'/triggering/sentry': () => <SentryTriggeringDoc />` after line 52). `ROUTES` keys **must** match
   `nav.ts` paths — the header comment at lines 28-32 says so, and `head.ts` looks the page up by the
   matched route key.

5. **`apps/docs/src/pages/DocsIndex.tsx`** — two `<a className="doc-card">` cards in the
   `div.card-grid` (**lines 90-226**), each
   `<div className="dc-cap">…</div><div className="dc-title">…</div><div className="dc-desc">…</div>`.
   Mirror the GitHub card at **lines 195-202** and the `/triggering/github` card at **lines 203-210**.
   Caps: `"Integrations · Telemetry"` and `"Triggering integrations"`.

6. **`apps/docs/src/pages/architecture/Integrations.tsx`** (FR-016) — **update the single existing
   page, do not fork it.** Two edits:
   - the summary table's `<tbody>` (**lines 196-262**): add one `<tr>` after the GitHub row
     (line 261) with the four columns `Sentry` / `Per-tenant auth token (org + optional project
     slug)` / `Yes` / `Yes — issue-alert webhook`. The intro paragraph at lines 176-184 explains
     that "Agent-readable" means reachable through the dynamic mechanism — Sentry qualifies (Decision 8).
   - the `p.lead` at **lines 8-13** enumerates "AWS, Datadog, Coralogix, PagerDuty, GitHub, and
     whatever comes after" — add Sentry to that list.
   The page's three mechanism sections (`#connector-framework` lines 27-63, `#agent-access`
   lines 83-123, `#incident-triggering` lines 125-163) describe the *shared* model and use GitHub as
   the worked example throughout; Sentry needs **no new subsection** there, which is precisely what
   FR-016 asks for. One honest caveat: the `#incident-triggering` list's step 1 ("Signature
   verification first") and step 4 (`externalRef` dedup) describe the *signature-verified* route
   family (PagerDuty/Opsgenie/GitHub); Sentry rides the ingest-token path and does **not**
   deduplicate (spec Edge Cases). If the plan wants the page to stay strictly accurate, add one
   clause noting that the shared `POST /triggers` sources authenticate by per-tenant ingest token
   instead — a one-sentence honesty fix, not a fork.

**Alternatives considered.** A single combined page covering both setup and triggering — rejected:
it would break the `nav.ts` section model and the `/triggering/*` precedent GitHub established, and
FR-014/FR-015 both name the "Triggering Integrations" area explicitly.

**Verification status.** Fully verified (all docs files read; no docs test files exist, confirmed by
`find apps/docs -name "*.spec.*" -o -name "*.test.*"` returning nothing).

---

## Decision 12: Sentry API and webhook facts

All items below were checked against Sentry's public documentation over the network on 2026-08-19.

### 12.1 Auth header — **documented, high confidence**

`Authorization: Bearer <auth_token>`. Sentry's own curl example on
[Retrieve an Organization](https://docs.sentry.io/api/organizations/retrieve-an-organization/) reads:

```
curl https://sentry.io/api/0/organizations/{organization_id_or_slug}/ \
  -H 'Authorization: Bearer <auth_token>'
```

Applies to Internal-Integration tokens, Organization Auth Tokens, and legacy user auth tokens alike.
This matches the spec Assumption and `coralogix-adapter.ts:35`'s header exactly.

### 12.2 Verify endpoint — **documented, high confidence, with a naming caveat**

`GET /api/0/organizations/{organization_id_or_slug}/` — "Retrieve an Organization". Returns details
on an individual organization. Required token scope: **one of** `org:admin`, `org:read`, `org:write`.
Documented status codes: **200, 401, 403, 404** — which maps cleanly onto spec FR-003 and
Acceptance Scenario 2 (401 → bad token, 404 → wrong org slug). Optional `?detailed=0` returns the
org without projects/teams — **recommend using it**: the verify call needs only "did this
authenticate against this org", and the default response embeds every project and team.

**Path-param naming drift (the spec asked about this explicitly).** The modern documented parameter
is `organization_id_or_slug`; older Sentry docs and older self-hosted versions spell it
`organization_slug`. **This is a documentation-label difference only — the URL segment is the same
positional value** (a slug or a numeric id), so `${apiBase}/api/0/organizations/${orgSlug}/`
is correct against both. Worth a code comment so a future reader does not "fix" it.

Considered and rejected as the verify target: `GET /api/0/organizations/{org}/projects/` — it
returns 200 with `[]` for an org with no projects, which is indistinguishable from success and
wastes the org-slug check. The organization-details endpoint proves both facts in one call, which is
exactly the Datadog `/api/v1/validate` property the spec Assumption cites.

### 12.3 Self-hosted base URL — **documented pattern, medium-high confidence**

Self-hosted Sentry serves the identical `/api/0/…` surface on the customer's own origin
(`https://sentry.internal.example.com/api/0/organizations/{slug}/`). Only the scheme+host change;
the path prefix and the `Authorization: Bearer` header do not. This is what makes a single optional
`apiBase` field sufficient (Decision 1) and why `sentryApiBase()` only substitutes the origin
(Decision 7). *Inference caveat:* very old self-hosted versions may lag the modern
`organization_id_or_slug` handling — but see 12.2, the URL is unchanged either way.

### 12.4 Issue-alert webhook payload — **documented verbatim, high confidence for the fields shown**

From [Issue Alerts](https://docs.sentry.io/organization/integrations/integration-platform/webhooks/issue-alerts/),
the **Integration Platform** (Internal Integration / alert-rule action) payload, quoted from Sentry's
own example:

```json
{
  "action": "triggered",
  "actor": { "id": "sentry", "name": "Sentry", "type": "application" },
  "data": {
    "event": {
      "event_id": "e4874d664c3540c1a32eab185f12c5ab",
      "project": 1,
      "issue_id": "1117540176",
      "issue_url": "https://sentry.io/api/0/issues/1117540176/",
      "web_url": "https://sentry.io/organizations/test-org/issues/1117540176/events/e4874d664c3540c1a32eab185f12c5ab/",
      "level": "error",
      "title": "ReferenceError: heck is not defined",
      "culprit": "?(<anonymous>)",
      "tags": [["browser", "Chrome 75.0.3770"], ["level", "error"], ["url", "https://null.jsbin.com/runner"]],
      "timestamp": 1566248777.677,
      "release": null
    },
    "triggered_rule": "Very Important Alert!"
  },
  "installation": { "uuid": "a8e5d37a-696c-4c54-adb5-b3f28d64c7de" }
}
```

**High confidence** (read verbatim from Sentry's example): `action`, `actor.{id,name,type}`,
`installation.uuid`, `data.triggered_rule`, and `data.event.{event_id, project, issue_id, issue_url,
web_url, level, title, culprit, tags, timestamp, release}`.

**Three findings the plan must act on:**

1. **`data.event.project` is a NUMERIC project id, not a slug.** This directly affects spec
   Clarification #1 / FR-007. See Decision 4's `entityHints` discussion — this is the single most
   consequential Sentry fact in this document.
2. **`data.event.timestamp` is a float epoch-seconds NUMBER, not an ISO string.** Handled by reusing
   `normalize.ts`'s existing `toIsoInstant`/`fromEpoch` (Decision 4).
3. **`data.issue` belongs to a DIFFERENT webhook resource.** The spec Assumption says "a nested
   `data.event` or `data.issue` object". Both exist, but they are distinct resources: the
   **issue-alert** hook (`Sentry-Hook-Resource: event_alert`) carries `data.event`; the **issue**
   hook (`Sentry-Hook-Resource: issue`, actions `created`/`resolved`/`assigned`/`ignored`) carries
   `data.issue`. This feature targets the issue-alert hook (spec User Story 2). Supporting the
   issue hook too is a clean future addition, not this feature.

**Medium confidence — the LEGACY shape.** Sentry's older per-project "WebHooks" plugin (Project
Settings → Legacy Integrations) sends a **flat** body:
`{ id, project, project_name, project_slug, culprit, level, message, url, logger, triggering_rules: [...], event: { event_id, tags, ... } }`.
Confidence: medium-high (multiple independent third-party integration docs describe it consistently;
it is not on Sentry's current docs site because it is deprecated). **This is the only shape that
carries `project_slug` directly**, which is why Decision 4 recommends accepting both. Field access
must be defensive regardless — `str(obj, key)` chains that degrade rather than throw, matching the
`normalizeCoralogix`/`normalizeOpsgenie` convention.

**Lower confidence / hedge defensively:** whether current Integration-Platform payloads also include
`project_slug` (search results suggested some payloads do, but Sentry's canonical example does not);
whether `environment` and `release` are reliably populated (`release: null` in the example).
Write every read as a fallback chain so an absent field degrades to a documented default rather than
`undefined` leaking into a title.

### 12.5 Read APIs — **documented, high confidence**

- **List a project's issues** —
  `GET /api/0/projects/{organization_id_or_slug}/{project_id_or_slug}/issues/`. Scope: `event:read`.
  Query params: `query` (Sentry search syntax, default `is:unresolved`), `sort`
  (`date|new|trends|freq|user|inbox`), `limit` (max 100), `cursor`, `statsPeriod`
  (`"24h"` default, `"14d"`, or `""` to disable). Response: an array of issue objects with `id`,
  `title`, `culprit`, `status`, `level`, `count`, `userCount`, `firstSeen`, `lastSeen`, `permalink`,
  `shortId`, `stats`, `project`.
  ⚠️ **Sentry's docs mark this endpoint deprecated in favor of the Organization Issues endpoint**
  (`GET /api/0/organizations/{organization_id_or_slug}/issues/`, which takes `project` as an array of
  numeric ids, plus `environment` and `statsPeriod`, and applies the same default `is:unresolved`).
  See Decision 6's alternatives — the plan must make a deliberate choice here.
- **List an issue's events** —
  `GET /api/0/organizations/{organization_id_or_slug}/issues/{issue_id}/events/`. Scopes:
  `event:read` (or `event:write`/`event:admin`). Query params: `start`/`end` (ISO-8601),
  `statsPeriod`, `environment`, `full` (`true` to include the complete event payload with
  stacktraces), `query`, `per_page` (max 100), `cursor`.
  **Note the `organizations/` prefix.** The bare `GET /api/0/issues/{issue_id}/events/` form exists
  historically; the **organization-scoped path is the current documented one** and is what the
  plugin should use. This directly answers the spec's "confirm current path" question.
  These are error events (stack traces, tags, breadcrumbs, contexts), consistent with the spec's
  performance/tracing exclusion — nothing here returns spans or transactions.

Both are plain `GET`s, satisfying FR-011 (no mutating calls) structurally.

### 12.6 Webhook signature — **documented, recorded for completeness only**

Sentry Integration-Platform deliveries carry `Content-Type: application/json`, `Request-ID`,
`Sentry-Hook-Resource` (`event_alert` for issue alerts), `Sentry-Hook-Timestamp`, and
**`Sentry-Hook-Signature`** — an HMAC-**SHA256** over the request body, keyed by the integration's
client secret.

**Landfall does not use it, and should not for this feature.** `POST /triggers` is authenticated by
`IngestTokenGuard` (`ingest-token.guard.ts:38-77`) — the per-tenant bearer ingest token — exactly as
spec Clarification #2 adopted, and exactly as Datadog/CloudWatch/Coralogix already work. Recorded
here because a reviewer will ask.

**One caveat worth carrying into the docs guide**, documented: the **legacy** WebHooks plugin sends
**no** `Sentry-Hook-Signature` at all. A useful field diagnostic: *if deliveries arrive without that
header, the user configured the legacy plugin, not an Internal Integration.* Worth a sentence in the
troubleshooting table.

**Senior design review correction (should-fix #8):** an earlier draft of this decision additionally
claimed Sentry signs only a "sub-object" of the body for issue-alert hooks specifically, citing a
third-party GitHub issue. Re-checked directly against
[Sentry's own Integration Platform webhooks docs](https://docs.sentry.io/organization/integrations/integration-platform/webhooks/)
this pass: the documented HMAC-SHA256 example signs `JSON.stringify(request.body)` — the **whole**
body, no sub-object caveat. That claim is retracted; since Landfall does not verify this signature at
all for this feature (see above), it should not be published as docs-site content regardless.

---

## Summary: complete wiring-point index

| # | File | Location | Change |
| --- | --- | --- | --- |
| 1 | `libs/integrations/src/sentry-adapter.ts` | new | `SentryIntegrationAdapter` |
| 2 | `libs/integrations/src/index.ts` | after `:27` | `export * from './sentry-adapter';` |
| 3 | `apps/core-api/src/integrations/integrations.service.ts` | `:8-31` | import `SentryIntegrationAdapter` |
| 4 | ″ | `:126` | `.register(new SentryIntegrationAdapter())` |
| 5 | ″ | `:70` | add `'sentry'` to `VERIFY_BEFORE_SAVE` |
| 6 | `libs/contracts/src/trigger-events.ts` | `:86` | add `'sentry'` to `TriggerSourceSchema` |
| 7 | `apps/core-api/src/triggers/normalize.ts` | `:31-44` | extend the ORDER doc block |
| 8 | ″ | `:54-59` | insert Sentry branch; update the 422 message |
| 9 | ″ | after `:606` | new `// --- Sentry ---` section: `isSentryWebhook` + `normalizeSentry` |
| 10 | `libs/triggers/src/sentry.ts` | new | `sentrySeverity()` |
| 11 | `libs/triggers/src/index.ts` | after `./github` | `export * from './sentry';` |
| 12 | `apps/core-api/src/triggers/resolve.ts` | after `:239` | `if (trigger.source === 'sentry')` arm **← highest-risk omission** |
| 13 | `libs/signals/src/plugins/sentry/sentry.plugin.ts` | new | `SentryPlugin`, `SentryPluginConfig` |
| 14 | `libs/signals/src/plugins/index.ts` | after `:20` | export both |
| 15 | `libs/signals/src/proxy/proxy.ts` | `:43`, `:58`, `:71` | import · `sentry?:` field · `if (config.sentry) register` |
| 16 | `apps/core-api/src/signals/tenant-credential-resolver.ts` | `:56` | `sentry: 'sentry'` in `SOURCE_TO_INTEGRATION` |
| 17 | ″ | after `:98` | `sentryApiBase()` helper |
| 18 | ″ | after `:424` | `if (source === 'sentry')` arm in `buildRegistry` |
| 19 | `apps/docs/src/pages/integrations/Sentry.tsx` | new | setup guide + placeholder figures |
| 20 | `apps/docs/src/pages/triggering/Sentry.tsx` | new | webhook guide |
| 21 | `apps/docs/src/nav.ts` | after `:149`, after `:180` | two `PAGES` entries |
| 22 | `apps/docs/src/App.tsx` | `:21`, `:52` | two imports · two `ROUTES` entries |
| 23 | `apps/docs/src/pages/DocsIndex.tsx` | after `:202`, `:210` | two `doc-card`s |
| 24 | `apps/docs/src/pages/architecture/Integrations.tsx` | `:9-12`, after `:261` | lead sentence · table row (+ optional ingest-token honesty clause) |
| 25 | `libs/integrations/test/sentry-adapter.spec.ts` | new | mirrors `coralogix-adapter.spec.ts` |
| 26 | `libs/signals/test/sentry.plugin.spec.ts` | new | mirrors `github.plugin.spec.ts` |
| 27 | `apps/core-api/src/triggers/normalize-sentry.spec.ts` | new | mirrors `normalize-coralogix.spec.ts` |
| 28 | `apps/web/src/lib/sourceMeta.ts` | `:24-28` `KNOWN_SOURCES` | add `sentry: { label: 'Sentry', glyph: 'SEN' }` **(senior review must-fix #1)** |
| 29 | `apps/web/src/lib/alertSourceLabel.ts` | `:23-32` `ALERT_SOURCE_LABELS` | add `sentry: 'Sentry'` **(senior review must-fix #1)** |

**Explicitly NOT changed** (verified, each with its reason): `libs/integrations/src/types.ts`
(`telemetry` already exists) · `apps/core-api/src/triggers/triggers.controller.ts` /
`ingest-token.guard.ts` / `triggers.module.ts` / `main.ts` (Sentry adds no route, guard or parser) ·
`libs/triggers/src/types.ts` `TRIGGER_SOURCES` (feature 011's separate vocabulary; GitHub precedent) ·
`IncidentTriggeredPayloadSchema.ingest` (Sentry is `'token'`) ·
`apps/core-api/src/signals/tenant-plugin-registry.ts` · `apps/core-api/src/diagnosis/opening-context.ts` ·
`libs/diagnosis-agent/**` · `apps/web/src/features/integrations/**` (the connection form and grouping
are both generic) · `libs/persistence/prisma/schema.prisma` (**no migration**).

**Correction (senior design review must-fix #1): `apps/web/**` as a WHOLE is NOT a no-change zone —
items 28-29 above (`sourceMeta.ts`, `alertSourceLabel.ts`) are real, small edits.** The original
claim was too broad; only the connection-form and grouping paths are genuinely generic.

---

## Open items for `plan.md` to resolve explicitly

1. **`service:` entity hint vs. the numeric `data.event.project`** (Decision 4 / 12.4) — FR-007 is
   not literally achievable from the Integration-Platform payload alone. Pick: accept both webhook
   shapes, amend the FR, or accept a documented degradation.
2. **Project-scoped vs. organization-scoped issues endpoint** (Decision 6 / 12.5) — the project-scoped
   one is documented as deprecated.
3. **One-page vs. two-page docs split for triggering** (Decision 11) — both readings of FR-015 are
   defensible; state the choice.
4. **`rawPayload` retains full Sentry event data** including possible PII (Decision 4) — recommended
   as-is, but should be an explicit, recorded decision, not silence.
5. **Sentry is deliberately NOT in `SINGLE_CONNECTION_PROVIDERS`** (Decision 2) — a mild divergence
   from the spec's Key Entities wording ("One per org").
