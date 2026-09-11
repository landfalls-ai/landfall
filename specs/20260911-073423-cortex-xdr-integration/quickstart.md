# Quickstart: Palo Alto Cortex XDR integration

## Prerequisites

- A Cortex XDR tenant with admin access to Settings → Configurations → Integrations → API Keys.
- A Landfall organization admin session.

## 1. Generate a Standard API key in Cortex XDR

1. Cortex XDR → Settings → Configurations → Integrations → API Keys → New Key.
2. Choose **Standard** (not Advanced — Advanced is not yet supported, see spec.md
   Assumptions).
3. Scope the key to the narrowest role that can read alerts/incidents (a low-privilege,
   read-focused role — never an admin-scoped key).
4. Copy the **API Key** and the **API Key ID** shown next to it — both are shown once.
5. Note your tenant's API base URL (the full origin, e.g.
   `https://api-<tenant>.xdr.us.paloaltonetworks.com` — shown alongside the key, or derivable
   from your Cortex XDR console URL).

## 2. Connect it in Landfall

1. Settings → Integrations → Cortex XDR.
2. Paste the API key, API key ID, and tenant API base URL (the full
   `https://api-<tenant>...` origin — not just the hostname). Leave API key type as
   **Standard**.
3. Click "Test connection" — Landfall calls `incidents/get_incidents` with a 1-row bound and
   reports Connected / a specific rejection reason (invalid key, under-scoped key, or
   unreachable host).
4. Save.

## 3. Point Cortex XDR's webhook at Landfall (optional — enables auto-incident-opening)

Cortex XDR signs its own webhook deliveries, so this uses Landfall's `hmac-sha256` trigger
auth mode — the same mechanism PagerDuty/GitHub webhooks use — not the shared ingest token.

1. In Landfall: Settings → Integrations → Cortex XDR → paste any secret value of your choosing
   into the "Webhook signing secret" field (matching PagerDuty's own `webhookSecret` field
   shape — Landfall does not generate this one for you, since Cortex XDR needs the SAME value
   configured on its own side to sign with).
2. Cortex XDR → Settings → Configurations → Integrations → External Applications → Add
   Application → Webhook.
3. URL: `https://<your-landfall-host>/triggers/cortex-xdr/<your-org-slug>` (its own dedicated,
   signed route — not the shared `/triggers` bearer-token endpoint every other source uses).
4. Paste the SAME secret value from step 1 into Cortex XDR's signing-secret field so it signs
   outgoing deliveries with `X-XDR-HMAC-SHA256` using that shared secret.
5. Save. The next incident/alert notification opens or attaches a Landfall incident,
   auto-suggested `category: security`.

## 4. Verify the read plugin from an investigation

Once connected, ask the investigator agent (in any war room) something like "what does Cortex
XDR say about this host" — the agent discovers `cortex-xdr`'s `listAlerts`/`listIncidents`/
`getIncidentExtraData` operations automatically through the signal catalog; no separate
enablement step.

## Local development (no real Cortex XDR credentials)

Per constitution item 5 (local runnability): a local mock Cortex XDR HTTP fixture server
(mirroring how other telemetry-source local harnesses are seeded, e.g.
`libs/diagnosis-agent/local-harness/`) should return the documented incident/alert JSON shape
from data-model.md so `listAlerts`/`listIncidents`/`getIncidentExtraData` and the
`cortex-xdr` trigger webhook are exercisable offline. Seeding this fixture from a real captured
response is an owed follow-up (see plan.md Deferred Work) — until a real capture exists, the
fixture is built from the documented/community-corroborated shape in research.md Decision 4/5,
which constitution v1.4.0 explicitly permits ("acceptable only when no real account access
exists to capture from" — here real access DOES exist via the operator, so the fixture should
be upgraded to a real capture before this item is considered fully closed, not left on the
documented-shape fallback indefinitely).

## Verifying against the real account (owed, tracked in plan.md)

Run `verify()` and at least one `listIncidents`/`listAlerts` call against the operator's real
Cortex XDR tenant during implementation, and capture one real webhook delivery to confirm
research.md Decision 4's field set. Neither is done as part of this planning pass.
