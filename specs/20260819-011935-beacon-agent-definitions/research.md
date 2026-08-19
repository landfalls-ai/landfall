# Phase 0 Research: Org-Editable Agent Definitions (Beacon)

## R1: How many editable agent personas actually exist today

**Decision**: Scope this feature to the Diagnosis Agent only (confirmed the sole target — see
spec.md's Scoping Note).

**Finding**: `libs/diagnosis-agent/src/system-prompt.mjs` exports one constant, `SYSTEM_PROMPT`
(the literal spans lines 2-37 of a 38-line file, 2,634 chars), interpolated unchanged into
`new Agent({..., systemPrompt: SYSTEM_PROMPT, ...})` in `runner.mjs:20`. `chat-reaction.service.ts`
builds its auto-reply from fixed-slot template composition (`parts.join(' ')`, confirmed no model
call anywhere in `react()`) and stamps `disclosedAsTemplated: true`. `incident-reader.ts`'s
`managerBrief()` (`:379`) is pure projection into `buildManagerBrief`, no model call.
**Independently re-verified (senior review), broadened beyond the files this feature names**:
`libs/scribe`'s `buildPostmortem()` is pure event folding, not model-driven generation;
`org-memory-extraction.service.ts`'s `classifyClaims`/`buildMemoryWrites` are both deterministic,
non-model functions (`classifyClaims`'s own comment: "Fixed text — no incident data, no model");
voice/comms have no model call (voice STT is mock-only by design, enforced by a spec that greps
for and forbids importing a real STT SDK). **The "one editable agent role" scoping holds — this
was checked broadly, not assumed from the files this feature happens to touch.**

**Corrected (senior review N3)**: a grep for `new Agent(` with a `systemPrompt` across the whole
codebase actually returns three hits, not one — `libs/diagnosis-agent/smoke.mjs` and
`smoke-provider.mjs` also construct an `Agent`, each with its own inline, hardcoded prompt. Both
are throwaway local dev smoke scripts (against local Ollama), not part of any served path and not
reachable by an organization at all — the "one editable agent role in the product" conclusion
still holds, but the grep result itself was mis-stated in the first draft and is corrected here.

## R2: Where and how `SYSTEM_PROMPT` is actually consumed

**Decision**: Add an optional `orgInstructions` parameter to `runInvestigation`'s existing options
object.

**Finding, corrected (senior review N1)**: `runner.mjs:7` — `runInvestigation(ctx, ports, {model,
cancelSignal})` — the options object is the **3rd** positional argument (misstated as "4th" in the
first draft). Builds the `Agent` with `systemPrompt: SYSTEM_PROMPT` directly at `:20`.
`runner.test.mjs` (confirmed by reading, and independently re-confirmed by the senior review) only
locks `buildOpeningPrompt`/`renderScope`'s output, never asserts on `SYSTEM_PROMPT` itself — safe
to restructure. The call site (`diagnosis.service.ts:498`) already resolves `tenantId` earlier in
the same method (`:276`) — but see R2a below, corrected: this is not a free read.

## R2a: The `agentInstructions` read is a genuinely new query, not a free field access (senior review S5)

**Corrected**: the first draft implied reading `Organization.agentInstructions` at the
`tenantId`-resolved point was close to free ("reusing the tenant id already in scope"). Verified
against source: `diagnosis.service.ts:276`'s `this.resolveTenantId(slug)` calls
`resolveTenantIdBySlug`, which returns a **bare tenant id string** from a
`SELECT landfall_resolve_tenant_by_slug(...)` call — there is no `Organization` row already loaded
in scope at that point to read a field off of. Reading `agentInstructions` requires a real,
additional `orgByTenantId(prisma, tenantId, {agentInstructions: true})` call. Accepted as a small,
real cost rather than treated as free: a diagnosis run already performs several DB reads at this
stage (`buildLiveScope`, org memory lookup, timeline read) and takes minutes of model calls overall
— one more small, indexed read is not a meaningful latency concern, but the plan now says so
honestly rather than implying it was already paid for.

## R3: Where per-tenant configuration like this already lives — precedent corrected (senior review M5)

**Decision**: One nullable `String? @map(...)` column on `Organization`, following the real,
**merged** precedent `onCallHandoffWarningMinutes`/`voiceRetentionDays` set (`schema.prisma:91,136`
— nullable scalar, small standalone migration, no backfill, `NULL` = "use the platform default"),
not the `admissionPolicy`/`ssoConfig` `Json?` shape (those are structured multi-field settings;
this feature's data is one string, so a plain nullable scalar is the closer match) — and
**explicitly not** `workflowConfig`, which the first draft of this research cited but which does
not exist in this checkout: it belongs to the `incident-lifecycle-workflows` feature's own PR
(#1957), unmerged as of this branch's fork point from `origin/dev`. Citing unmerged code as settled
precedent is exactly the class of error the constitution's v1.3.0 amendment exists to catch; see
plan.md's Senior Design Review section for the full correction.

## R4: The composition's real guarantee, and the real enforcement boundary — corrected (senior review M1/S1/S2)

**Decision**: `composeSystemPrompt(orgInstructions?)` splits at the exact boundary between the
security bullets and the trailing style note (data-model.md's corrected split — the first draft's
split at the `Hard rules (security):` heading alone pulled a non-security line into `HARD_RULES`,
a real bug, not just an imprecise description). Composition order is always: `BASE_INSTRUCTIONS` →
(if present) a delimited, explicitly-labeled org-instructions block → `HARD_RULES` last, with the
delimiter escaped against a literal `"""` in org text (senior review S2 — the first draft had no
such escaping, which would have let org text break out of its own fence).

**What this guarantees, stated honestly (corrected from the first draft's overclaiming — senior
review S1)**: the composition guarantees, by construction, that `HARD_RULES`'s exact bullets are
present, unmodified, and positioned after any org text — a test can assert this via string
containment and index comparison, independent of model behavior. It does **not** guarantee the
model cannot be talked out of complying by earlier text (documented families of prompt-injection
techniques reframe or pre-empt later instructions from earlier ones — "positioned last" is a
salience heuristic, not a proof), and it does not prevent a forged section heading from appearing
inside the escaped org-text fence.

**The real enforcement boundary — cited explicitly now, not left implicit**: `guards.mjs`, whose
own header states it is "the prompt-injection defense... PURE: no Strands/model/zod dependency...
scope + tenant come from the trusted RunContext, NEVER from model input... no injected instruction
can widen it," plus the propose-only tool surface and the human approval gate. Those are what
actually make Story 3's safety property (no new tool access, no bypassed approval) true, and they
are completely unmodified by this feature. The prompt composition's honest job is keeping security
*guidance* present and prominent for the model to read — not being the security *boundary* itself.
spec.md's Story 3 is revised to make this the load-bearing citation instead of resting on prompt
positioning alone.

## R5: Length bound for custom instructions — recomputed against real numbers (senior review S4)

**Decision**: 2,000 characters (`.max(2000)` in the new `SetAgentInstructionsSchema`), corrected
down from a first-draft guess of 4,000.

**Finding, corrected**: the first draft justified 4,000 chars as "small relative to the existing
scope-rendering text which can already run to hundreds of lines" — checked against a real
measurement and found wrong. `renderScope()`'s actual output for a realistic 4-integration org
(CloudWatch's real operations + Coralogix + Datadog + GitHub, real descriptor text from
`libs/signals/src/plugins/*`) is 3,510 chars across 26 lines — not hundreds of lines. The full
current `SYSTEM_PROMPT` itself is 2,634 chars. A 4,000-char org customization would have let one
org's added text outweigh the entire default prompt, and — since the system prompt is resent on
**every turn** of a multi-turn investigation, not once — that cost multiplies by turn count. 2,000
chars keeps a maximal customization roughly bounded by the size of the default prompt it's layered
alongside, a proportionate rather than arbitrary number.

## R6: Settings UI placement — precedent corrected (senior review S7)

**Decision**: A new admin-config screen under `apps/web/src/admin/` (mirrors
`AdmissionPolicyConfig.tsx`), not a `features/<name>/` directory.

**Finding, corrected**: the first draft placed the new screen at `apps/web/src/features/beacon/`,
mirroring the unmerged `incident-lifecycle-workflows` PR's own (also unmerged) `features/workflows/`
placement — the same class of citing-unmerged-code error as R3. The real, merged precedent for an
org-admin config screen in this codebase is `apps/web/src/admin/AdmissionPolicyConfig.tsx` +
`apps/web/src/api/admission.ts`, imported directly into `OrgDashboardPage.tsx` (`:60,62`) — this
feature's web files move there. `apps/web/src/pages/OrgDashboardPage.tsx`'s `SettingsSection` union
in *this* checkout, re-verified fresh (not assumed): `'general' | 'members' | 'security' |
'billing'` only — confirmed correct by the senior review too. Adding `'beacon'` follows the same
one-line-plus-render-branch pattern `'security'`/`'billing'` already use.
