# Quickstart: War-Room Context Frame

## Automated verification

```bash
# New library
pnpm nx test context-frame
pnpm nx typecheck context-frame

# Touched app
pnpm nx test core-api
pnpm nx typecheck core-api
pnpm nx test web   # presence live-update handler only

# Regression gate (SC-005) — run individually, not all at once (prior specs hit a V8/Testcontainers
# resource ceiling running many integration specs in one Jest process; see specs/112, specs/114)
pnpm exec jest --config apps/core-api/jest.integration.config.ts --runInBand -t 'edge-consolidation'
pnpm exec jest --config apps/core-api/jest.integration.config.ts --runInBand -t 'edge-context-enforcement'
pnpm exec jest --config apps/core-api/jest.integration.config.ts --runInBand -t 'edge-live-investigation'
pnpm exec jest --config apps/core-api/jest.integration.config.ts --runInBand -t 'edge-vetting-quorum'
pnpm exec jest --config apps/core-api/jest.integration.config.ts --runInBand -t 'admission'
pnpm exec jest --config apps/core-api/jest.integration.config.ts --runInBand -t 'attention'
pnpm exec jest --config apps/core-api/jest.integration.config.ts --runInBand -t 'incident-lifecycle'

pnpm typecheck
pnpm lint
```

## Manual verification (SC-002/SC-003/SC-004, end to end)

Steps 1-3 need only this repo (the new endpoint); step 4 needs the paired
`landfalls-ai/landfall-cli` follow-up PR (research.md D12) to have landed, and is recorded as
NOT verifiable from this repo alone until then.

1. **Brief in one call (SC-002).** With `pnpm dev:up` and `core-api` serving, open a real incident
   with a Datadog-shaped alert and at least one finding. `curl` (with a valid session/edge bearer
   token) `GET /o/:slug/incidents/:id/edge/context/frame`. Confirm the response's `incident.title`
   and `incident.severity` are non-null and `brief.established` or `brief.open` is non-empty —
   without any second request.
2. **Addressed message never buried (SC-003).** Post several `agent.widget.*`/`edge.query`-shaped
   events (or use a live diagnosis-agent run for real ones) followed by one `chat.message` naming a
   specific participant. `GET .../edge/context/delta?sinceVersion=<last-seen>` — confirm the chat
   message appears in `items` with `class: "addressed"`, and is never folded into `routineCount`,
   regardless of how many routine events preceded it.
3. **Live presence (SC-004).** Open the war room in a browser tab as a human. In a second
   tab/terminal, join as an edge agent (`landfall serve --link ...` against a local `core-api`, or
   simulate via `POST .../edge/join` + `POST .../edge/heartbeat`). Confirm the human's tab shows the
   new participant active WITHOUT a reload, within a few seconds (the `presence.updated` realtime
   event, not the 5s poll).
4. **CLI end-to-end (blocked on the follow-up PR).** Once `landfalls-ai/landfall-cli` has been
   updated to call the new endpoints (research.md D12), `landfall serve` + `join_war_room` on a
   real incident should return the rendered brief directly, and `get_updates`/the in-band piggyback
   should never bury a directed chat message. Record the result of this step in that PR's own
   quickstart, not here — this repo's tests do not exercise the CLI process.

## What "done" looks like for this feature alone

- `pnpm test && pnpm typecheck && pnpm lint` green.
- The seven integration specs listed above pass unmodified (SC-005).
- A structural test (research.md D9/D11) confirms `RoomStatePort` is the only Redis-presence
  touchpoint and that `visibleTo()`'s quarantine-then-admission order is unchanged.
- `docs/architecture/context-sharing-architecture.md`'s Phase 0 + Phase 1 success metrics (in its
  Appendix) are re-measurable against this endpoint on a Landfall-39-shaped incident once deployed
  to `dev`.
