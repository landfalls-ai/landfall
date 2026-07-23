# Quickstart: Multi-Source Triggers (011)
## Unit (the gate)
`pnpm nx run triggers:test` — 3 providers normalize to a canonical trigger; unknown rejected; similarity
ranks same-entity/signal first + empty when none; page draft has entity+severity+join link.
## In the app
`POST /o/:slug/triggers/datadog/normalize` with a Datadog alert → canonical trigger; `GET
/o/:slug/incidents/:id/similar` → ranked past incidents; paging reuses the Comms panel (approval-gated,
simulated). Real PagerDuty/Opsgenie adapters are a human-creds-gated follow-up.
