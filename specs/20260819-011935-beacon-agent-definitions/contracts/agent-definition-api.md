# Contract: Agent definition (Beacon) API

## `GET /o/:slug/agent-definition`

**Corrected (senior review M2)**: member-gated, not admin-gated — the first draft's admin-only GET
directly contradicted FR-001/SC-001's "any org member" language, and `OrgDashboardPage.tsx` has no
client-side role gate on the Settings tab at all, so a non-admin member would have hit a bare 403.
`@Controller('o/:slug/agent-definition')` `@UseGuards(SessionAuthGuard, PoliciesGuard)`
`@RequirePermission('member', {objectType: 'organization', param: 'slug'})` on the `GET` handler
specifically — mirrors `ScribeController`'s own `'member'`-level read gate ("any org member may
work an incident").

Returns `{defaultInstructions, hardRules, orgInstructions}` — `defaultInstructions`/`hardRules` are
literally `BASE_INSTRUCTIONS`/`HARD_RULES` re-exported from `libs/diagnosis-agent/src/index.mjs`
(data-model.md), read via `loadDiagnosisEngine()`, never re-typed into the TypeScript controller
(the exact wrong turn FR-001 forbids). `orgInstructions` is `null` when never customized. Never
404s.

## `PUT /o/:slug/agent-definition`

`RequirePermission('admin', ...)` on this handler specifically — different gate level from `GET` on
the same controller, both declared per-method (the shared decorator-on-class shape the first draft
implied doesn't fit once read and write need different levels).

Body validated via `SetAgentInstructionsSchema` (`libs/contracts`, `ZodValidationPipe` — the real,
merged validation precedent every other settings PUT in this codebase uses, `SetGuestJoinSchema`/
`SetSsoConfigSchema`). `.max(2000)` (data-model.md's corrected, measurement-based bound) rejects
with 400 rather than truncating. `null` (or empty-after-trim, normalized server-side) = revert.
Persists to `Organization.agentInstructions`, tenant-scoped write (`withTenant`).

## `runInvestigation`'s new optional parameter

Not a network contract — an internal library contract. `runInvestigation(ctx, ports, {model,
cancelSignal, orgInstructions})` (data-model.md's corrected `DiagnosisEngine` interface in
`esm-loader.ts`) — `orgInstructions` is optional and additive; every existing call site
(`diagnosis.service.ts`, `runner.test.mjs`, `scenario.mjs`'s fixture path) is unaffected.
`diagnosis.service.ts` reads `Organization.agentInstructions` via `orgByTenantId` at the point
`tenantId` is already resolved (`:276`) — a genuinely new query (there is no pre-fetched `org` row
in scope there to read a field off of, corrected from the first draft's implication that this was
free), accepted as a real but small cost: the run itself takes minutes of model calls and already
performs several DB reads at this stage (`buildLiveScope`, org memory, timeline). A transient
failure on this one read degrades safely (falls back to `undefined` → the unmodified default
prompt, the safe direction) via `orgByTenantId`'s existing swallow-and-return-`null` behavior.
**Implementation note**: `orgByTenantId` already swallows any failure internally and returns
`null` — it never rejects — so a genuine "never configured" and a transient read failure are
indistinguishable at this call site; both degrade the same, safe way. No new logging was added
here, since there is nothing this call site could distinguish to log beyond what `orgByTenantId`
already decided.
