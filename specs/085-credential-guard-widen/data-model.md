# Data Model: Widen the Structural Shared-Credential Guard

No database, no migration, no runtime entity — this feature's entire "data model" is the shape of
the static check itself, over the source tree as data.

## `EXEMPT_PATHS` (new constant, replaces the role `TELEMETRY_DIRS` played for the widened block)

| Field | Value | Justification (recorded in-code, FR-007) |
|---|---|---|
| `apps/core-api/src/object-store` | directory | Constructs an `S3Client` from `config.awsClientConfig` for Landfall's own artifact/recording storage bucket — a tenant credential cannot be used to bootstrap Landfall's own storage. |
| `apps/core-api/src/integrations/aws-secrets-manager-backend.ts` | file | The secret store itself — a tenant credential cannot bootstrap the thing that stores tenant credentials. |
| `libs/simulation` | directory | The local simulation/CTF dev harness; reads `AWS_ACCESS_KEY_ID`/`AWS_SECRET_ACCESS_KEY` directly with a LocalStack-dummy fallback, run only by an operator locally, never by the running product. |
| `libs/config/src` | directory | The `AppConfigService` definition site — the one legitimate place these env vars are meant to be read, by design; every other consumer is expected to go through the typed getters this directory defines. |

Each entry's row above is the content of an inline comment at the constant's definition, not a
separate document — SC-005 requires the explanation live in the code itself.

## `CREDENTIAL_ACCESS_PATTERNS` (new, additive alongside the existing `process.env` regex)

| Pattern | What it catches | Existing or new |
|---|---|---|
| `process\.env\.(AWS_ACCESS_KEY_ID\|AWS_SECRET_ACCESS_KEY\|AWS_SESSION_TOKEN\|DATADOG_API_KEY\|DATADOG_APP_KEY)` | Direct environment credential reads | Existing (SC-013), footprint widened |
| `['"\`](AWS_ACCESS_KEY_ID\|AWS_SECRET_ACCESS_KEY\|DATADOG_API_KEY\|DATADOG_APP_KEY)['"\`]` | String-literal credential-key lookups | Existing (SC-013), footprint widened |
| `this\.config\.(aws\|awsClientConfig)\b` | A class reading the platform-wide AWS identity directly off an injected `AppConfigService`, outside the exempt set — the exact shape issue #290's defect took | **New** (research.md R1) |

The existing `createPluginRegistry({ aws: config.aws })` pattern (SC-002, a separate `describe`
block) is unchanged and untouched by this story — it targets a different call shape (a specific
function call) and continues to cover the read-plugin construction path it always has.

## Scan scope

| Before | After |
|---|---|
| SC-013 block scans only `TELEMETRY_DIRS` (4 hardcoded directories) | SC-013 block (plus the new pattern) scans `['libs', 'apps']` minus `EXEMPT_PATHS` — the same footprint SC-002/SC-006/SC-021 already use in this file |

No entity is persisted; the "model" is entirely this constant + pattern set, evaluated fresh on
every test run against whatever the tree looks like at that moment.
