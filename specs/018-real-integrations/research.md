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
