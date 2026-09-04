# Contract: settings areas and the audit log

## Who sees what (web app)

| Viewer | Rail | Organization Settings address | Your settings |
|---|---|---|---|
| owner / admin | Home, Incidents, Integrations, Grandbo, **Settings**, Your settings | tabs General, Members, Security & SSO, Billing, Governance, Workflows, Beacon, **Audit log** | Profile, Connected assistants, API keys |
| any other role (billing admin, responder, viewer, none) | Home, Incidents, Integrations, Grandbo, Your settings | "Organization settings are managed by your admins" + admins' names, no form | same |
| guest / edge session | unchanged (neither) | unchanged | unchanged |

`?security=1&slug=…` follows the same rule as `tab=settings`.

## Server

| Route | Before | After |
|---|---|---|
| `GET /o/:slug/agent-definition` | member | **admin** (only the Beacon settings panel reads it) |
| `GET /o/:slug/admins` | (new) | member; `[{ displayName }]` for active owners and admins |
| `GET /o/:slug/audit` | owner/admin (service check), all rows ascending | unchanged without `limit`/`cursor` (bare array, ascending, existing callers); with `limit` or `cursor`: `?from&to&actorId&actorType&outcome&incidentId`, `{ items: AuditLogEntry[], nextCursor }`, newest first; `actorDisplayName` on human actors |
| `GET /o/:slug/audit/export` | (new) | owner/admin; `?format=csv\|json` + the same filters; buffered, ≤ 10,000 entries (`X-Landfall-Export-Capped: true` when cut); `Content-Disposition: attachment; filename="audit-<slug>-<date>.<ext>"`; records `audit.exported` after querying, before sending |
| every other settings route | admin | unchanged; a structural test pins it |

A refused audit read or export records a denied entry (`audit.read` / `audit.exported`), as the
read already does today; a refusal by the route guard on the other settings routes is not recorded
(platform behavior, unchanged). Admin checks use the RESOLVED user id (`MeService.resolveUserId`),
not the raw session subject.

## Audit entry (list view)

```json
{ "id": "…", "occurredAt": "2026-09-04T09:12:00.000Z", "actorType": "human", "actorId": "…", "actorDisplayName": "Dana Ops", "action": "sso.configured", "targetType": "organization", "targetId": "…", "outcome": "allowed", "incidentId": null }
```

## CSV export columns

`occurredAt,actorType,actorId,actorDisplayName,action,targetType,targetId,outcome,incidentId`

## Settings address

`?org=1&slug=<slug>&tab=settings&section=<general|members|security|billing|governance|workflows|beacon|audit>`;
the audit section adds `from`, `to`, `actor`, `outcome`, `incident` so a filtered view can be
shared. `section` is optional; absent means General.
