# Contracts: On-Call Escalation Loop

All new HTTP endpoints live under `/o/:slug/oncall/...`, matching `oncall-egress.controller.ts`'s
existing path shape (required for `AuditInterceptor` tenant attribution — research.md R6).

## Escalation configuration

### `GET /o/:slug/oncall/escalation-config`

- **Guards**: `SessionAuthGuard`, `PoliciesGuard`; `RequirePermission('member', { objectType: 'organization', param: 'slug' })` — any org member may read (mirrors `oncall.controller.ts`).
- **Response 200**:
  ```json
  { "timeoutMinutes": 5, "fallbackResponders": [{ "responderId": "u1", "displayName": "Priya", "email": "priya@example.com" }] }
  ```
  Defaults applied server-side when the underlying columns are NULL (FR-016/FR-017) — never a raw `null` in the response.
- Not audited (GET is outside `AuditInterceptor`'s state-changing method set — correct, per research.md R6).

### `PUT /o/:slug/oncall/escalation-config`

- **Guards**: `SessionAuthGuard`, `PoliciesGuard`; `RequirePermission('admin', { objectType: 'organization', param: 'slug' })` (FR-019).
- **Body**: `{ "timeoutMinutes": number, "fallbackResponders": [{ "responderId": string, "displayName": string, "email"?: string }] }`
- **Validation** (400 on failure, named field errors): `timeoutMinutes` a positive integer; every fallback entry has non-empty `responderId` + `displayName`.
- **Response 200**: the updated config, same shape as GET.
- **Side effect**: because the approval (below) is version-bound to this exact config, a successful `PUT` that changes the config's content invalidates any existing standing approval — the response includes `"approvalStatus": "invalidated"` when this happens, `"unchanged"` otherwise, so the admin UI can prompt for re-approval without a second round-trip.
- Audited automatically (`PUT` is state-changing) — actor + URL + tenant + outcome recorded; the row itself is not (research.md R6), which is why the config's own updated-by is NOT tracked by this endpoint (out of scope — only the approval tracks who/when, per FR-001).

## Standing escalation-policy approval

### `GET /o/:slug/oncall/escalation-approval`

- **Guards**: `SessionAuthGuard`, `PoliciesGuard`; `RequirePermission('member', ...)` (FR-006 — read-only, any permitted role).
- **Response 200** (`StandingApprovalStatus`, data-model.md §3):
  ```json
  { "valid": true, "version": "v1a2b3c4d", "approvedByUserId": "...", "approvedByName": "Priya Shah", "approvedAt": "2026-08-19T12:00:00Z" }
  ```
  or
  ```json
  { "valid": false, "reason": "no-approval" }
  ```
- Also includes `"history": [...]` — the append-only grant/revoke rows (FR-006's "and its history"), each `{ action, policyVersion, actorName, at }`.

### `POST /o/:slug/oncall/escalation-approval`

- **Guards**: `SessionAuthGuard`, `PoliciesGuard`; `RequirePermission('admin', ...)` (FR-001/FR-004).
- **Body**: none required — grants approval for the CURRENT config as read at request time (prevents a stale-body TOCTOU: the version is always computed server-side from the live config, never accepted from the client).
- **Response 201**: the new `StandingApprovalStatus` (now `valid: true`).
- Audited automatically; row itself carries `actorUserId` + server-resolved `actorName` (never trusting a client-supplied display name — research.md R10) + the computed `policyVersion`.

### `DELETE /o/:slug/oncall/escalation-approval`

- **Guards**: same as `POST` (FR-003/FR-004).
- **Response 200**: the new `StandingApprovalStatus` (now `valid: false, reason: 'approval-revoked'`).
- Idempotent: revoking when already revoked/absent is a 200 no-op, not an error (matches `oncall-egress`'s toggle-idempotency posture).

## Sweep-internal contract (not HTTP — the seam `EscalationSweepService` composes)

```ts
// Per open-incident-tenant, per incident, per sweep tick:
const config = await escalationConfigService.get(tenantId);           // EscalationConfig (data-model §3)
const approval = await escalationApprovalService.getStatus(tenantId); // StandingApprovalStatus (data-model §3)
const timeline = await onCallService.timeline(slug, incidentId);
const resolution = projectRoster(timeline);                            // existing, oncall.service.ts
const presence = presenceFromTimeline(timeline);                       // existing, oncall-presence.ts
const acked = /* round-scoped ack set, existing pattern, oncall.service.ts:197-207 */;
const joinStates = joinStates(resolution.responders, presence, acked); // existing, join-state.ts

for (const responder of resolution.responders) {
  const join = joinStates.find(j => j.responderId === responder.responderId)?.join ?? 'not-joined';
  const pagedAt = /* this responder's page-draft `at`, from the timeline */;
  if (!isOutstandingPastTimeout(join, pagedAt, config.timeoutMinutes, now)) continue; // data-model §4

  if (!approval.valid) {
    appendEvent(escalationRefusedEvent(resolution.lookupSeq, approval.reason, now)); // data-model §6, FR-009
    continue; // NEVER treated as chain-exhausted (FR-009)
  }

  const chain = buildEscalationChain({ orgFallback: config.fallbackResponders /* widened, R4 */ }); // existing
  const step = resolveNextEscalation(chain, roundScopedEvents(timeline, resolution.lookupSeq));      // existing, FIXED per R11.2

  switch (step.outcome) {
    case 'next-level': {
      const key = escalationIdempotencyKey(incidentId, responder.responderId, resolution.lookupSeq, step.level); // existing
      if (alreadyDrafted(timeline, key)) break; // at-most-once, existing pattern (R3)
      await commsService.draft(/* ...via the existing feature-009 path... */, { idempotencyKey: key });
      appendEvent(escalationPagedEvent(resolution.lookupSeq, step.level, ..., now)); // FIXED per R11.2
      break;
    }
    case 'chain-exhausted': {
      if (alreadyExhausted(timeline, resolution.lookupSeq)) break; // FR-015, at-most-once
      appendEvent(escalationExhaustedEvent(resolution.lookupSeq, step.attemptedLevels, step.chainSource, step.policyRef, now)); // existing
      break;
    }
    case 'no-chain':
      // honest no-op per FR-018 — nothing appended beyond what a human reading the room already sees via config
      break;
  }
}
```

## Out of scope for this contract

- Any new endpoint under `/o/:slug/oncall/escalation-policy` sourced from PagerDuty directly — that
  read surface is issue #193's, not this feature's (research.md R9). `buildEscalationChain`'s
  `policyLevels` input stays `undefined` until #193 lands; no contract change is needed when it does
  (research.md R4/R9).
- Any new frontend page/component. The admin actions above are API-only in this feature, consistent
  with `oncall-egress`'s own precedent of shipping API-only and letting a settings UI follow later
  if/when demanded.
