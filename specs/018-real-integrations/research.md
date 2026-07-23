# Research: Real Integrations — provider API notes (018c)

Per-provider API investigation, done BEFORE implementing each adapter (auth model, the cheap
authenticated "verify" call used by the health check, and rate-limit notes). Endpoints below are the
stable, long-documented public APIs; confirm against the provider's live docs before enabling in prod.

## Slack (chat)
- **Auth**: a Slack app **Bot User OAuth token** (`xoxb-…`) with `chat:write` (for posting), passed as
  `Authorization: Bearer <token>`. (Incoming webhooks are an alternative for post-only, but a bot token
  gives a real verify.)
- **Verify (health check)**: `POST https://slack.com/api/auth.test` with the bearer token → JSON
  `{ ok: true, team, user, … }` on success, `{ ok: false, error }` on failure. Cheap + canonical.
- **Rate limits**: Web API is tiered; `auth.test` is tolerant. Config: `botToken` (secret), optional
  `defaultChannel`.

## PagerDuty (paging)
- **Auth**: a **REST API token** passed as `Authorization: Token token=<token>` with
  `Accept: application/vnd.pagerduty+json;version=2`. (The Events API v2 uses a routing key for
  triggering, not verification — so the REST token is used for the health check.)
- **Verify (health check)**: `GET https://api.pagerduty.com/abilities` → 200 with `{ abilities: [...] }`
  on a valid token; 401 on a bad token. Cheap authed read. Config: `apiToken` (secret).
- **Rate limits**: REST API ~standard; a single abilities call per health check is negligible.

## Guardrail
verify() calls the REAL provider API — but ONLY with the USER's config supplied at request time (wizard/
health-check). The autopilot never holds real tokens or calls these APIs; unit tests inject a fake fetch
returning fixture responses. Next providers (Opsgenie, Teams, Telegram, Datadog, Coralogix, GCP, Azure)
get the same note-then-implement treatment.

## Opsgenie (paging) — 018d
- **Auth**: API key (GenieKey), header `Authorization: GenieKey <apiKey>`. EU accounts use
  `api.eu.opsgenie.com`.
- **Verify**: `GET https://api.opsgenie.com/v2/account` → 200 with account data on a valid key.
- Config: `apiKey` (secret), optional `region` (`us`|`eu`).

## Microsoft Teams (chat) — 018d
- **Auth/transport**: an **Incoming Webhook URL** (per channel; the URL itself is the credential). Full
  Graph API needs OAuth (a later option).
- **Verify**: `POST <webhookUrl>` with a minimal card `{ text: "Landfall connected ✓" }` → 200. NOTE:
  this posts a VISIBLE test message to the channel (webhooks have no read/ping endpoint).
- Config: `webhookUrl` (secret).

## Telegram (chat) — 018d
- **Auth**: bot token from BotFather.
- **Verify**: `GET https://api.telegram.org/bot<token>/getMe` → `{ ok: true, result: { username } }`.
  No side effect.
- Config: `botToken` (secret), optional `chatId` (default target chat).

## Datadog (telemetry) — 018e
- **Auth**: API key (header `DD-API-KEY`) + optional App key (`DD-APPLICATION-KEY`, needed for reads).
  **Site-specific host** (US1 `api.datadoghq.com`, EU `api.datadoghq.eu`, US3/US5/AP1, gov).
- **Verify**: `GET https://<site-host>/api/v1/validate` with `DD-API-KEY` → 200 `{ valid: true }`. Cheap,
  API-key-only (no app key required to validate).
- Config: `apiKey` (secret, required), `appKey` (secret, optional — for metric/log reads), `site`
  (select: datadoghq.com, datadoghq.eu, us3.datadoghq.com, us5.datadoghq.com, ap1.datadoghq.com, ddog-gov.com).

## Coralogix / Google Cloud / Azure — DEFERRED (need dedicated research)
- **Coralogix**: regional API domains (eu2/us1/…) + a Bearer API key; no single well-documented "ping" —
  an auth probe against the DataPrime/query API is the likely verify. Needs a real research pass.
- **Google Cloud (Monitoring/Logging)**: service-account JSON / OAuth2 — not a simple token; needs an
  OAuth/token-exchange flow + Cloud Monitoring `projects.timeSeries` scope. Dedicated research + likely a
  provider SDK.
- **Azure Monitor**: service principal (client id/secret/tenant) → AAD token → Monitor API. OAuth flow;
  dedicated research. These 3 are their own increments (research note first), not guessed here.
