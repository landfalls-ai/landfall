# Implementation Plan: Tenant IdP Federation (043)

**Branch**: `043-tenant-idp-federation` | **Date**: 2026-08-01 | **Spec**: [spec.md](./spec.md)
**Input**: Feature specification from `specs/043-tenant-idp-federation/spec.md`

## Summary

Customer organizations stop authenticating through Landfall's Keycloak and start authenticating against
**their own** OIDC identity provider, directly. Keycloak narrows to what the operator says it is: the IdP
for Landfall's own personnel.

The mechanism is **Landfall as an OIDC relying party** (research Decision 1). An organization's provider
is configured, validated and test-signed-in by its administrator; its assertion is verified once at the
sign-in callback against that organization's own JWKS; and it is exchanged for a Landfall session pinned
to that one organization. The Landfall session remains the only credential any Landfall interface accepts,
so the ~140 existing `SessionAuthGuard` call sites and the realtime gateway are untouched, and no
customer's IdP is ever on Landfall's request path.

Three latent defects are closed on the way, because opening the door to customer-controlled subjects
turns each from theoretical into exploitable: token subjects are resolved against `User.id` before
`keycloakSub`; `keycloakSub` is globally unique across four different kinds of subject; and the customer's
OAuth client secret sits in a plaintext Postgres column.

Six independently-shippable, independently-revertible slices (research Decision 12). Everything is
additive until the last one, so no interface is ever left unauthenticated.

## Technical Context

**Language/Version**: TypeScript 5.6 / Node ≥ 22 (`tsconfig.base.json` → `module: commonjs`)
**Primary Dependencies**: NestJS 11; `openid-client` **v6** (new — relying-party protocol machinery,
research Decision 5); `jose` ^5.9 (existing — Landfall session JWTs and JWKS handling); Prisma; Redis
(existing, via the realtime adapter); `@nestjs/throttler` (existing); `@nestjs/schedule` (domain
re-verification)
**Storage**: PostgreSQL via Prisma (3 new tables, 2 dropped columns, 4 new `Organization` columns);
Redis for sign-in request state (10-minute TTL); `SecretsBackend` (feature 041) for client secrets
**Testing**: Jest unit tests; Testcontainers integration tests (`pnpm nx run-many -t test:integration`);
a dedicated adversarial isolation battery run **with row-level security disabled**
**Target Platform**: Linux containers on AWS EC2 (`envs/dev` live; `envs/prod` never applied) and the
existing K8s/Helm path
**Project Type**: Monorepo web service + SPA + CLI — `apps/core-api`, `apps/web`, `libs/auth`,
`libs/edge-bridge`
**Performance Goals**: zero additional network calls on the authenticated request path (FR-023); sign-in
callback p95 < 400 ms with a warm JWKS cache; provider validation bounded at 10 s total
**Constraints**: `dev` has **no Keycloak** and **inert row-level security** (superuser `DATABASE_URL`) —
both are hard constraints on the design, not environment quirks to work around; the whole feature must
work on `dev` minus the personnel branch
**Scale/Scope**: one active provider per organization; 17 new endpoints; 3 new tables; 4 migrations;
91 tasks across 6 shippable slices

## Constitution Check

*GATE: evaluated before Phase 0 and re-evaluated after Phase 1 design. Both passes recorded.*

| Principle | Assessment |
|---|---|
| **I. Buy/Adopt Over Build** | **PASS.** `openid-client` v6 adopted for the relying-party protocol; five alternatives evaluated and recorded (research Decision 5), including the decisive property that its `customFetch` hook lets the SSRF controls be injected rather than bolted on. `jose` retained for our own tokens. No protocol machinery is hand-written. The one thing deliberately built is the SSRF-guarded fetch — no library owns "refuse link-local and re-validate every redirect hop against a pinned resolved IP", and it is ~150 lines of pure, heavily-tested policy. |
| **II. Security & Multi-Tenant Isolation First** | **PASS — and this is the governing principle.** The isolation invariant is stated as a testable property (spec US2), enforced in four independent application-layer layers (research Decision 13), and tested by a 12-case adversarial battery run **with RLS disabled**, because RLS is inert on the only live environment. Default-deny throughout: JIT provisioning off, tenant-IdP off, `ssoRequired` off, every refusal fail-closed and uniform to the caller. The constitution's "enterprise OIDC configurable per tenant" clause is *finally* honoured — today `ssoConfig` is written and never read. Secrets move from a plaintext column into the secret store, closing an existing violation. |
| **III. Scale & Statelessness** | **PASS.** No new per-instance state: sign-in request state is in Redis with a TTL; the JWKS cache is a per-instance read-through cache of public keys (a cold instance fetches, it does not diverge). No customer IdP is on the request path, so one tenant's IdP cannot degrade the service. |
| **IV. Event-Sourced Truth & Auditability** | **PASS, with a scope note.** Authentication is not incident state and produces no timeline events — consistent with the precedent set for `guestJoinEnabled` (024), `SloDefinition` (032) and `IntegrationConfig` (041): admin configuration is current-state, and its *changes* are captured by the audit log. Every configuration change, every sign-in outcome, every refusal, every break-glass use, and every deprecated-Keycloak acceptance writes a hash-chained audit entry with actor/action/target/tenant/outcome — and never a secret. |
| **V. Human-in-the-Loop** | **N/A / PASS.** No agent action and no automated state change is introduced. Provider activation is an explicit human act gated on a human-completed test sign-in. |
| **VI. Monorepo & NestJS Discipline** | **PASS.** New `TenantIdpModule` in `apps/core-api`; shared verification and branch resolution in the existing `libs/auth`; guards for authn, `@nestjs/throttler` for rate limits, `@nestjs/schedule` for re-verification, Zod contracts in `libs/contracts` — framework building blocks, not reinventions. |
| **VII. Spec-Driven, Test-Backed** | **PASS.** Full artifact set; contracts in `contracts/`; every FR traceable to a task; the adversarial battery is a first-class deliverable rather than a polish item. |

**Re-check after Phase 1 design**: no new violations. One item is recorded in Complexity Tracking below.

## Project Structure

### Documentation (this feature)

```text
specs/043-tenant-idp-federation/
├── spec.md
├── plan.md              # this file
├── research.md          # 15 decisions incl. the 3 buy-over-build evaluations
├── data-model.md
├── quickstart.md
├── checklists/
│   └── requirements.md
├── contracts/
│   ├── tenant-idp-admin.md      # provider configuration + domain claims (admin)
│   ├── auth-flows.md            # sign-in start / callback / discovery / CLI handoff
│   ├── identity-resolution.md   # the branch resolver 042 consumes; the isolation invariant
│   └── db-migrations.md         # the expand/contract migration contract
└── tasks.md
```

### Source Code (repository root)

```text
libs/auth/src/
├── token-verifier.ts                 # MODIFIED: Principal gains `tid` + a 3rd `issuer` value;
│                                     #   the Keycloak branch narrows to internal orgs
├── branch-resolver.ts                # NEW: the ONE place the 3 branches are chosen (SC-010).
│                                     #   Exported for 042.
├── tenant-session.ts                 # NEW: issue/verify the org-pinned session; the pin assertion
└── index.ts                          # MODIFIED: exports

libs/tenant-idp/src/                  # NEW pure lib — no Nest, no DB, unit-testable offline
├── safe-fetch.ts                     # SSRF-guarded fetch: scheme, IP ranges, DNS pinning,
│                                     #   redirect re-validation, timeouts, size caps
├── ip-policy.ts                      # pure address classification (v4, v6, mapped forms)
├── jwks-policy.ts                    # key-set validation: alg allow-list, key strength, count
├── discovery.ts                      # discovery document parse + issuer match
└── domain-claim.ts                   # DNS TXT proof value + verification predicate
                                      # (the sign-in state RECORD is Redis-backed and lives in
                                      #  core-api's sign-in-state.store.ts — data-model §6)

apps/core-api/src/tenant-idp/         # NEW Nest module
├── tenant-idp.module.ts
├── tenant-idp-admin.controller.ts    # configure / test / activate / disable / rotate
├── tenant-idp.service.ts             # config lifecycle + secret-store integration
├── domain-claim.controller.ts        # claim / verify / list / revoke
├── domain-claim.service.ts           # + the scheduled re-verification job
├── tenant-auth.controller.ts         # /login discovery, sign-in start, callback
├── tenant-auth.service.ts            # the relying-party flow (openid-client)
├── oidc-client.factory.ts            # the ONE file that touches openid-client (ESM containment)
├── sign-in-state.store.ts            # Redis-backed, single-use
└── identity-resolver.service.ts      # UserIdentity lookup, linking policy, JIT provisioning

apps/core-api/src/onboarding/
├── session-auth.guard.ts             # MODIFIED: propagate `issuer` + `tid`; assert the org pin
├── session-issuer.service.ts         # MODIFIED: stamp `amr` (how) + `tid` (which org)
└── me.service.ts                     # MODIFIED: FIX — never resolve an external subject as User.id

apps/core-api/src/sso/                # SLICE 6: keycloak-admin.service.ts DELETED;
                                      #   sso.service.ts/controller.ts folded into tenant-idp
apps/core-api/src/scim/scim.service.ts# MODIFIED: record externalId as a UserIdentity
apps/core-api/src/realtime/realtime.gateway.ts  # MODIFIED: assert the org pin on the socket

libs/persistence/prisma/
├── schema.prisma                     # MODIFIED
└── migrations/
    ├── 0018_user_identities/         # expand
    ├── 0019_tenant_identity_providers/
    ├── 0020_org_sso_policy/
    └── 0021_drop_keycloak_broker/    # contract — separate release

libs/contracts/src/dto/tenant-idp.ts  # NEW Zod contracts
libs/edge-bridge/src/auth.mjs         # MODIFIED: Keycloak → Landfall browser handoff

apps/web/src/features/auth/
├── LoginForm.tsx                     # MODIFIED: domain-routed SSO continuation
├── SsoContinue.tsx                   # NEW: "Continue with <org> SSO"
└── CliAuthHandoff.tsx                # NEW: the CLI loopback handoff page
apps/web/src/features/settings/
├── IdentityProviderSettings.tsx      # NEW: configure / test / activate
└── DomainClaims.tsx                  # NEW: claim + verify domains

apps/core-api/test/integration/
├── tenant-isolation.integration-spec.ts   # THE 12-case adversarial battery, RLS OFF
├── tenant-idp-ssrf.integration-spec.ts    # the SSRF battery
└── identity-migration.integration-spec.ts # expand/contract safety
```

**Structure Decision**: a **pure `libs/tenant-idp`** holds everything security-critical that has no
dependency on Nest, Prisma or the network's state — address classification, key-set policy, discovery
parsing, state semantics. That is deliberate: those are the functions the adversarial tests hammer, and
they must be testable exhaustively, offline, in milliseconds. The Nest module in `apps/core-api` holds
only wiring, persistence and HTTP. The branch resolver lives in `libs/auth` because it is consumed by
core-api, the realtime gateway, **and** feature 042 — one implementation, one place (FR-056, SC-010).

## The isolation invariant

Stated once, here, because it governs the design:

> **INV-1.** For any two organizations A ≠ B and any subject value `s`: a credential or assertion
> originating with A's configured identity provider MUST NOT yield a principal that can read or write any
> resource whose tenant is B — **including** when A's and B's providers emit the same `sub`, the same
> `email`, or share an issuer URL, and **including** when the database is enforcing no row-level security.

Enforced in four independent application-layer mechanisms, detailed in research Decision 13:
composite-keyed identity lookup; the tenant fixed in server-side state before the IdP is contacted;
a mandatory single-valued organization pin on the session, asserted on every tenant-scoped route; and the
membership + OpenFGA policy checks that already exist. Row-level security is a fifth layer, and is
**inert on `dev`** — which is why the battery runs with it disabled.

## Phasing (six slices, mapped to user stories)

| Slice | Story | Ships | Default | Revert |
|---|---|---|---|---|
| 1 | (foundation) | `user_identities`, issuer-scoped resolution behind dual-read, the `User.id`-as-subject fix | n/a — pure addition | revert the read path |
| 2 | US1 (partial), US3 | provider config + SSRF-guarded validation + admin test round trip | `TENANT_IDP_ENABLED=false` | the flag |
| 3 | US1, US2 | web sign-in through a tenant provider; the isolation battery | flag + per-org `status=active` | flag, or deactivate the org's provider |
| 4 | US5 | CLI + connector delegate to the same resolver | inherits slice 3 | revert the CLI target |
| 5 | US4 (linking), FR-041..044 | account linking, JIT provisioning, `ssoRequired`, break-glass, revoke-all | per-org, off | the org setting |
| 6 | US6 | remove brokering, drop `keycloak_org_id` / `sso_config`, contract `keycloak_sub` | n/a — removal | schema revert |

Slices 1–5 are strictly additive; nothing is removed until slice 6, by which point its replacement has
been demonstrated in production. This is what FR-055 / SC-008 ask for.

## Complexity Tracking

| Violation | Why Needed | Simpler Alternative Rejected Because |
|---|---|---|
| **Building an SSRF-guarded HTTP fetch by hand** (Principle I prefers adoption) | No maintained Node library implements the full control set FR-031..FR-036 requires — in particular *pinning the validated IP for the connection* (defeating DNS rebinding) and *re-validating every redirect hop*. `ssrf-req-filter` and `request-filtering-agent` cover parts; neither covers redirect re-validation, and neither is maintained at a level appropriate for a tenant-isolation boundary. | Adopting a partial library and hand-writing the rest yields two places to get it wrong instead of one, and hides which controls are actually in force. The chosen code is ~150 lines of pure policy with no I/O, exhaustively unit-tested, and it is injected into `openid-client` via `customFetch` — so it *is* the library's network layer rather than a parallel one. Evaluated in research Decision 4. |
| **A second identity table rather than renaming a column** | The existing column is `@unique` on a bare subject shared by four issuer kinds; a rename preserves the collision. It also cannot express one person with several credentials, which is the ordinary state during an SSO rollout. | Renaming was evaluated and rejected in research Decision 3. The cost is one table and a two-step expand/contract migration; the benefit is that the isolation invariant has a record to be enforced *on*. |

## Risks

| Risk | Severity | Mitigation |
|---|---|---|
| `openid-client` v6 is ESM-only; `core-api` is CommonJS and webpack externalizes every bare import as `commonjs <request>` | **High** — blocks slice 2 | **T003 spike verifies it in the built bundle**, not under ts-node. Contained fallback: dynamic `await import()` in `oidc-client.factory.ts` (one file). Second fallback: `openid-client` v5 + a fetch wrapper. Research Decision 5. |
| RLS is inert on `dev`, so a latent application-layer isolation gap would not be caught by the database | **High** | Every isolation test runs with RLS **disabled**, so a pass means the application layer alone holds. Separately: switching `dev`'s `DATABASE_URL` to the `landfall_app` role is recorded as a follow-up (it is a pre-existing gap, not this feature's to fix). |
| The three pre-existing tenant-unfiltered queries in `incidents.service.ts` (noted in `OPEN-WORK`-adjacent findings) would leak under a pinned session too | Medium | Out of scope here, but the org pin (layer 3) is asserted at the guard, *before* those queries run, so this feature does not widen them. Explicitly recorded rather than silently inherited. |
| A customer misconfigures their IdP after requiring SSO and locks their org out | Medium | FR-042 (can only require SSO after a completed test sign-in) + FR-043 (owner break-glass, undisableable, audited). SC-009 measures the recovery. |
| Domain-claim verification depends on DNS, which customers get wrong | Low | Verification is explicit and re-runnable; a lapsed claim only disables the *convenience* path, never authentication itself (FR-014). |
| The CLI's cached Keycloak credentials break for existing users | Low | They keep working until expiry, then produce an explicit re-auth instruction (FR-055, US5 §6). Population today: the operator. |

## What blocks implementation

1. **The eight agent-made decisions in `spec.md` § Clarifications need human review** — above all Decision 1
   (relying party vs. direct bearer), which is a deliberate reinterpretation of the request's wording.
2. **T003's ESM spike** must pass (or select a fallback) before slice 2 can start.
3. Nothing else. `envs/prod` never having been applied is *not* a blocker — it is why the migration
   population is empty, and slices 1–5 all run on `dev`.
