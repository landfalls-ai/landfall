# Contract: Comms Collaboration (009)

Base `@Controller('o/:slug/incidents/:incidentId/comms')`, `SessionAuthGuard + PoliciesGuard member`.
Approver/sender human = req.user.sub (an agent has no session → cannot approve/send).

- `GET /comms/status-update` → `200 StatusUpdateDraft` (projected).
- `POST /comms/messages` `{ channel, body?, kind?, milestone? }` → `201 { messageId, version, status:'drafted' }`.
- `POST /comms/messages/:id/approve` `{ version }` → `202 { status:'approved' }` (human, version-bound).
- `POST /comms/messages/:id/send` → `202 { status:'sent'|'failed'|'rejected', simulated?, reason? }` (gated).
- `POST /comms/inbound` `{ author, text, channel }` → `202` (appends read-only `comms.inbound`).
- `GET /comms/messages` → `{ items: OutboundMessage[] }`.

Verified by the lib spec (INV-1..5). Simulation adapter only — no real external send in this feature.
