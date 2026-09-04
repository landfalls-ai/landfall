# Contract: settings areas and the audit log

## Who sees what (web app)

| Viewer | Rail | Organization Settings address | Your settings |
|---|---|---|---|
| owner / admin | Home, Incidents, Integrations, Grandbo, **Settings**, Your settings | tabs General, Members, Security & SSO, Billing, Governance, Workflows, Beacon, **Audit log** | Profile, Connected assistants, API keys |
| member | Home, Incidents, Integrations, Grandbo, Your settings | "Organization settings are managed by your admins" + admins' names, no form | same |
| guest / edge session | unchanged (neither) | unchanged | unchanged |

`?security=1&slug=…` follows the same rule as `tab=settings`.

## Server

| Route | Before | After |
|---|---|---|
| `GET /o/:slug/agent-definition` | member | **admin** (only the Beacon settings panel reads it) |
| `GET /o/:slug/admins` | (new) | member; `[{ displayName }]` for active owners and admins |
| `GET /o/:slug/audit` | owner/admin (service check), all rows ascending | owner/admin; `?from&to&actorId&actorType&outcome&incidentId&limit&cursor`; `{ items: AuditLogEntry[], nextCursor }`, newest first; `actorDisplayName` on human actors |
| `GET /o/:slug/audit/export` | (new) | owner/admin; `?format=csv\|json` + the same filters; ≤ 10,000 entries; `Content-Disposition: attachment; filename="audit-<slug>-<date>.<ext>"`; records `audit.exported` |
| every other settings route | admin | unchanged; a structural test pins it |

A refused audit read or export records a denied entry (`audit.read` / `audit.exported`), as the
read already does today.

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
