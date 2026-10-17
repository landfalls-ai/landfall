# Contract: business-impact surfaces

All routes exist only when `BUSINESS_IMPACT_ENABLED=true`; when off they are not registered (404, not 403). All are tenant-scoped through the organization slug and run inside the existing tenant transaction. Responses never contain a raw user or incident UUID in display fields (identity guardrail).

## Catalog (administrators write, members read)

| Method and path | Who | Purpose |
|---|---|---|
| `GET /o/:slug/architecture/processes` | member | list processes with profile, confidence, source, and link counts |
| `POST /o/:slug/architecture/processes` | admin | create a process `{ title, summary, profile? }`, `established` (human-authored) |
| `PATCH /o/:slug/architecture/processes/:id` | admin | edit title, summary or profile; appends `element.corrected` / `element.profile_updated` |
| `POST /o/:slug/architecture/processes/:id/confirm` | admin | mark an `unconfirmed` process established |
| `POST /o/:slug/architecture/process-links` | admin | `{ processId, dependsOnElementId }`, creates an established `depends_on` link |
| `POST /o/:slug/architecture/process-links/:id/confirm` | admin | confirm an inferred link |
| `DELETE /o/:slug/architecture/process-links/:id` | admin | delete a link (soft, evented) |
| `POST /o/:slug/architecture/process-questionnaire` | admin | `{ answers: { question: string, lines: string[] }[] }`, creates `unconfirmed` candidates; returns what was created |
| `POST /o/:slug/architecture/sources` | admin | existing upload, now accepts `domain: "business"` |

Refusals: a non-admin gets the same 403 body as the existing architecture write routes; an unknown slug gets the same 404 as elsewhere; a process id from another tenant is indistinguishable from an unknown id.

## Incident

| Method and path | Who | Purpose |
|---|---|---|
| `GET /o/:slug/incidents/:incidentId/business-impact` | incident member | the computed `BusinessImpact` (see data-model.md) for the widget |
| `POST /o/:slug/incidents/:incidentId/process-impact` | incident member | `{ processId, withdrawn? }`, appends `process.impact_reported`; a member may only withdraw their own report |

## Manager brief (MCP and REST)

`ManagerBriefView.businessImpact` is present only when the flag is on and the reader supplied an input:

```
businessImpact: {
  state: 'impacted' | 'none-mapped' | 'not-known'
  entries: [{ title, label: 'observed'|'at-risk', confidence: 'established'|'working-theory',
              path: string[], evidence?: string[], tier?, rtoMinutes?, owner? }]
  truncated?: { omitted: number }
  note: string                       // fixed template; says what is not known
}
```
Mapping to the existing confidence vocabulary: an entry is `established` only when `AffectedProcess.established` is true, which requires label `observed`. Every `at-risk` entry, and every observed entry with an unconfirmed process, link or evidence, is `working-theory` and appears only under that label.

Forwardable paragraph rule: `stakeholderUpdate` gains exactly one sentence, `Business areas affected: A, B.`, listing entries that are `established` and `observed`, in entry order. If there are none, no sentence is added. Nothing at-risk or working-theory is ever in `stakeholderUpdate`.

Absent `businessImpact` input: the view and the paragraph are byte-identical to today.

## Widget `w-business-impact`

Read-only list of the same entries: title, a label pill (`Affected`, `At risk (working theory)`), the why-path, and for members a "Report as affected" / "Withdraw" action that calls `process-impact`. Empty state mirrors `state`: "No business processes mapped yet" or "No mapped process depends on what this incident touches".
