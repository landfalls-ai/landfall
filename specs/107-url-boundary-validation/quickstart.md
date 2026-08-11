# Quickstart: Verifying the SSRF address-policy guard

## Automated verification (what the test suite proves)

1. `libs/net-guard` unit tests — `classifyAddress`/`classifyHostname`/`resolveAndValidate` behave identically to the pre-move `libs/tenant-idp` tests (a copy of the existing `ip-policy.spec.ts`/relevant `safe-fetch.spec.ts` cases, now run against the new package).
2. `libs/tenant-idp` regression — its own existing test suite (discovery, safe-fetch, OIDC flows) passes unmodified after the extraction, proving the re-export/delegation is behavior-preserving.
3. `libs/integrations` unit tests — `url-field-guard.spec.ts`:
   - `guardedUrlFields` discovers exactly `{endpoint}` for the AWS schema, `{apiBase}` for Datadog, `{baseUrl}` for the mock adapter.
   - A structural test iterates `new IntegrationRegistry().register(...).describe()` (every currently-registered adapter) and asserts every `type: 'url'` field name is present in `guardedUrlFields(adapter.configSchema)` — this is SC-002's proof, and is the test that must fail if a future adapter adds an unguarded `type: 'url'` field.
   - `validateUrlFields` refuses a loopback literal, an RFC 1918 literal, a hostname stubbed to resolve to a link-local address, and a non-`https` scheme (with `allowInsecureHttp: false`); accepts a legitimate `https://` public hostname (stubbed DNS); and — with `allowInsecureHttp: true` — accepts `http://127.0.0.1:PORT` (the LocalStack/mock-Datadog dev shape).
4. `apps/core-api/src/integrations/integrations.service.spec.ts` (or a new sibling file) — `configure()` and `healthCheck()` each refuse a disallowed URL before calling `store.save()`/`registry.runHealthCheck()` respectively (asserted via a spy/mock `ConfigStore`/`IntegrationRegistry` that must NOT be called), and each produce a message distinguishable from the existing `VERIFY_BEFORE_SAVE` provider-refusal message.
5. Existing integration coverage (`apps/core-api/test/integration/` — wherever AWS/Datadog-against-LocalStack is currently exercised) is required to pass **unmodified**, with `INTEGRATIONS_ALLOW_INSECURE_URL` left at whatever CI already sets for `TENANT_IDP_ALLOW_INSECURE` equivalents (or defaulted `true` in the non-production test environment the way `NODE_ENV` already isn't `'production'` in CI) — this is SC-003/FR-009's regression gate.

## Manual verification (optional, post-implementation)

```bash
# Against a local dev core-api, as an org admin session:

# 1. A loopback endpoint outside the dev exemption context should be refused:
curl -s -X POST http://localhost:3001/o/<slug>/integrations/aws/configure \
  -H 'content-type: application/json' \
  -d '{"config":{"authMode":"keys","region":"us-east-1","endpoint":"http://127.0.0.1:1/","accessKeyId":"x","secretAccessKey":"y"}}'
# Expect: 400, message naming field "endpoint"

# 2. A legitimate public HTTPS Datadog apiBase override should still succeed
#    exactly as before this feature (assuming a real reachable host + valid key):
curl -s -X POST http://localhost:3001/o/<slug>/integrations/datadog/configure \
  -H 'content-type: application/json' \
  -d '{"config":{"apiKey":"...","apiBase":"https://api.datadoghq.com"}}'
```

## What this feature does NOT change

- No visible change to the integrations wizard UI beyond the new error message text (no code in `apps/web` needs a shape change — this is documented explicitly in `contracts/url-validation.md`'s Non-goals).
- No change to `apps/core-api/test/integration/` fixtures for LocalStack/mock-Datadog — they must keep passing without modification.
