# Implementation Plan: Palo Alto Cortex XDR integration

**Branch**: `641-cortex-xdr` | **Date**: 2026-09-11 | **Spec**: [spec.md](./spec.md)
**Input**: Feature specification from `specs/20260911-073423-cortex-xdr-integration/spec.md`
(GitHub epic #641, sub-issues #646/#647/#648)

## Summary

Add Palo Alto Cortex XDR as a security-telemetry source using the three existing integration
ports this codebase already has, exactly as Sentry/Datadog/GuardDuty each did: a
`IntegrationAdapter` (connection: API Key + API Key ID + tenant FQDN — corrected from the
epic's "OAuth2" framing, see research.md Decision 1), a `TriggerProvider` on the existing
shared `POST /triggers` ingest-token surface (a Cortex XDR incident-notification webhook opens
or attaches an incident, auto-classified `security` via one new line in the existing
source→category map), and a `SourcePlugin` (raw alert/incident/incident-extra-data reads,
scoped to alerts/incidents only). No new architecture, no new database table, no new agent
tool — three registrations into existing registries plus the constitution-mandated docs/
architecture-page updates.

## Technical Context

**Language/Version**: TypeScript (NestJS monorepo, existing `libs/integrations`,
`libs/triggers`, `libs/signals`, `apps/core-api`)
**Primary Dependencies**: none new. Uses the existing `fetch`/`guardedFetch`
(`@landfall/net-policy`) HTTP path already used by Sentry/Datadog/Coralogix — no vendor SDK
(Cortex XDR's public API is REST/JSON; no maintained first-party Node SDK, and this repo's own
precedent for a two-endpoint bearer/key-header REST surface is plain `fetch`, per
`sentry.plugin.ts`'s own header comment rejecting a vendor SDK for exactly this shape).
**Storage**: none new. Existing `ConfigStore`/secrets-backend for the connection; existing
event-sourced incident timeline for triggered incidents; no persistence for read-plugin
responses beyond normal signal-query caching.
**Testing**: Jest unit specs (adapter `verify()` with injected `fetchImpl`; provider
`detects`/`normalize`/`severity` pure-function specs; plugin `operations`/`dispatch` with
injected `fetchImpl`; a `*.conformance.spec.ts` matching every other signals plugin's
directory). Real-account verification against the operator's Cortex XDR tenant is an owed
manual step (see Deferred Work), not a CI-run test.
**Target Platform**: `apps/core-api` (NestJS), `apps/docs` (docs site pages)
**Project Type**: monorepo library + service additions (no new app)
**Performance Goals**: matches every other telemetry-read plugin — no new performance target;
`TELEMETRY_READ_MAX_BYTES`/`TELEMETRY_READ_TIMEOUT_MS` (8 MiB / 30 s) already sized for a
real vendor response apply once `cortex-xdr` joins `GUARDED_FETCH_SOURCES`.
**Constraints**: HTTPS-only to an admin-supplied FQDN, SSRF-guarded (research.md Decision 6);
suggest-only/read-only (no Cortex XDR write/response-action call is ever made).
**Scale/Scope**: one connection per organization (current `ConfigStore` shape; feature 046's
multi-connection support is available but not exercised specially here — same as Sentry).

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

| Principle | Status | Evidence |
|---|---|---|
| I. Buy/adopt over build | PASS | No infra plumbing built. Cortex XDR has no maintained Node SDK worth adopting for a 3-operation REST surface; plain `fetch` matches this repo's own precedent (`sentry.plugin.ts` header comment explicitly rejects a vendor SDK for this exact shape, citing ESM-only packages not surviving this repo's ts-jest transform). |
| II. Security & tenant isolation | PASS | `apiKey`/`apiKeyId` stored via the existing `ConfigStore`/secrets-backend port (`config-store.ts`), never a DB column (contracts/cortex-xdr-connection-adapter.md). `apiBase` (a full-origin URL field, not a bare hostname — M3 correction) is SSRF-guarded via the existing generic `findUrlFields`/`checkUrlFields` + `GUARDED_FETCH_SOURCES` mechanism (research.md Decision 6) — no new guard code. The trigger webhook authenticates via its own per-organization `hmac-sha256` secret (M4/M5 correction), not the shared ingest token, matching PagerDuty/GitHub's existing isolation posture. Per-tenant connection resolution reuses `resolveConnection`'s fail-closed-on-ambiguity rule (`connection-resolver.ts`), unchanged. |
| III. Stateless & N-up safe | PASS | No background worker, no new `BACKGROUND_ROLES` path. The trigger route and the read plugin are both request-scoped, stateless calls through existing infrastructure — no in-process state introduced. |
| IV. Event-sourced truth & provenance | PASS | A Cortex XDR-sourced incident is the existing `incident.triggered` event with `provenance.source: 'cortex-xdr'` and an `externalRef` — no new event type, no new table (data-model.md §2). Every read-plugin response carries the existing `RawResult` provenance envelope (`source`/`operation`/`params`). |
| V. Suggest only, one approval | PASS | The read plugin is structurally read-only (`dispatch()` contains no Cortex XDR write/response-action call, matching GuardDuty's stated posture); no remediation surface is added. The comms gate is untouched. |
| VI. Monorepo & NestJS | PASS | All new code lands in `libs/integrations`, `libs/triggers` (via `apps/core-api/src/triggers/providers`), `libs/signals`, `apps/core-api`, `apps/docs` — no new repo, no distribution-exception claim needed. |
| VII. Spec-driven, test-backed | PASS | `contracts/` document all three ports precisely; unit specs planned per port (Testing above); the trigger provider gets a `*.spec.ts` mirroring `normalize-sentry.spec.ts`, the plugin gets a `*.conformance.spec.ts` mirroring every other signals plugin. |

**Integration Definition of Done** — all five required (this feature adds a new externally-facing
telemetry/security source).

| Requirement | Status | Evidence |
|---|---|---|
| 1. Docs-site setup guide + annotated screenshots | PLANNED | `apps/docs/src/pages/integrations/CortexXdr.tsx` (new, mirroring `Sentry.tsx`'s structure incl. `screenshot-pending` figure pattern) + `apps/docs/src/nav.ts` entry (`section: 'Integrations'`) + `App.tsx` route (`/integrations/cortex-xdr`) + `DocsIndex.tsx` card, following the exact three-file wiring `Sentry.tsx`/`App.tsx`/`DocsIndex.tsx`/`nav.ts` already show for Sentry. |
| 2. Dynamic agent access via the signal catalog | PLANNED | `CortexXdrSourceFactory` registered in BOTH `libs/signals/src/registry/default-factories.ts`'s `defaultSourceFactories()` and `apps/core-api/src/signals/tenant-signals.module.ts`'s `buildSourceFactoryRegistry()` (contracts/cortex-xdr-signal-plugin.md) — `source-factories.spec.ts`'s existing cross-check catches a one-sided registration. **M1 additions confirmed required by direct read**: `libs/signals/src/plugins/index.ts` must export `CortexXdrPlugin`/`CortexXdrSourceFactory` from the package barrel (`tenant-signals.module.ts` imports factories FROM `@landfall/signals`, not by relative path — without this the module doesn't compile); `libs/signals/src/proxy/proxy.ts`'s `SignalsProxyConfig` needs its own `cortex-xdr` key (own dedicated connection, not shared under `aws`); `libs/signals/test/kinds.spec.ts` and `libs/signals/test/window.spec.ts`'s hardcoded maps. Zero `libs/diagnosis-agent/**` change. |
| 3. Can open an incident from its own signal | PLANNED | `cortexXdrProvider` on the existing shared `POST /triggers` route, authenticated via `hmac-sha256` mode (M4/M5 correction — NOT the ingest-token surface the original design used, see research.md Decision 7); `TRIGGER_PROVIDER_IDS`/`TRIGGER_PROVIDERS` widened (contracts/cortex-xdr-trigger-webhook.md); own "Triggering Integrations" docs subsection: `apps/docs/src/pages/triggering/CortexXdr.tsx` + `nav.ts` entry + `App.tsx` route (`/triggering/cortex-xdr`), mirroring `/triggering/sentry`. |
| 4. Shared "Integrations Architecture" page updated | PLANNED | `apps/docs/src/pages/architecture/Integrations.tsx` (the REAL current filename — verified by listing `apps/docs/src/pages/architecture/`; the epic/task guess of "IntegrationsArchitecture.tsx" was wrong) gets a Cortex XDR mention alongside GuardDuty/Security Hub/Sentry — updated, not forked. |
| 5. Locally runnable with no real credentials | PLANNED | A local mock Cortex XDR HTTP fixture (quickstart.md "Local development") returning the documented incident/alert JSON shape (data-model.md), exercising `listAlerts`/`listIncidents`/`getIncidentExtraData` and the trigger webhook offline. **Not yet seeded from a real capture** — real Cortex XDR account access exists (per the epic), so upgrading the fixture from documented-shape to a real read-only capture is owed work, not a permanent fallback (v1.4.0's "acceptable only when no real account access exists" clause does not excuse leaving it undone, only permits starting from the documented shape now). |

**Post-design re-check (after Phase 1)**: unchanged. Phase 1 design (data-model.md,
contracts/) confirmed every mechanism cited above against the concrete source files this
session read; no new violation or deviation surfaced.

**Mandatory senior design review** (constitution v1.3.0): RUN (Opus, adversarial). Findings: 5
must-fix (M1 incomplete registration list — third occurrence of this bug class; M2 wrong
capability tags; M3 SSRF-breaking bare-hostname storage; M4 a real Datadog/Cortex-XDR
trigger-detection collision; M5 a missed vendor HMAC-signing capability that resolves M4
structurally), 6 should-fix (S1-S6), 4 nits. **All resolved in this revision** — see
research.md's Decisions 2/3/5/6/7/10/11, spec.md's updated FR-001/003/005/006/007/008, the
"Project Structure" registration-point list below (M1), and the `contracts/` updates. See
"Self-review before finalizing" below for this author's own pre-submission pass that preceded
the senior review.

## Self-review before finalizing (this session, same author — not a substitute for the mandatory senior review)

Every mechanism/reuse claim in this plan and research.md was checked against a concrete file
this session actually opened, not asserted from general integration-pattern knowledge alone:

- `IntegrationAdapter`/`Capability`/`ConfigField.urlPolicy` — `libs/integrations/src/types.ts` (read).
- Adapter shape templates — `sentry-adapter.ts`, `datadog-adapter.ts` (read).
- Secret storage — `libs/integrations/src/config-store.ts` (read; confirms "SecretsBackend" the
  epic text used is not the literal live name — the real port is `ConfigStore` +
  `secrets-backend.port.ts`/`PrismaConfigStore`, cited by `config-store.ts`'s own header
  comment rather than guessed).
- `TriggerProvider`/`TriggerAuthMode`/`NormalizedTrigger` — `libs/triggers/src/provider.ts` (read).
- Provider template + identity/dedup pattern — `sentry.provider.ts`, `datadog.provider.ts` (read).
- Registry + ordering rule — `apps/core-api/src/triggers/registry.ts`,
  `libs/contracts/src/trigger-sources.ts` (read).
- Category map — `libs/contracts/src/incident-category.ts` (read in full; the exact one-line
  claim is quoted from its own header comment, not paraphrased).
- Severity-helper placement pattern — `libs/triggers/src/sentry.ts`, grepped across
  `alertmanager.ts`/`github.ts`/`normalize.ts`/`pagerduty.ts` (read/grepped).
- Read-plugin template — `guardduty.plugin.ts`, `guardduty/factory.ts`, `sentry/factory.ts`,
  `sentry.plugin.ts` (read).
- Plugin registration (both points) — `libs/signals/src/registry/default-factories.ts` (read
  in full) and `apps/core-api/src/signals/tenant-signals.module.ts` (grepped to confirm the
  second registration point genuinely exists and Sentry appears in both, not assumed from the
  GuardDuty contract's own claim alone).
- `SourcePluginFactory`/`FactoryDeps` port — `libs/signals/src/plugins/factory.ts` (read).
- SSRF mechanism — `libs/integrations/src/validate.ts` (`findUrlFields`), `integrations.service.ts`
  (`checkUrlFields`, `addressPolicyForProvider`, `ALLOW_PRIVATE_ADDRESS_PROVIDERS`), and
  `apps/core-api/src/signals/tenant-credential-resolver.ts` (`GUARDED_FETCH_SOURCES`,
  `LAX_ADDRESS_SOURCES`, `guardedFetchFor`) — all read directly, not inferred from
  `@landfall/net-policy`'s existence alone. Confirmed AWS's `awsEndpointGuard` (used by
  `guardduty.plugin.ts`) is a DIFFERENT, AWS-SDK-specific mechanism (spec 334) that does NOT
  apply to a plain-HTTP plugin like this one — Sentry/Datadog/Coralogix's `guardedFetch` path
  is the correct analogue, confirmed by reading `sentry.plugin.ts`'s constructor (plain
  `fetchImpl`, no AWS request-handler).
- Docs page/nav/index wiring — `Sentry.tsx` (read in full), `nav.ts` (grepped for the Sentry
  entry's exact shape), `App.tsx` (grepped to confirm the import+route-map wiring), `DocsIndex.tsx`
  (grepped for the Sentry card). The architecture page's REAL filename
  (`architecture/Integrations.tsx`) was found by listing the directory, not guessed from the
  task prompt's suggested name.
- Cortex XDR's real API shape (auth headers, base URL, `get_incidents` request/response shape,
  webhook mechanism and its documented-but-unversioned payload format) — verified via `WebFetch`/
  `WebSearch` against Palo Alto's own current docs (`cortex-docs.paloaltonetworks.com`) rather
  than recalled from training knowledge alone; every citation in research.md names the specific
  page.

No claim in this plan rests on "this is probably how it works" for a mechanism this session
had the means to check directly.

## Project Structure

### Documentation (this feature)

```text
specs/20260911-073423-cortex-xdr-integration/
├── plan.md
├── research.md
├── data-model.md
├── quickstart.md
├── contracts/
│   ├── cortex-xdr-connection-adapter.md
│   ├── cortex-xdr-trigger-webhook.md
│   └── cortex-xdr-signal-plugin.md
└── checklists/
    └── requirements.md
```

### Source Code (repository root)

```text
libs/integrations/src/
├── cortex-xdr-adapter.ts                    # NEW — CortexXdrIntegrationAdapter
├── index.ts                                 # MODIFIED — += export * from './cortex-xdr-adapter'
libs/integrations/test/
├── cortex-xdr-adapter.spec.ts               # NEW

libs/triggers/src/
├── cortex-xdr.ts                            # NEW — cortexXdrSeverity()
libs/triggers/test/
├── cortex-xdr.spec.ts                       # NEW

apps/core-api/src/triggers/
├── providers/cortex-xdr.provider.ts         # NEW — isCortexXdrWebhook/normalizeCortexXdr/cortexXdrProvider (hmac-sha256 auth, M4/M5)
├── providers/providers.spec.ts              # MODIFIED — registry cross-check at line 236-238 (`registers exactly TRIGGER_PROVIDER_IDS, in that order`); cortex-xdr fixture/detection/replay tests added near the `describe('every fixture replays through the registry...')` block, PLUS the M4-collision test itself (asserting the TRUE guarantee — see tasks.md T042's "found during implementation" note for why the first draft of this test was wrong)
├── providers/sentry.provider.ts             # MODIFIED (drive-by, S3) — fixed the stale "checked LAST of the shared-surface providers" comment (line 25); no longer literally true since grafana/remote/cortex-xdr
├── registry.ts                              # MODIFIED — TRIGGER_PROVIDERS += cortexXdrProvider (last)
├── cortex-xdr-secrets.ts                    # NEW (M1/M4-M5 implementation, beyond the plan's original "confirm/extend the HMAC path" generality) — CortexXdrWebhookSecrets, mirrors pagerduty-secrets.ts exactly (per-tenant, 60s-cached secret list read from ConfigStore under integrationId 'cortex-xdr')
├── trigger-webhook.guard.ts                 # MODIFIED (M4/M5) — new 7th constructor param `cortexXdrSecrets`; `verifyTenantHmac` split into a dispatcher (switches on `provider.auth.scheme`) + `verifyTenantHmacPagerDuty` (renamed, unchanged body) + new `verifyTenantHmacCortexXdr` (own scheme, no PD-style envelope pre-validation — Cortex XDR's body is free-form JSON)
├── ingest-token.guard.ts, pagerduty-signature.guard.ts, opsgenie-webhook.guard.ts, alertmanager-webhook.guard.ts, buzz-webhook.guard.ts, github-webhook-signature.guard.ts  # MODIFIED — each subclass's super() call gets one more `absent()` for the new constructor param (none of them use it)
├── trigger-webhook.guard.spec.ts            # MODIFIED — `build()` test helper takes a `cortexXdrSecrets` option; new describe block for the Cortex XDR hmac-sha256 tenant-verification path (valid/invalid/missing, cross-scheme non-authentication vs. PagerDuty's own secrets)
├── triggers.module.ts                       # MODIFIED — `CortexXdrWebhookSecrets` added to `providers: [...]`
libs/triggers/src/
├── provider.ts                              # MODIFIED — `TriggerHmacScheme` += `'cortex-xdr-sha256'`

libs/contracts/src/
├── trigger-sources.ts                       # MODIFIED — TRIGGER_PROVIDER_IDS += 'cortex-xdr' (last); S3 — remove the stale "grafana is on the ingest-token ordering set" claim from this file's own comment if present
├── incident-category.ts                     # MODIFIED — ONE line: 'cortex-xdr': 'security' (file's own header comment at line ~47 already names this epic)
libs/contracts/test/
├── incident-category.spec.ts                # MODIFIED (M1 — found DURING implementation, beyond the review's own list: a third hardcoded map, `EXPECTED`, separate from kinds.spec.ts/window.spec.ts, asserting every TRIGGER_SOURCES member is covered — caught by T041's real `nx affected -t test` run exactly as intended, fixed with one line)

libs/signals/src/plugins/cortex-xdr/
├── cortex-xdr.plugin.ts                     # NEW — kind: 'changes' (S2), static WINDOWS declared
├── factory.ts                               # NEW — CortexXdrSourceFactory (own proxyKey, per Decision — Cortex XDR has its own dedicated connection, unlike GuardDuty's shared 'aws')
├── cortex-xdr.conformance.spec.ts           # NEW

libs/signals/src/plugins/
├── index.ts                                 # MODIFIED (M1) — += export { CortexXdrPlugin, type CortexXdrPluginConfig } from './cortex-xdr/cortex-xdr.plugin'; += export { CortexXdrSourceFactory, cortexXdrCredentialSchema } from './cortex-xdr/factory' — REQUIRED: tenant-signals.module.ts imports factories FROM `@landfall/signals` (the package barrel), not by relative path; without this export the plan's own registration in tenant-signals.module.ts does not compile.

libs/signals/src/registry/
├── default-factories.ts                     # MODIFIED — defaultSourceFactories() += new CortexXdrSourceFactory() (appended last, per every other new source's own precedent)

libs/signals/src/proxy/
├── proxy.ts                                 # MODIFIED (M1) — `SignalsProxyConfig` += `cortex-xdr?: CortexXdrPluginConfig;` (own key, not shared under `aws` — Cortex XDR has its own dedicated connection, matching Sentry's own `sentry?: SentryPluginConfig` key, not GuardDuty's shared-under-`aws` shape)

libs/signals/test/
├── kinds.spec.ts                            # MODIFIED (M1) — PLUGINS += `cortex-xdr: CortexXdrPlugin`; EXPECTED_KINDS += `'cortex-xdr': ['changes']` (S2) — file's own comment: "a new plugin must be added here on purpose"
├── window.spec.ts                           # MODIFIED (M1) — WINDOWED += `'cortex-xdr': CortexXdrPlugin` (the plugin declares static WINDOWS since listAlerts/listIncidents take from/to — a deliberate design choice, not required by every plugin, e.g. Sentry has none)

apps/core-api/src/signals/
├── tenant-signals.module.ts                 # MODIFIED — buildSourceFactoryRegistry() += .register(new CortexXdrSourceFactory()) (imported from `@landfall/signals`, per the plugins/index.ts barrel export above)
├── tenant-credential-resolver.ts            # MODIFIED — GUARDED_FETCH_SOURCES += 'cortex-xdr' (current set: datadog/loki/prometheus/grafana/coralogix/sentry/remote); NOT added to LAX_ADDRESS_SOURCES (current set: loki/prometheus/grafana/remote — strict public-only tier preserved). SOURCE_TO_INTEGRATION/INTEGRATION_TO_SOURCE are DERIVED from the factory registry — no manual edit (correctly not needed, confirmed by direct read of tenant-credential-resolver.ts); PRIMARY_SOURCE_OVERRIDES not needed (cortex-xdr is a 1:1 integration:source mapping, same as Sentry)
├── source-factories.spec.ts                 # MODIFIED (M1) — hardcoded ordered `module` array += `'cortex-xdr'` (appended last, matching registration order); += `expect(SOURCE_TO_INTEGRATION['cortex-xdr']).toBe('cortex-xdr')`

apps/core-api/src/integrations/
├── integrations.service.ts                  # MODIFIED (M1 — the review's own flagged item; confirmed REQUIRED by direct read, not "not modified"): the `IntegrationRegistry` field-initializer chain (`new IntegrationRegistry().register(...).register(...)`) += `.register(new CortexXdrIntegrationAdapter())`, plus its import in the shared `@landfall/integrations` import block. Also add `'cortex-xdr'` to the `VERIFY_BEFORE_SAVE` set (current: aws/datadog/coralogix/sentry/azure/gcp/github/prometheus/loki/grafana/remote-source) — an EXTRA registration point this feature's own direct-source-read found beyond the review's M1 list, required so FR-002's verify-before-save behavior actually fires; do NOT add to `ALLOW_PRIVATE_ADDRESS_PROVIDERS` (current: prometheus/loki/grafana/remote-source — Decision 6). `SINGLE_CONNECTION_PROVIDERS` not needed (only `datadog` is in it; Cortex XDR doesn't need this constraint per spec).

apps/core-api/src/marketplace/
├── marketplace.service.ts                   # MODIFIED (M1, cascades from M2) — `PLUGIN_BY_INTEGRATION` += `'cortex-xdr': [CortexXdrPlugin]`. REQUIRED once M2 gives the adapter `capabilities: ['telemetry', 'security']`: `SOURCE_CAPABILITY = 'telemetry'` means Cortex XDR now IS marketplace-visible (unlike the original `['security']`-only design, under which this map correctly needed no entry) — an absent entry would make `kindsForIntegration('cortex-xdr')` return `[]` for a source the marketplace otherwise lists as installable.
apps/core-api/test/integration/
├── marketplace.integration-spec.ts          # MODIFIED (M1, cascades from M2) — was correctly "not needed" under the original `['security']`-only design (Cortex XDR never appeared in the marketplace listing at all); now that M2 makes it telemetry-visible, add it to whatever per-provider install/uninstall-audit assertions this spec runs for every marketplace-listed source (mirroring its existing sentry-specific assertions).
├── signals.integration-spec.ts              # NOT modified — confirmed by direct read: its only hardcoded source array (line ~795) is scoped to what a single `aws:` proxy config produces (cloudwatch/guardduty/securityhub/wafv2), unrelated to cortex-xdr's own dedicated connection.

libs/warroom-ui/src/lib/
├── sourceMeta.ts                            # MODIFIED (nit) — KNOWN_SOURCES += `'cortex-xdr': { label: 'Cortex XDR', glyph: 'XDR' }`, matching the Azure/GCP pattern #275 used (guardduty/coralogix/buzz/vendor-status are absent from this optional/best-effort map, but the nit explicitly asks for a real entry here so the source renders styled, not plain).

apps/docs/src/pages/integrations/
├── CortexXdr.tsx                            # NEW — setup guide (mirrors Sentry.tsx)
apps/docs/src/pages/triggering/
├── CortexXdr.tsx                            # NEW — triggering guide (mirrors triggering/Sentry.tsx); documents the hmac-sha256 webhook-secret flow (M4/M5), not an ingest-token flow
apps/docs/src/pages/architecture/
├── Integrations.tsx                         # MODIFIED — mention Cortex XDR alongside GuardDuty/Security Hub/Sentry in the existing provider-comparison table and security-sources prose (both located by direct read this session)
apps/docs/src/
├── nav.ts                                   # MODIFIED — two new entries (integrations + triggering), mirroring the Sentry entries' exact shape
├── App.tsx                                  # MODIFIED — two new route map entries + imports, mirroring `/integrations/sentry` and `/triggering/sentry`
├── pages/DocsIndex.tsx                      # MODIFIED — two new cards, mirroring Sentry's two cards
```

**Correctly NOT needed (stated explicitly, not silently omitted, per #627's own pattern)**:
`libs/signals/src/plugins/shape-registry.ts` (only needed for a normalized-timeseries kind;
`kind: 'changes'` per S2 needs no entry, matching GuardDuty/Security Hub/WAFv2); `tenant-
credential-resolver.ts`'s `SOURCE_TO_INTEGRATION`/`INTEGRATION_TO_SOURCE` (derived from the
factory registry, confirmed by direct read); `PRIMARY_SOURCE_OVERRIDES` (one source per
integration is trivially primary); `widget-plan.ts`, `ProviderLogo.tsx` (no bespoke UI treatment
needed — matches every plain-`fetch` source); `apps/core-api/test/integration/signals.
integration-spec.ts` (confirmed by direct read — its one hardcoded array is `aws:`-config-scoped,
not exhaustive-source-scoped); `SINGLE_CONNECTION_PROVIDERS` (only `datadog` is in that set
today; nothing in spec.md requires the same constraint for Cortex XDR).

**Structure Decision**: No new app, no new lib. Every addition lands inside the four existing
libraries (`integrations`, `triggers`, `contracts`, `signals`) and `apps/core-api`/`apps/docs`,
following the identical file-per-provider layout every sibling integration
(Sentry/Datadog/GuardDuty/CrowdStrike-when-built) already uses. This is a pure "one more row in
each existing registry" feature, not a structural change — but M1's corrected file list above
(~24 touched files, not the original plan's 3) reflects that "one row" in this codebase means
one row in each of many hand-maintained lists, not one row in one place.

## Deferred / Owed Work (recorded, not silently dropped)

1. **Real-account verification** (epic #646's own acceptance criterion, epic #641's stated
   rationale for choosing Cortex XDR over a placeholder vendor): `verify()` and at least one
   `listAlerts`/`listIncidents` call MUST be exercised against the operator's real Cortex XDR
   tenant during implementation, not mocked HTTP only. Not done in this planning pass.
2. **Real webhook payload capture**: research.md Decision 4's field set is documented/
   community-corroborated, not captured from a real delivery. Capture one real Cortex XDR
   incident-notification webhook from the operator's tenant during implementation and reconcile
   `isCortexXdrWebhook`/`normalizeCortexXdr` against it — the same class of debt this repo
   already tracks for Buzz (T071/T072).
3. **Advanced API key type**: Standard only, this pass. A follow-up would add `keyType` to the
   config schema and the nonce+timestamp hashing Advanced keys require, for both `verify()` and
   the read plugin.
4. **Local mock/replay fixture upgrade**: start from the documented shape (data-model.md); per
   constitution item 5, upgrade it to a real read-only capture once implementation reaches item
   1/2 above, since real account access exists and the "no real access" exemption does not
   apply here indefinitely.
5. **Shared EDR/XDR abstraction**: explicitly NOT designed here. Once sibling epic #630
   (CrowdStrike Falcon) is built, both adapters/plugins may reveal a genuinely shared shape
   worth factoring — noted, not built, per the task's own instruction not to over-engineer for
   a P2 epic that doesn't exist yet.

## Complexity Tracking

*No entries.* Every Constitution Check row is a clean PASS with cited evidence; no principle
deviation is being taken, so no Complexity Tracking justification is required.
