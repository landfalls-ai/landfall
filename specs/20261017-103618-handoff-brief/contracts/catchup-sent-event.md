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
| `channel` | any | System line: "Resolve summary posted to the incident channel" plus the outcome wording above |

## Comms trail

For sends, the standard `comms.message.drafted` (kind `catch-up-handoff` or `catch-up-resolve`, carrying `triggerKey`), then `comms.message.approved` (author `oncall-service`, `exception: 'catch-up-brief'`), then `comms.message.sent` or `comms.message.failed`.
