# Quickstart — 046 Per-Tenant Signal Integrations

## 1. Build and check

```bash
pnpm install
pnpm nx run persistence:db:generate      # after the 0022 schema change
pnpm nx run-many -t typecheck            # covers test files
pnpm nx run-many -t test
```

## 2. Apply the migration (local only)

```bash
pnpm dev:up
pnpm nx run persistence:db:migrate
```

**Do not run this against the live `dev` database.** `0022` is additive (two nullable/defaulted
columns and a widened unique index) and backfills in place, but it is still an unreleased migration.

## 3. Configure an AWS connection

```bash
curl -X POST localhost:3000/o/acme/integrations/aws/connections \
  -H 'Content-Type: application/json' -H "Cookie: $SESSION" \
  -d '{"label":"production","config":{
        "authMode":"keys","region":"us-east-1",
        "accessKeyId":"AKIA…","secretAccessKey":"…"}}'
```

The credentials are verified against STS **before** anything is persisted (FR-027). A key that
cannot authenticate comes back `400` with AWS's own message, and nothing is written — not the row,
not the secret.

Assumed-role form:

```json
{"authMode":"role","region":"us-east-1",
 "roleArn":"arn:aws:iam::111122223333:role/LandfallRead","externalId":"…"}
```

Second account:

```bash
curl -X POST …/integrations/aws/connections -d '{"label":"staging","config":{…}}'
```

Now `GET /o/acme/plugins` still lists `cloudwatch`, but a read that does not name a connection is
refused as `ambiguous` (FR-023). Name one:

```bash
curl -X POST …/incidents/$ID/plugins/cloudwatch/invoke \
  -d '{"operation":"describeLogGroups","params":{},"connectionId":"<id>"}'
```

## 4. What to look for

| | expected |
|---|---|
| org with **no** AWS connection | `cloudwatch` absent from `GET /o/:slug/plugins`; the agent is never told it exists (FR-033/SC-018) |
| two orgs, two endpoints | each read leaves for its own endpoint — asserted in `tenant-isolation.integration-spec.ts` at the SDK request handler, not by reading config back |
| rotate a key | the next read after ≤60s uses it (FR-010/FR-011) |
| delete a connection a widget names | the widget reports it plainly and reads nothing; it is **not** repointed (FR-039/SC-024) |
| database dump | contains no credential material at all (SC-016, by construction) |

## 5. What a human must still do

Recorded plainly rather than silently left:

1. **Provision `WIDGET_TOKEN_SECRET`** in each environment's SSM parameter set. Absent, the
   widget-data module refuses to construct outside tests — it does not fall back to a default.
2. **Apply `0022` to `dev`** via the normal deploy path. Not done here by instruction.
3. **Re-point the `dev` demo sandbox.** `DEMO_AWS_*` env names are unchanged, so no `deploy/` edit is
   needed — but confirm `FIRST_RUN_DEMO_ENABLED=true` if the seeded connection is wanted.
4. **Decide the fate of the `landfall` organization.** FR-018 is explicit: **no backfill.** The one
   organization that exists today has no AWS connection after this ships and will not be offered AWS
   as a capability until an administrator configures one. That is the intended behaviour, and it is
   safe only while the product is pre-customer — the spec says so and says to revisit it if that
   stops being true.

## 6. Deliberately not implemented

See `tasks.md` for the checked/unchecked state. In short: the React widget chrome that paints the
resolved connection label (FR-042b) is left to the concurrent `apps/web` lane — the API contract
carries it, the pixels do not exist yet.
