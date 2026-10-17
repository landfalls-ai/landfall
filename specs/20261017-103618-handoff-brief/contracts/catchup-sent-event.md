# Contract: `catchup.sent` timeline event

- **Writer**: `CatchUpService` only, through `IncidentsService.appendSystemEvent(..., 'oncall-service')`.
- **Server-only**: listed in `SERVER_ONLY_EVENT_TYPES`. `POST /o/:slug/incidents/:id/events` with this type is refused for every principal.
- **Payload**: see data-model.md.

## Room rendering (`messageRenderers.tsx`)

| `destination.kind` | `outcome` | Rendered as |
|---|---|---|
| `room` | (none) | A "Resolved: catch-up" card (or "Resolved again: catch-up" when `reResolution`) with the Known, Tried and "Still open at resolution" sections from `view` |
| `responder` | `delivered` | System line: "Handoff brief sent to <name> via <channel>." |
| `responder` | `simulated` | System line: "Handoff brief for <name> sent in simulation (real messaging is off)." |
| `responder` | `unreachable` | System line: "Handoff brief could not be delivered to <name>: no reachable channel." |
| `responder` | `failed` | System line: "Handoff brief to <name> failed: <reason>." |
| `responder` | `skipped-synthetic` | System line: "Practice room: handoff brief not sent outside Landfall." |
| `responder` | `skipped` | System line: "Handoff brief for <name> not sent: <reason>." The reason in words: `same-person` → "the same responder continues", `resolved` → "the incident is already resolved", `auto-send-off` → "automatic sending is off", `responder-not-found` → "the responder was not on the last schedule read". |
| `channel` | any | System line: "Resolve summary posted to the incident channel" plus the outcome wording above |

## Comms trail

For sends, the standard trail is:
1. `comms.message.drafted`: kind `catch-up-handoff` or `catch-up-resolve`, with `idempotencyKey = <triggerKey>:<destination.kind>`.
2. `comms.message.approved`: `actorType: 'system'`, actor `oncall-service`, `rule: 'catch-up-brief'`.
3. `comms.message.sent` or `comms.message.failed`.

`canSend` accepts a system approval only with `rule === 'catch-up-brief'`, and never for a paging channel.
