# Tasks: A Global, Org-Agnostic Connector Entry Point

**Input**: Design documents from `/specs/086-global-connector-entry/`
**Prerequisites**: plan.md, spec.md, research.md, data-model.md, contracts/connector-addresses.md, quickstart.md

**Tests**: Included — Principle VII and SC-002/SC-003/SC-004/SC-005 are test-shaped; the
cross-resource battery and the FR-008 substitution test ARE this feature's security argument.

**Organization**: US1 (global entry point + org resolution) is the whole feature; US2 (regression
gate) is not separate implementation work — it is the acceptance bar every US1 task must clear.

## Format: `[ID] [P?] [Story] Description`

## Path Conventions

`apps/core-api/src/mcp-gateway` (provider/controller/service), `apps/web/src` (consent screen +
API client), integration tests in `apps/core-api/test/integration`.

---

## Phase 1: Setup

*None — extends two already-wired modules (the gated `McpGatewayModule`, the existing web app).
No new project, lib, module, table, dependency, or flag.*

---

## Phase 2: Foundational (blocking prerequisites)

- [x] T001 Widen `parseResourceUrl`/`buildResourceUrl` in `apps/core-api/src/mcp-gateway/oauth-provider.ts`: `slug` becomes optional in both directions; the bare `{base}/mcp` form parses to `{ slug: undefined }` rather than `null` (data-model.md); existing per-org/incident call sites unaffected (they always pass a slug)
- [x] T002 [P] Unit tests for T001 in `apps/core-api/src/mcp-gateway/oauth-provider.spec.ts` (or new `oauth-provider.spec.ts` if none exists): the global form round-trips through `buildResourceUrl`→`parseResourceUrl`; every existing per-org/incident case is unchanged byte-for-byte; an off-origin or malformed resource still refuses with `null`
- [x] T003 Widen `ConsentEnvelope.slug` to optional in `oauth-provider.ts`; `authorize()` accepts a slug-less parsed resource instead of refusing it, and omits `?slug=` from the redirect to the web app when unset (contracts/connector-addresses.md)

**Checkpoint**: `pnpm nx test core-api` green; typecheck green.

---

## Phase 3: User Story 1 — Install once, connect to your organization (P1)

**Goal**: the global address exists, discovers correctly, and resolves an organization through
the envelope→session-pin→body trust order with full server-side re-verification.

- [x] T004 [US1] Add `GET /.well-known/oauth-protected-resource/mcp` in `apps/core-api/src/mcp-gateway/mcp-gateway.controller.ts`, returning the existing `resourceMetadata(buildResourceUrl(this.base))` shape (contracts/connector-addresses.md)
- [x] T005 [US1] Add the `ALL /mcp` transport route in `mcp-gateway.controller.ts` — same `McpThrottlerGuard`/`Throttle` decorators as `/o/:slug/mcp`, calling `this.transport(undefined, undefined, req, res)`; widen `transport()`'s `slug` param to `string | undefined` and `wwwAuthenticate(slug?, incidentNumber?)` in `mcp-gateway.service.ts` to build the global challenge when `slug` is absent
- [x] T006 [US1] In `McpGatewayService.resolveScope` (`mcp-gateway.service.ts`), add the slug-less branch: when no path slug is supplied, skip the path/grant cross-check and resolve `orgName`/`slug` directly from `grant.tenantId` (research D3); every other step (live grant lookup, resource-string equality, active-membership re-read under `withTenant`) unchanged
- [x] T007 [US1] Rework `consentDecision` in `mcp-gateway.controller.ts` per the trust order (research D1, data-model.md): if `envelope.slug` is present, resolve tenantId from it EXACTLY as today and ignore any `body.slug` entirely; else if `req.user.tid` is present, use it directly (no membership re-check needed beyond what `SessionAuthGuard`'s own pin validation already performed); else require `body.slug`, resolve via `resolveTenantIdBySlug`, and run the SAME active-membership re-check the per-org path already runs — refuse with the existing uniform `authentication_failed` shape on any failure, including a missing `body.slug` in this branch
- [x] T008 [P] [US1] Widen `postConsentDecision`'s body type in `apps/web/src/api/assistants.ts` to accept an optional `slug`
- [x] T009 [US1] In `apps/web/src/pages/ConnectAssistantPage.tsx`: when the decoded envelope preview carries no `slug`, call `getMe()` first — if `sessionOrganization` is non-null, use it directly (no picker, `OrgResolution: session-pinned`); else call `getMyOrganizations()` — length 1 → auto-select; length > 1 → render a picker; length 0 → the explicit "not a member of an organization" state that blocks approval (data-model.md's `OrgResolution` union). The resolved slug rides in the existing `decide()` call's body
- [x] T010 [P] [US1] Unit tests for the `ConnectAssistantPage` org-resolution branches (0/1/many orgs; session-pinned skip) in its existing test file or a new one, mocking `getMe`/`getMyOrganizations`
- [x] T011 [US1] Integration: zero/one/many-org accounts through the global address in `apps/core-api/test/integration/mcp-connector.integration-spec.ts` (quickstart §1.2–§1.4): auto-select, explicit picker requirement, refusal on a non-member slug byte-identical to `authentication_failed`
- [x] T012 [US1] Integration: pinned-session auto-resolution overriding a differing `body.slug` (quickstart §1.5)
- [x] T013 [US1] Integration: the FR-008 substitution-attempt test — a per-org envelope for Org A, `body.slug = 'org-b'`, asserting the resulting grant's `tenantId` is Org A's (quickstart §1.6)
- [x] T014 [US1] Integration: the full 3×3 cross-resource refusal matrix (quickstart §1.7, contracts/connector-addresses.md) — global/orgA/orgB tokens × global/orgA/orgB endpoints, only the diagonal allowed
- [x] T015 [P] [US1] Integration: discovery — `GET /.well-known/oauth-protected-resource/mcp` returns `resource: {base}/mcp` (quickstart §1.8)

**Checkpoint**: a fresh account can go global-address → sign-in → (auto-select or pick) →
approve → `tools/list` → `get_manager_brief`, in a real MCP SDK client handshake.

---

## Phase 4: User Story 2 — Regression gate (P1, no new code)

- [x] T016 [US2] Run the FULL pre-existing `mcp-connector.integration-spec.ts` (042 + 081 blocks) and confirm zero assertions changed (SC-002) — record the confirmation in quickstart.md §1 exactly as 081 did
- [x] T017 [US2] Run `apps/web`'s existing `ConnectAssistantPage`/`ConnectAssistantAction` tests unmodified; confirm the in-org "Connect an assistant to this incident" action's URL, screen, and scope are untouched (User Story 2 Acceptance 1–2)

---

## Phase 5: Polish & Cross-Cutting

- [x] T018 [P] Run quickstart.md §1 end to end from a clean state; fix anything that does not work exactly as documented
- [x] T019 Update this file's checkboxes and, if any deviation was recorded during implementation, add it to `specs/OPEN-WORK.md`

---

## Operator-gated (NOT dischargeable by implementation)

Full checklist, portal walkthrough, and recommended order of operations:
**`directory-submission.md`** (this directory).

- [ ] T020 [OPS] Live smoke on dev via MCP Inspector per quickstart §3 — repeat against the production URL once T021 lands, per `directory-submission.md`'s recommended order
- [ ] T021 [OPS] Decide and provision production hosting before any real directory submission — the live environment today is `dev`, documented elsewhere as an interim evaluation environment
- [ ] T022 [OPS] Produce the non-engineering submission assets a directory listing needs: branding/icon, listing description, privacy policy URL (none exist on the site today) — then actually submit through the vendor's own process (Claude and ChatGPT are separate submissions — see `directory-submission.md`). Entirely outside this feature's code.
- [x] T023 [P] Every advertised tool carries MCP annotations (`title` + `readOnlyHint`/`destructiveHint`) — the one concrete technical gap the submission portal flags by name; closed in PR #1312, outside this feature's own branch since it was found afterward

---

## Dependencies

```
Phase 2 (T001–T003) ─→ Phase 3 (T004–T015) ─→ Phase 4 (T016–T017) ─→ Phase 5 (T018–T019) ─→ OPS
```

T004–T006 (backend routing/scope) can proceed in parallel with T008–T010 (web) once T001–T003
land; T007 depends on T001/T003 (needs the widened envelope) and blocks T011–T014 (all exercise
`consentDecision`).

## Implementation strategy

**MVP = the whole feature** — there is no meaningful partial slice smaller than "the global
address exists and resolves an organization correctly," since that IS the story. Phase 4 is not
separate work; it is the acceptance bar T004–T015 must already clear.

**Total**: 22 tasks — Foundational 3, US1 12, US2 2 (verification only), Polish 2, Operator 3.
