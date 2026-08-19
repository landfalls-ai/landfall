# Quickstart: Sentry Integration

Manual verification steps once implementation lands, mirroring the shape of every other adapter's
quickstart in this repo — no live Sentry account is available in this environment, so steps 1-3 are
executed against injected-fetch unit tests rather than a real Sentry org (an honest, recorded gap,
consistent with this repo's convention for provider integrations built without a live account).

## 1. Connect a Sentry integration (admin UI)

1. Sign in as an org admin, go to **Settings → Integrations**.
2. Click **Sentry**, fill in:
   - **Auth token** — a Sentry Internal Integration token or Organization Auth Token.
   - **Organization slug** — e.g. `acme-inc`.
   - **Default project slug** (optional) — e.g. `backend`.
   - **API base override** (optional) — only for self-hosted Sentry.
3. Submit. Expected: the form calls `verify()` synchronously; a valid token shows **Connected**
   within the same request; an invalid token or unknown org slug shows **Failed** with a detail
   message, and the connection is never left in a half-saved "configured" state.
4. Confirm the Sentry tile appears under the **Context sources** group on the Integrations page
   (via `integrationGroups.ts`'s existing `telemetry → context-source` mapping — no new frontend code
   should have been required for this).

**Automated equivalent**: `libs/integrations/test/sentry-adapter.spec.ts` — asserts `connected` on a
200 response and `failed` (with detail) on 401/404/500/network-error/missing-field, via an injected
`fetchImpl`.

## 2. Trigger an incident from a Sentry alert

1. Fetch the org's ingest token: `POST /o/{slug}/triggers/ingest-token` (existing endpoint, admin
   session).
2. POST a fixture Sentry issue-alert payload (see `contracts/sentry-incident-trigger.md`, Shape A) to
   `POST /triggers` with `Authorization: Bearer <ingest token>`.
3. Expected: `201 Created`; a new incident appears with `source: sentry`, a title derived from the
   issue, and (when the fixture carries a project slug) an entity resolved to that service.
4. Repeat with a Datadog/CloudWatch/Coralogix fixture and confirm each still resolves to its own
   source unchanged (SC-002 — zero regression).
5. Inspect the incident's severity provenance: it must read `sentry level=<level>`, never
   `cloudwatch state=ALARM`.

**Automated equivalent**: `apps/core-api/src/triggers/normalize-sentry.spec.ts`.

## 3. Read Sentry issues/events as the investigator agent

1. With a connected Sentry integration, open (or join) an incident's war room.
2. Ask the agent something that would plausibly need Sentry data (e.g. "what Sentry issues are open
   for the backend project right now?").
3. Expected: the agent's opening context / capability catalog lists `sentry` with its two operations,
   discovered the same way `datadog`/`cloudwatch` are — no Sentry-specific prompt or tool was added
   to make this work.
4. Confirm an org with **no** Sentry connection never lists `sentry` in its catalog.

**Automated equivalent**: `libs/signals/test/sentry.plugin.spec.ts` (raw-passthrough + captured-URL
assertions) plus the recommended structural test in `research.md` Decision 10 item 5 (a
`TenantCredentialResolver` built over an in-memory `ConfigStore` seeded with a `sentry` connection,
asserting it surfaces via `configuredConnections()`/`listFor()` with no agent-file change).

## 4. Docs site

1. `pnpm nx run docs:build` (vite build → SSR build → prerender → sitemap).
2. Confirm `/integrations/sentry` and `/triggering/sentry` render, are linked from `DocsIndex`'s card
   grid and the sidebar nav, and that `/architecture/integrations` includes Sentry in its summary
   table and lead paragraph.
