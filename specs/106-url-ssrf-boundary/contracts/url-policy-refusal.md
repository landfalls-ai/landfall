# Contract — The URL-policy refusal shape (FR-005, FR-006, FR-009)

`checkUrlFields(schema, config, opts) -> UrlPolicyRefusal | undefined`

Pure orchestration over `@landfall/net-policy`'s `resolveAndValidate` — one call per discovered
`url`-typed field, run at the `apps/core-api/src/integrations/integrations.service.ts` boundary,
**before** `IntegrationRegistry.runHealthCheck`/`adapter.verify()` is ever invoked, and before
`configure()`'s `store.save(...)` is reached.

## Inputs

| input | source |
|---|---|
| `schema` | `adapter.configSchema` (already loaded to run `validateConfig`) |
| `config` | the effective config — wizard-supplied for `configure`, and for `health-check` either wizard-supplied or (when empty) the merged stored `nonSecrets + secrets`, exactly the same "effective config" `healthCheck()` already computes today |
| `opts.allowInsecureHttp` | resolved once per request from `AppConfigService.integrations.allowInsecureUrls` (R2) — never a value read from `config` |

## Behavior

| # | condition | outcome |
|---|---|---|
| 1 | field absent from `config`, field not `required` | skipped — not evaluated (Edge Case: an absent optional override cannot name a forbidden address) |
| 2 | field absent from `config`, field `required` | skipped here — `validateConfig`'s existing missing-required check already refuses this request first, so `checkUrlFields` never runs on a config that already failed required-field validation |
| 3 | field present, value is not `https`, and NOT `opts.allowInsecureHttp` | refused: `{error:'url_refused', field, reason:'scheme_not_https'}` |
| 4 | field present, value is `http` and IS `opts.allowInsecureHttp` | proceeds to address classification **using the dev-exemption classifier** (`devExemptAddressPolicy`, research.md R6) — loopback/private/link-local/CGNAT pass; reserved/multicast/unspecified/unparseable still refuse (rows 5-7 apply against this widened-but-not-unlimited policy) |
| 5 | field present, hostname/literal fails `classifyHostname`/`classifyAddress` (or, when `opts.allowInsecureHttp`, the R6 dev-exemption variant) pre-resolution checks | refused: `{error:'url_refused', field, reason:<IpRefusalReason>}` |
| 6 | field present, hostname resolves and EVERY resolved address passes (under whichever policy applies per row 4) | proceeds — this field is not blocked |
| 7 | field present, hostname resolves and ANY resolved address fails (including a mixed pass/fail set) | refused: `{error:'url_refused', field, reason:<IpRefusalReason>}` — never filtered to the passing subset |
| 8 | field present, value is not a parseable URL at all | refused: `{error:'url_refused', field, reason:'unparseable'}` — via `FetchRefusalReason: 'invalid_url'` mapped the same way |
| 9 | field present, DNS resolution itself fails (e.g. NXDOMAIN) | refused: `{error:'url_refused', field, reason:'dns_failure'}` — a name that cannot be resolved cannot be proven safe, so it is refused, not passed through |

A refusal on ANY guarded field aborts the whole request — `checkUrlFields` returns the FIRST refusal
found (deterministic field iteration order, matching `schema.fields`' declared order) rather than
collecting all refusals, matching `validateConfig`'s existing single-pass-then-refuse shape.

## How this differs from every existing failure in this controller (FR-006)

| failure | today's shape | after this feature |
|---|---|---|
| missing required field | `BadRequestException('missing required: apiKey')` — plain string | **unchanged** |
| provider rejects credentials | `BadRequestException('"aws" credentials were refused by the provider: <AWS message>')` — plain string | **unchanged** |
| unknown integration id | `BadRequestException('unknown integration "x"')` — plain string | **unchanged** |
| `url` field names a forbidden address | *(did not exist)* | `BadRequestException({error:'url_refused', field:'endpoint', reason:'link-local'})` — **structured object**, never a plain string, never the resolved address, never a stack trace |

A caller (or a test) can distinguish the new outcome from every existing one by checking
`response.error === 'url_refused'` — no existing failure in this controller sets `error` at all,
so this is additive and cannot collide with anything already returned.

## Where the check is NOT run (explicitly, by design)

- `GET :id/connections`, `GET` (list), `DELETE :id/connections/:connectionId` — none of these accept
  a `config` body; nothing to check.
- Any `url`-typed field's value AFTER it has been saved and is later read by a plugin at query time
  (`libs/signals/src/plugins/datadog/datadog.plugin.ts`, `libs/integrations/src/mock-adapter.ts`) —
  that is story #333's read-time re-validation, explicitly out of scope here (spec Assumptions).
- The AWS SDK's own request path (`aws-adapter.ts`'s `STSClient`) — story #334.
