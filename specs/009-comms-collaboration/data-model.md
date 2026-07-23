# Data Model: Comms Collaboration (009)

No new tables — event-sourced on the timeline; adapters hold their own creds (none real here).

## Projections / entities
- **StatusUpdateDraft**: `{ severity, impact, status, nextUpdate, text }` (from incident state).
- **OutboundMessage state** (fold): `{ messageId, version, channel, body, status: 'drafted'|'approved'|'sent'|'failed', approvedBy?, sentBy?, simulated?, result? }`.

## Events
| Event | When | Payload |
|-------|------|---------|
| `comms.message.drafted` | a draft message is created | `{ messageId, version, channel, body, kind }` |
| `comms.message.approved` | HUMAN approves a version | `{ messageId, version, approvedBy, at }` |
| `comms.message.sent` | gated send via adapter ok | `{ messageId, version, channel, simulated, sentBy, at }` |
| `comms.message.failed` | send error/timeout/rejected | `{ messageId, version, reason, sentBy, at }` |
| `comms.inbound` | external reply surfaced read-only | `{ author, text, channel, at }` |

## Gate (`canSend`)
Allowed ONLY if a human approval bound to the CURRENT version exists, not already sent, and an adapter
is registered. Reasons: not-approved | approver-not-human | version-mismatch | already-sent | no-adapter.

## Invariants
- INV-1 no send without human approval of current version. · INV-2 human-only approval. · INV-3
  at-most-once. · INV-4 no-adapter rejected. · INV-5 simulation-only (no real egress); inbound is
  read-only and triggers nothing.
