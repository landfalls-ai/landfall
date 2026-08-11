# Quickstart: Enforce `type: 'url'` Config Fields at the Boundary

## What this feature changes

An organization administrator can no longer point the AWS `endpoint`, Datadog `apiBase`, or the internal mock provider's `baseUrl` config field at loopback, RFC 1918 private space, link-local, carrier-grade NAT, multicast, or other reserved address space — whether given as a literal address or as a hostname that resolves there — via either `POST :id/configure` or `POST :id/health-check`. A non-`https` URL is refused the same way in a production deployment. Everything else about these two endpoints is unchanged.

## Manual verification (against a local `core-api`)

1. Start the stack: `pnpm dev:up && pnpm nx run persistence:db:generate && pnpm nx serve core-api`.
2. Sign in as an org admin and note the org `slug`.
3. Attempt to configure AWS with a forbidden endpoint:
   ```bash
   curl -s -X POST "http://localhost:3001/o/<slug>/integrations/aws/configure" \
     -H "content-type: application/json" \
     -H "cookie: <session cookie>" \
     -d '{"config":{"authMode":"keys","region":"us-east-1","endpoint":"http://169.254.169.254/","accessKeyId":"x","secretAccessKey":"y"}}'
   ```
   Expect `HTTP 400` with `{"error":"url_not_permitted","field":"endpoint","reason":"link-local"}` and confirm (via `GET :id` or the DB) that nothing was persisted.
4. Repeat step 3 against `POST :id/health-check` with the same body — expect the identical refusal, before any connection was ever saved.
5. Confirm a legitimate `https://` AWS endpoint (or leaving `endpoint` blank) still configures/health-checks normally.
6. Confirm the existing local-development LocalStack flow (`AWS_ENDPOINT_URL` pointed at a Testcontainers/Docker LocalStack instance, or manually configuring the AWS adapter's `endpoint` field to `http://localhost:4566` in a non-production `NODE_ENV`) still works unmodified.
7. Confirm a non-`https` URL submitted in a **production** (`NODE_ENV=production`) configuration is refused for scheme reasons (`{"error":"url_not_permitted","field":"...","reason":"scheme_not_https"}`) even when `INTEGRATIONS_ALLOW_INSECURE_URL=true` is set — proving the clamp is unconditional.
8. Confirm a genuine provider credential failure (a valid, permitted URL but a bad Datadog API key, say) still returns the existing plain-string `BadRequestException` message, visibly different in shape from step 3's structured object body (FR-006/SC-004).

## Automated verification

- **Unit**: `libs/net-policy` — the moved `ip-policy`/`resolveAndValidate` tests, run unmodified, prove the extraction changed nothing.
- **Unit**: `libs/integrations/src/url-guard.spec.ts` (new) — every `IpRefusalReason`, the two scheme/parse-level reasons, the dev-exemption boolean, and the derivation-from-schema behavior (a fields set of zero `type:'url'` fields, one, and several).
- **Unit**: `IntegrationsService.configure`/`healthCheck` spec updates — guard called at the right point, in the right order relative to the cap check / `VERIFY_BEFORE_SAVE` / `store.save()`; nothing persisted on refusal.
- **Integration** (Testcontainers): a real `configure()`/`health-check()` round trip against every currently-registered `type:'url'`-bearing adapter (AWS, Datadog, mock) with a forbidden literal and a forbidden-by-resolution hostname, asserting refusal and zero persistence; a companion case proving the existing LocalStack-backed AWS/Datadog integration flows (`integration-config-durability.integration-spec.ts` and any other spec exercising these adapters against LocalStack/mock hosts) pass **unmodified** (SC-003).
- **Structural**: derive the guarded-field set from the real, production-composed `IntegrationRegistry` and assert every `type:'url'` field is covered; register a test-only adapter with its own `type:'url'` field and confirm it is covered with zero code change (SC-002); grep-based (or AST-based) assertion that exactly one address-classification implementation exists in the tree (SC-005).

## Rollback

Revert the guard call sites in `IntegrationsService.configure()`/`.healthCheck()` (two call-site removals); `libs/net-policy` can remain in place harmlessly (or the extraction can be reverted in the same change) since nothing else depends on it existing. No migration to roll back — this feature has none.
