# Contract: Agent definition (Beacon) API

## `GET /o/:slug/agent-definition`

Admin-gated (`RequirePermission('admin', {objectType: 'organization', param: 'slug'})`, same bar
as `workflow-config`/org-memory admin/SSO config). Returns
`{defaultInstructions, hardRules, orgInstructions}` per data-model.md's `AgentDefinitionView` —
`defaultInstructions`/`hardRules` are literally `BASE_INSTRUCTIONS`/`HARD_RULES` from
`system-prompt.mjs`, never re-typed or paraphrased server-side (FR-001's "not a paraphrase"
requirement holds at the API layer, not just the UI layer). `orgInstructions` is `null` when never
customized. Never 404s.

## `PUT /o/:slug/agent-definition`

Body: `{orgInstructions: string | null}`. Same admin gate. Validation: trims whitespace; empty
string is normalized to `null` (revert semantics, spec's Edge Cases); a non-null value longer than
the length bound (research.md R5) is a 400. Persists to `Organization.agentInstructions`, tenant-
scoped write (`withTenant`, same RLS discipline as every other org-settings write this session's
features have used).

## `runInvestigation`'s new optional parameter

Not a network contract — an internal library contract `diagnosis.service.ts` depends on.
`runInvestigation(ctx, ports, {model, cancelSignal, orgInstructions})` — `orgInstructions` is
optional and additive; every existing call site is unaffected. `diagnosis.service.ts` reads
`Organization.agentInstructions` (tenant-scoped, `orgByTenantId`) at the same point it already
resolves `tenantId` (`:276`) and passes it straight through — no new resolution mechanism, reusing
the tenant id already in scope at that call site.
