# Contract: Escalation Timer

**Revision note (2026-08-19)**: added the standing-approval endpoints (formerly deferred to a
sibling story #211 that never separately existed — spec.md User Story 4). Corrected the audit claim
("old value, new value" is not actually captured — research.md R10). Corrected both internal port
shapes to match what's actually shipped/real (`EscalationChainSource`/`EscalationOutcome` per
`libs/oncall/src/types.ts`; the real `#212` contract at `specs/058-pd-schedules-escalation/contracts/pagerduty-adapter-reads.md`).
Added the send-path contract (draft → approve → send, research.md R9) that the original document
was silent on.

## Admin config endpoints (`apps/core-api/src/oncall/escalation-config.controller.ts`)

Mirrors the shape of `apps/core-api/src/oncall/oncall-egress.controller.ts` (admin-only,
`SessionAuthGuard` + `PoliciesGuard` + `RequirePermission('admin', ...)`, audited automatically by
the global `AuditInterceptor` on the state-changing route).

### `GET /o/:slug/oncall/escalation-config`

- Guard: `RequirePermission('member', ...)` — any org member may read.
```jsonc
// 200 OK
{
  "timeoutMinutes": 5,
  "fallbackResponders": [
    { "responderId": "r_123", "displayName": "Jordan Ellis", "email": "jordan@example.com" }
  ]
}
```
If the underlying `organizations` columns are NULL (org never configured this), the response
reflects the documented default (`timeoutMinutes: 5`, `fallbackResponders: []`) rather than a 404
(FR-001).

### `PUT /o/:slug/oncall/escalation-config`

- Guard: `RequirePermission('admin', ...)` (FR-018 — reused here for config too, since an approval
  is meaningless if a non-admin can silently change what it covers).
```jsonc
// Request
{
  "timeoutMinutes": 3,
  "fallbackResponders": [
    { "responderId": "r_123", "displayName": "Jordan Ellis", "email": "jordan@example.com" },
    { "responderId": "r_456", "displayName": "Sam Okafor", "email": "sam@example.com" }
  ]
}
```
- `timeoutMinutes <= 0` or non-integer → `400`.
- Any `fallbackResponders` entry missing `responderId` or `displayName` → `400`.
- Success → `200` with the saved shape (same as GET), **plus** `"approvalStatus": "invalidated" | "unchanged"` — since a config edit that actually changes content auto-invalidates any existing standing approval (FR-016), the admin UI can prompt for re-approval without a second round-trip.
- Audited automatically (state-changing method) — actor + URL + tenant + outcome, per the global interceptor. **Correction (2026-08-19)**: the interceptor does NOT capture "old value, new value" — it never reads a request body (`audit.interceptor.ts:209-226`). The saved config's version is recoverable from the approval row's `policyVersion` history instead, not from the audit log.

## Standing escalation-policy approval (`apps/core-api/src/oncall/escalation-approval.controller.ts`, NEW 2026-08-19)

Formerly deferred to sibling story #211 (spec.md, no longer deferred — see revision note there).
Same guard stack as above.

### `GET /o/:slug/oncall/escalation-approval`

- Guard: `RequirePermission('member', ...)` (FR-020 — read-only, any permitted role).
```jsonc
// 200 OK, valid
{ "valid": true, "version": "v1a2b3c4d", "approvedByUserId": "...", "approvedByName": "Priya Shah", "approvedAt": "2026-08-19T12:00:00Z",
  "history": [ { "action": "granted", "policyVersion": "v1a2b3c4d", "actorName": "Priya Shah", "at": "2026-08-19T12:00:00Z" } ] }
// 200 OK, invalid
{ "valid": false, "reason": "no-approval", "history": [] }
```

### `POST /o/:slug/oncall/escalation-approval`

- Guard: `RequirePermission('admin', ...)` (FR-015/FR-018).
- Body: none required — grants approval for the CURRENT config as read server-side at request time
  (never a client-supplied version, preventing a stale-body TOCTOU — data-model.md's validation rules).
- Response `201`: the new `StandingApprovalStatus` (`valid: true`).
- `actorName` is resolved server-side against `prisma.user` (`displayName?.trim() || email`), never
  trusted from the client and never left as a raw email when a display name IS available — mirrors
  `IncidentsService.appendEvent`'s existing resolution (`incidents.service.ts:260-263`).

### `DELETE /o/:slug/oncall/escalation-approval`

- Guard: same as `POST` (FR-017/FR-018).
- Response `200`: the new `StandingApprovalStatus` (`valid: false, reason: 'approval-revoked'`).
- Idempotent: revoking when already revoked/absent is a `200` no-op, not an error (matches
  `oncall-egress`'s toggle-idempotency posture).

## Internal port: standing-approval read (CORRECTED 2026-08-19 — implemented directly, not consumed from an external story)

```ts
interface StandingApprovalPort {
  /** Does org `tenantId` currently have a valid standing approval for its escalation
   * configuration, and if so, what version? Backed by EscalationApprovalService, this
   * feature's own code (research.md R5/R7) — not an external port from another story. */
  getValidApproval(tenantId: string): Promise<{ version: string } | null>;
}
```

## Internal port: PagerDuty escalation-policy read (contract CORRECTED 2026-08-19 — matches the real #212 spec)

Documented here so #212's (`specs/058-pd-schedules-escalation/`) plan and this feature's plan agree
on the boundary (research.md R6). This feature treats the output as opaque, already-normalized data
— no PagerDuty API shape leaks into `libs/oncall`. **The interface below is #212's REAL, already-spec'd
contract (`contracts/pagerduty-adapter-reads.md`), not an invented shape** — the original version of
this document invented a different, non-matching port and is corrected here:

```ts
async readEscalationPolicy(
  config: IntegrationConfigValues,
  q: { policyId: string },
  ctx: VerifyContext,
): Promise<{ policyRef: string; levels: EscalationLevel[] }>   // EscalationLevel from @landfall/oncall
// Throws on a genuine transport/HTTP failure or missing credential (caller must catch).
// Returns { policyRef, levels: [] } — never throws — for a policy that resolves to zero
// usable responders.
```

This feature's sweep calls it, catches any throw, and records the honest "lookup failed" outcome at
its own boundary (FR-014) — `EscalationOutcome` has no `'lookup-failed'` variant of its own
(research.md R6).

## Send-path contract (NEW 2026-08-19 — research.md R9)

The sweep's send path for a `next-level` outcome, in order:

1. `escalationIdempotencyKey(incidentId, responderId, resolutionSeq, level)` — check the timeline
   for an existing draft with this key; if present, stop (at-most-once, FR-008).
2. `CommsService.draft({ kind: 'page', ... }, { idempotencyKey })` — appends `comms.message.drafted`.
   The explicit `idempotencyKey` here OVERRIDES whatever `buildPagingNotification` would default to
   — passing its default key through would collide a level-1 escalation with the original page.
3. `CommsService.approve(messageId, approvedBy: <the standing approval's granting admin's userId>)`
   — this is what makes `canSend`'s `approvedByHuman` check pass (the approval event's `actorType`
   defaults to `'human'` unless explicitly marked `'system'` — `IncidentsService.appendEvent`).
4. `CommsService.send(messageId)` — actually delivers it. On a `canSend` refusal (should not happen
   given steps 1-3, but defensively checked), the refusal reason is recorded on the timeline rather
   than silently swallowed.
5. Append the extended `oncall.escalation.paged` event (data-model.md) with `resolutionSeq`,
   `escalationLevel`, `chainRef`, `standingApprovalVersion`.

Steps 1-5 all happen only after the standing-approval check (FR-007) passes — an org with no valid
approval never reaches step 1; instead `escalationRefusedEvent` (data-model.md) is appended and the
sweep moves to the next incident.

## Timeline event contracts

See `data-model.md` for the full payload shapes of:
- `oncall.escalation.paged` (existing, payload FIXED to include `resolutionSeq` — research.md R8)
- `oncall.escalation.exhausted` (existing, already correct)
- `oncall.escalation.refused` (NEW, 2026-08-19)
- The `escalationLevel` / `chainRef` / `standingApprovalVersion` additive fields on the existing `comms.message.*` page draft/approve/send events

All additive-only — no existing event payload shape loses or changes a field, so every existing
consumer (room feed rendering, postmortem projection, the MCP brief) continues to work unmodified.
**Exception, named explicitly (2026-08-19)**: the room feed renderer itself needs new render-case
entries for the three `oncall.escalation.*` types (FR-011b, research.md R13) — "continues to work
unmodified" describes the event *shape*, not the frontend's current handling of it, which today
falls through to an unrendered generic case for every `oncall.*` type.

## No public/external contract

This feature adds no externally-reachable webhook or third-party-facing surface — its only new HTTP
surface is the admin config + approval endpoints above, gated the same way every other admin on-call
setting already is. It consumes the existing, already-documented PagerDuty connector only, so the
v1.2.0 four-part integration-requirements gate (docs page, dynamic agent access, incident-triggering,
architecture page) does not apply (research.md, consistent with the sibling
`20260819-121251-oncall-escalation-loop` spec's own R9 finding).
