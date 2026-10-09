# Research: Claim Verification Enforces Incident Scope

## R1: Can `guards.mjs`'s `inScope` be called directly from `verification.service.ts`?

**Decision**: Do NOT `import` `guards.mjs` directly (statically or via a plain dynamic `import()`)
from `verification.service.ts`. Reuse the same native-dynamic-import mechanism `esm-loader.ts`
already established for reaching ESM-only code from this CommonJS-compiled app, OR — the simpler,
lower-risk option — reuse the `inScope` decision indirectly by calling `deriveLiveResources`'s
already-computed `ctx.scope.resources` list plus `capabilitySources`/capability-pairing check
inline, matching what `guards.mjs`'s `inScope` does (`pairedCapability(...) && resources.includes(resource)`)
using the scope object already available in TS (`ScopeCapability[]`) rather than crossing the
ESM/CJS boundary for a two-line boolean.

**Rationale**: `apps/core-api/src/diagnosis/esm-loader.ts` documents, in its own top comment, why a
plain `import()` cannot be used from this codebase: *"Load the ESM-only Strands agent lib from
CommonJS core-api. Using `new Function` keeps a NATIVE dynamic import at runtime — ts-node
(module:commonjs) would otherwise rewrite `import()` into `require()` and fail on an ESM package."*
`guards.mjs` is a `.mjs` file with `export function` syntax — the same problem applies to it,
even though (unlike the Strands lib) it has zero external dependencies of its own. Two reuse paths
were evaluated:

- **(A) Cross the ESM boundary properly**, via the same `nativeImport` trick, to call the *real*
  `inScope` function verbatim. Maximal reuse (FR-004: "must not introduce a second,
  differently-shaped notion of in scope") — the literal same function runs. Cost: pulls a new
  ESM-interop dependency into a file (`verification.service.ts`) that has none today, for a
  function whose entire body is two boolean expressions over data already available in TS as
  `ScopeCapability[]`/`string[]`.
- **(B) Reproduce the two-expression check inline** in TypeScript, operating on the same
  `ScopeCapability[]`/`resources: string[]` shapes `guards.mjs` operates on (already exported types
  from `live-data.ts`), with a code comment cross-referencing `guards.mjs`'s `inScope` as the
  source of truth these two lines must stay identical to.

**Chosen: (A)**, not (B) — despite the extra ESM-interop surface, because FR-004 is explicit that
this feature must not create a second implementation of "in scope," even a byte-identical one today
that can silently drift tomorrow (this is precisely the class of drift risk `live-data.ts`'s own
comments call out elsewhere: *"which would carry the same drift risk the hardcoded 'cloudwatch'
route just cost us"*). `esm-loader.ts` already proves the interop pattern works in this exact app;
tasks.md's implementation task must reuse `esm-loader.ts`'s `nativeImport` helper (or a small
shared wrapper around it) rather than re-deriving the `new Function` trick a second time.

**Alternatives considered**: A third option — moving `inScope` itself into a `.ts` file callable
from both sides — was rejected as out of scope: `guards.mjs`'s own docblock states it is
deliberately plain ESM/pure "so it is the security-critical unit and are testable under `node
--test` in the merge gate," a property this feature must not disturb for an unrelated caller's
convenience.

## R2: Is there a precedent for computing incident/run scope outside of a live diagnosis run?

**Decision**: Yes — reuse `buildLiveScope(signals, tenant)` (exported from
`apps/core-api/src/diagnosis/live-data.ts`) exactly as `chat-reaction.service.ts` already does.

**Rationale**: `chat-reaction.service.ts:325` calls `const liveScope = await buildLiveScope(this.signals, tenant);`
outside of `runInvestigation`'s full multi-phase run — the same "outside of a live run" situation
`VerificationService.verify()` is in (it is reachable via the vetting HTTP surface at any point in
an incident's lifecycle). `buildLiveScope`'s own docblock confirms `resources` is deliberately NOT
computed inside it ("kept... at the call site (research R3)") — the caller must separately derive
`resources` via `deriveLiveResources(capabilitySources(liveScope.capabilities), <canonical-scenario-resources>)`
(`apps/core-api/src/diagnosis/opening-context.ts`), exactly as `chat-reaction.service.ts:334` does.
`VerificationService` already has everything `buildLiveScope` needs: `tenant` is already resolved
one line above the `query(...)` call being guarded (`this.signals.resolveTenant(slug, VERIFICATION_ACTOR)`),
and `this.signals` is already an injected constructor dependency.

**Alternatives considered**: Reading a scope value directly off `IncidentsService` was considered
and rejected — no such persisted "computed scope" field exists on the incident today; scope is
derived fresh, per the connected sources at call time, everywhere else in the codebase (by design,
per `buildLiveScope`'s own comment: *"derived from what the organization has actually connected —
not from a fixed constant"*). Persisting a snapshot would also violate the spec's edge case
requirement that verification use the incident's *current* scope, not a stale one from stage time.

## R3: How does the guarded call determine the `(source, operation)` pair to check, given
`VerificationService` calls `query(null, { resource })` with no `source`?

**Decision**: Resolve `(source, operation)` from `LIVE_RESOURCES[descriptorRef]` — the exact same
lookup `live-data.ts`'s own `query` port already performs internally (`live-data.ts:270`,
`const read = LIVE_RESOURCES[i.resource]`) — rather than requiring `VerificationService` to
duplicate or guess the mapping. When `descriptorRef` does not match any canonical key (today,
impossible for `VerificationService`'s only real caller per R3's own existing comment in
`live-data.ts`, but the code must not assume that forever — see Assumptions in spec.md and Edge
Cases), the scope check MUST still run against whatever `(source, operation)` the eventual generic
route would use — and if no route can be determined, refuse (FR-008's fail-closed default), never
silently allow.

**Rationale**: This avoids inventing a second `descriptorRef → (source, operation)` mapping outside
`live-data.ts`, which is exactly the "second per-source resource map... same drift risk" `live-data.ts`'s
own comments already warn against for an unrelated case (the generic route). The cleanest
implementation shape (left to `tasks.md`/implementation, not the spec) is likely a new small,
exported helper in `live-data.ts` itself — e.g. `resolveCanonicalRoute(resource): { source,
operation } | undefined` — that both the existing `query` port and the new guard call, so the
mapping is defined exactly once.

**Confirmed via live source**: `CLOUDWATCH_SCENARIO_OPERATIONS = ['getMetricStatistics',
'filterLogEvents']` (`live-data.ts:93`) matches, verbatim, the two `operation` values every
`LIVE_RESOURCES` entry actually uses (`metric()` → `'getMetricStatistics'`, `logs()` →
`'filterLogEvents'`) — and `buildLiveScope` (`live-data.ts:185-196`) unconditionally adds both
operations to any CloudWatch capability entry that doesn't already advertise them. This means: for
every organization with a working CloudWatch connection, the capability-pairing half of `inScope`
is already guaranteed to pass for all six canonical keys — the only way Story 1's fix changes an
outcome for today's real callers is the `resources.includes(resource)` half, i.e. exactly the case
the spec's edge cases/User Story 1 target (a canonical resource connected at the org level but not
included in *this specific incident's* scope).

## R4: Test-runner placement

**Decision**: New/extended tests belong at `apps/core-api/src/vetting/verification.service.spec.ts`
(new file — none exists today for this service), following the plain-object/`jest.fn()` mocking
convention already used by `apps/core-api/src/vetting/participant-actor.spec.ts` in the same
directory (construct the service directly with hand-built `{ incidents, signals }` mocks cast
`as never`, no NestJS TestingModule needed for this level of test). `apps/core-api`'s jest
`testMatch` (`<rootDir>/src/**/*.spec.ts`) already picks up this path with no config change needed
— confirmed by reading `apps/core-api/jest.config.*` directly (unlike the sibling epic's Coralogix
plugin, this app's own `src/**/*.spec.ts` glob is not the narrower pattern that caused that gap).

## Senior design review note (constitution v1.3.0, lightweight form)

Given this feature's narrow, single-call-site shape, the review is scoped to this plan's two
load-bearing reuse claims, both independently re-verified against the live source while writing
this research doc (not merely re-read for internal consistency):

1. `buildLiveScope(signals, tenant)` exists, is exported from `apps/core-api/src/diagnosis/live-data.ts`,
   and is already called outside of a live agent run — confirmed at `chat-reaction.service.ts:325`.
2. `guards.mjs`'s `inScope(ctx, source, operation, resource)` is pure (no Strands/model/zod import),
   and every current call site is a `.mjs` file (`tools.mjs`, `guards.test.mjs`) — confirmed via
   direct grep; no `.ts` file imports it today, which is exactly why R1 above is necessary rather
   than assumed away.

No must-fix errors found in this pass. One deliberate scope decision recorded rather than silently
assumed: R1 chooses the ESM-interop reuse path (A) over inline reimplementation (B) specifically
*because* of FR-004 — an implementer under time pressure should not "simplify" this back to (B)
without revisiting that requirement.
