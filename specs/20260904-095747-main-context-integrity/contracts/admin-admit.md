# Contract: Admin admit and its setting

## `POST /o/:slug/incidents/:incidentId/claims/:seq/admit`

Guards: `SessionAuthGuard, PoliciesGuard`, `@RequirePermission('admin', { objectType: 'organization', param: 'slug' })`.
Throttle as `override`. Body:

```json
{ "reason": "string, 1–500 chars (required)" }
```

Responses:
- `202 { ok: true, state: "admitted" }`
- `400` missing/empty reason; unknown or non-staged claim
- `403` caller is not an org admin (guard)
- `409 { message: "Direct admission by admins is off for this organization (Settings → Governance)" }` when `adminAdmitEnabled` is false

Event appended: `claim.admitted { claimSeq, trigger: "human-override", reason, actor }`.

`POST …/claims/:seq/override { decision: "admit" }` (existing, member-permission) performs the
same setting check and refuses with the same 409; it is kept for demote and for compatibility.
Its admit decision is admin-only too: `AdmissionService.override` asserts the caller's FGA `admin`
relation on the organization (the same check the `/admit` guard runs) and answers `403` for a
non-admin, before the setting is consulted; `demote` keeps its member permission.

## `GET /o/:slug/governance-settings` (existing; field added)

```json
{ "retractionDeliveryMode": "urgency-routing", "retractionDeliveryModes": [...], "adminAdmitEnabled": true }
```

## `PATCH /o/:slug/governance-settings` (existing; field added)

Body `{ "adminAdmitEnabled": boolean }` (with or without `retractionDeliveryMode`). Admin only.
When the value changes, an audit row `governance.settings.changed` is written with
`metadata: { setting: "adminAdmit", before, after }`.

## Governance view / postmortem

`items[].entry` gains `overrideReason` when `reason === "human-override"` (folded from
`claim.admitted.reason` through `AdmissionDecision.reason`); the item history line reads
"admitted by <admin>: <reason>"; the postmortem main-context section prints the same.

## Web

The Context tab shows "Admit" on a waiting item only when the viewer's role in this organization
(`GET /me/organizations`, `role` = `owner` or `admin`) is admin and the setting is on. Disabled
until a reason is typed. Never rendered for members.
