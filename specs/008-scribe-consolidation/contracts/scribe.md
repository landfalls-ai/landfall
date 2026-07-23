# Contract: Scribe Consolidation (008)

Base `@Controller('o/:slug/incidents/:incidentId/postmortem')`, `SessionAuthGuard + PoliciesGuard member`.

## Get the current draft (projected)
`GET /postmortem` → `200 PostmortemDraft` (fresh projection over the timeline).

## Save a draft snapshot
`POST /postmortem` → `202 { saved: true }` — appends `scribe.postmortem.drafted` {author=req.user.sub, at, summary}.

Read-only w.r.t. external systems; no publish (feature 009). Verified by the lib spec (INV-1..5).
