# Quickstart — 106 URL SSRF Boundary

## 1. Build and check

```bash
pnpm install
pnpm nx run-many -t typecheck
pnpm nx run-many -t test
```

No migration, no new env var required for existing behavior (`INTEGRATIONS_ALLOW_INSECURE_URL` is
optional and defaults to the same behavior local dev already gets today via `NODE_ENV`).

## 2. Confirm a forbidden `configure` is refused, nothing persisted

```bash
curl -s -X POST localhost:3000/o/acme/integrations/aws/configure \
  -H 'Content-Type: application/json' -H "Cookie: $SESSION" \
  -d '{"config":{"authMode":"keys","region":"us-east-1","accessKeyId":"AKIA…",
        "secretAccessKey":"…","endpoint":"http://169.254.169.254/"}}'
```

Expected: `400` with body `{"statusCode":400,"error":"url_refused","field":"endpoint","reason":"link-local"}`.

```bash
curl -s localhost:3000/o/acme/integrations/aws/connections -H "Cookie: $SESSION"
```

Expected: unchanged from before the `configure` call above — nothing was written.

## 3. Confirm the same refusal on `health-check`, unsaved

```bash
curl -s -X POST localhost:3000/o/acme/integrations/datadog/health-check \
  -H 'Content-Type: application/json' -H "Cookie: $SESSION" \
  -d '{"config":{"apiKey":"x","apiBase":"https://127.0.0.1:8443"}}'
```

Expected: same `url_refused` shape, `field: "apiBase"`, `reason: "loopback"` — no request reaches
`127.0.0.1:8443`.

## 4. Confirm a real provider URL still proceeds

```bash
curl -s -X POST localhost:3000/o/acme/integrations/datadog/configure \
  -H 'Content-Type: application/json' -H "Cookie: $SESSION" \
  -d '{"config":{"apiKey":"<real key>","site":"datadoghq.com"}}'
```

Expected: unchanged from before this feature — either `201` (key valid) or the existing
provider-credential-failure string shape (never `url_refused`, since `apiBase` was left blank).

## 5. Confirm dev/CI against LocalStack/mock hosts still works

With `NODE_ENV` unset (or `development`/`test`) and `INTEGRATIONS_ALLOW_INSECURE_URL=true` set
(the existing LocalStack-pointed dev/CI config already sets the equivalent for tenant-idp; this
adds the integrations-specific counterpart). **Note (research.md R6):** `localhost`/loopback is
refused by address classification independent of scheme — the flag below must also route through
the dev-exemption classifier override (`devExemptAddressPolicy`), not merely permit `http://`, or
this step fails even with the flag set:

```bash
curl -s -X POST localhost:3000/o/acme/integrations/aws/health-check \
  -H 'Content-Type: application/json' -H "Cookie: $SESSION" \
  -d '{"config":{"authMode":"keys","region":"us-east-1","accessKeyId":"test",
        "secretAccessKey":"test","endpoint":"http://localhost:4566"}}'
```

Expected: proceeds to STS `GetCallerIdentity` against LocalStack exactly as before this feature —
`endpoint` is a loopback address, but the dev exemption permits `http://` + loopback in a non-production
build with the flag set.

## 6. Confirm the exemption is inert in a production build

Same request as step 5 with `NODE_ENV=production` (regardless of `INTEGRATIONS_ALLOW_INSECURE_URL`).

Expected: `400 url_refused, reason: "loopback"` (or `scheme_not_https` if `endpoint` used `https://127.0.0.1`)
— identical to step 2/3, proving the clamp holds regardless of the flag's value.

## 7. What to look for

| | expected |
|---|---|
| existing AWS/Datadog configurations pointed at real endpoints | validate unchanged (SC-004) |
| existing dev/CI Testcontainers suites against LocalStack/mock Datadog | pass unmodified (SC-004) |
| `grep -rn "classifyAddress\|resolveAndValidate" libs/ apps/` | exactly one implementation, in `libs/net-policy` (SC-005) |
| a `url_refused` response body | never contains a resolved IP address or a stack trace |
