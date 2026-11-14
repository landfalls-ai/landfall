# Landfall with the land family, locally

On this machine Landfall runs next to its sibling products: **Clickland** (observability on ClickHouse) and
**Landbright** (the identity provider). Landfall's core knows neither by name. It sends telemetry over OTLP, reaches
Clickland through its generic MCP and remote-source integrations, and signs an organization in through its generic
per-organization OIDC provider. Nothing here touches AWS: `dev` and `main` keep their own configuration.

| What | How | Where it is set |
|---|---|---|
| Traces, metrics and logs | OTLP/HTTP to Clickland's collector on `:4318` | `.env`: `OTEL_*` |
| A room reads Clickland | Clickland's read-only MCP tools as a signal source | `plugins/clickland` (a preset) |
| A room links to a Clickland view | `links[]` on the trigger payload, or an `external.view.linked` event | Clickland's side |
| Sign-in | The organization's OIDC provider is Landbright; Keycloak is off | `.env`: `TENANT_IDP_*`, `KEYCLOAK_URL=disabled` |

## Telemetry to Clickland

Clickland's collector listens on `http://127.0.0.1:4318`, the default `OTEL_EXPORTER_OTLP_ENDPOINT`, so traces and
metrics need nothing more. Logs are opt-in:

```bash
OTEL_LOGS_EXPORTER=otlp OTEL_RESOURCE_ATTRIBUTES=deployment.environment=local pnpm nx serve core-api
```

Every structured log line then also leaves as an OTel log record (body, severity, `log.context`, and the trace and
span id of the request that wrote it). Every signal's resource carries `service.name` and `service.namespace=landfall`.
Express middleware layers and Prisma's own serialization spans are not traced; request, handler, Prisma operation and
query spans are.

Check it in ClickHouse (`http://127.0.0.1:28123`, database `clickland`):

```sql
SELECT Timestamp, TraceId, SeverityText, Body
FROM otel_logs
WHERE ServiceName = 'core-api' AND ResourceAttributes['service.namespace'] = 'landfall' AND TraceId != ''
ORDER BY Timestamp DESC LIMIT 10
```

The `observability` compose profile (Collector, Tempo, Prometheus, Grafana) is still in
`deploy/docker/docker-compose.yml`, and AWS uses its config files. It listens on `:4318` too, so run it only when
Clickland is not running.

## Rooms read Clickland

See [plugins/clickland/README.md](../../plugins/clickland/README.md): a Clickland API key, an organization
administrator's Landfall token, and one command that connects the organization through the public API.

## Sign in through Landbright

Locally an organization signs in through Landbright (`http://localhost:4402/oidc`), with the same per-organization
OIDC support a customer uses for their own provider. Keycloak is off (`KEYCLOAK_URL=disabled`; its compose service is
behind the `keycloak` profile), as on `dev` in AWS.

### What Landbright registers for Landfall

One application, created in Landbright's console (Applications → Register application) or its admin API:

| Field | Value |
|---|---|
| Name | `Landfall (local)` |
| Client id | `landfall-local` |
| Redirect URIs | `http://localhost:3001/o/<slug>/auth/sso/callback`, one per organization that signs in through Landbright |
| Post-logout redirect URIs | none: Landfall does not call the provider's end-session endpoint |
| Grant types | `authorization_code` (Landfall keeps its own refresh tokens; `refresh_token` is harmless) |
| Scopes Landfall asks for | `openid email profile` |
| PKCE | S256, always sent |
| Client authentication | `client_secret_post` (Landfall's OIDC client default) |
| ID token | signed with an asymmetric key published in the JWKS; carries `email` and `email_verified: true` |

Landbright shows the client secret once. Keep it in a password manager or an untracked file; Landfall stores it in
its secrets backend and never echoes it.

### Configure an organization

The organization needs a plan with the `sso` entitlement (locally: `POST /o/<slug>/billing/subscription`
`{"planKey":"team"}`), and core-api the local settings in `.env.example`:

```bash
TENANT_IDP_ENABLED=true
TENANT_IDP_ALLOW_INSECURE=true          # plain http and a provider on localhost; ignored in production
PUBLIC_BASE_URL=http://localhost:3001   # the callback is core-api's
KEYCLOAK_URL=disabled
DOMAIN_CLAIM_DNS_SERVERS=127.0.0.1:15353
```

Then, as the organization's administrator (`$T` a session token, `$B=http://localhost:3001/o/<slug>`):

1. **Claim the users' domain.** Landfall links a Landbright identity to a Landfall account, or provisions one, only
   for an email domain the organization has proven it owns. Landbright's users are `@landbright.test`, which no public
   DNS holds, so a local DNS server answers for `test.`:

   ```bash
   curl -s -XPOST -H "Authorization: Bearer $T" -H 'content-type: application/json' $B/domains -d '{"domain":"landbright.test"}'
   # → recordName _landfall-verification.landbright.test, recordValue landfall-domain-verification=…
   cp deploy/docker/local-dns/zones/db.test.example deploy/docker/local-dns/zones/db.test   # ignored by git
   # put the recordValue in db.test, then:
   docker compose -f deploy/docker/docker-compose.yml --profile local-dns up -d local-dns
   curl -s -XPOST -H "Authorization: Bearer $T" $B/domains/landbright.test/verify     # → status verified
   ```

2. **Point the organization at Landbright.** Landfall fetches discovery and the key set and checks the issuer before
   it saves anything:

   ```bash
   curl -s -XPUT -H "Authorization: Bearer $T" -H 'content-type: application/json' $B/identity-provider -d '{
     "displayName": "Landbright", "issuer": "http://localhost:4402/oidc",
     "clientId": "landfall-local", "clientSecret": "<from Landbright>", "scopes": ["openid","email","profile"] }'
   ```

3. **Test, then activate.** `POST $B/identity-provider/test` returns a `redirectUrl`; open it in the browser and sign
   in at Landbright as the administrator. Landfall matches the Landbright identity to the administrator's account by
   email, so the administrator's Landfall account must use an address at the claimed domain (for example Landbright's
   own `admin@landbright.test`), and Landbright must assert it verified. Then `POST $B/identity-provider/activate`
   (the same administrator).

4. **Make it the only way in.** `PATCH $B/sso-policy` with `{"ssoRequired": true}`; to let new Landbright users in
   without an invitation, also `"jitProvisioningEnabled": true` and a `defaultRoleId`.

Landfall's sign-in then sends the organization's members to Landbright (`GET /o/<slug>/auth/methods` answers `sso`).
