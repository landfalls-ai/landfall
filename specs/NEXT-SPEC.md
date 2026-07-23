# Next spec (seed for /speckit-specify) — 019 org-dashboard-ux

018 real-integrations is COMPLETE (framework + 10 providers + config persistence). Next roadmap entry
is **019 org-dashboard-ux** — full brief: `specs/019-org-dashboard-ux/BRIEF.md`.

A fully-functional **organization dashboard** + reorganized onboarding, following the design already in
the project (`Landfall demo build and fixes/` + `DESIGN_PROMPT.md`). On login the user lands in a
one-stop-shop org home: explore test incidents / war rooms, see **MTTR / MTTA** + war-room metrics, and
an **Integrations tab** (embeds the 018 Integrations surface). **Light + dark theme, defaulting from the
OS.** Decompose: (019a) dashboard shell + routing + theme (OS-inherited light/dark), (019b) metrics
projections (MTTR/MTTA + war-room counts from the event-sourced timeline — read-only projections, no new
write paths), (019c) incidents/war-rooms explorer with test data, (019d) Integrations tab wiring +
per-integration health re-check + staleness surfacing (Azure/GCP secrets expire — see 018h/018i notes).

Guardrails unchanged: read-only projections over the event store; tenant-scoped; no telemetry
normalization; the autopilot enters no real creds.

## Tracked follow-up carried out of 018 (fold into 019d or its own increment)
**Durable VAULT-backed ConfigStore.** The shipped `InMemoryConfigStore` is dev/test only — integration
config is lost on restart. Implement a durable `ConfigStore` (same port) that persists **non-secrets**
to Postgres (tenant-scoped, RLS) and routes **secret VALUES to the External Secrets / Vault path
(feature 010)** — never a plaintext DB column, never a ConfigMap. Secret keys (names only) stay in the
listing; values are fetched server-side at verify()/use time. This is the last piece to make configured
integrations production-durable.
