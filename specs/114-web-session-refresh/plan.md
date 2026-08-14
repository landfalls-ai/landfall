# Implementation Plan: Web Session Silent Refresh

**Branch**: `114-web-session-refresh` | **Date**: 2026-08-14 | **Spec**: [spec.md](./spec.md)
**Input**: Feature specification from `specs/114-web-session-refresh/spec.md`

## Summary

Every native Landfall web session is a flat 1-hour JWT with no refresh path —
confirmed live this session when a real authenticated call failed with
`authentication_failed` at minute 65 and a reload hard-redirected to sign-in.
The CLI already solved this exact problem in spec 104 with a proven,
audited rotate-on-use refresh chain (`CliRefreshChain`/`CliRefreshService`).
That mechanism is fully generic — its Prisma model has zero CLI-specific
fields — so this feature extends it to the web SPA rather than building a
second, parallel one: web login paths additively mint a refresh token
alongside the existing access token, a new `POST /auth/session-refresh`
endpoint (a thin sibling of the existing `POST /auth/cli-refresh`, sharing
100% of its underlying service logic) exchanges it, and the web app's single
shared fetch chokepoint (`fetchJson`/`fetchVoid`) silently refreshes-and-
retries on a 401 instead of surfacing it. The one real engineering problem
this plan solves that spec 104 didn't have to (a CLI process has no "two tabs")
is concurrent-refresh safety — same-tab promise dedup plus cross-tab
serialization via the Web Locks API — because the refresh token is single-use
and a naive double-refresh would revoke its own chain.

## Technical Context

**Language/Version**: TypeScript (NestJS backend, React/Vite frontend — matches the rest of `apps/core-api`/`apps/web`)
**Primary Dependencies**: None new. Backend reuses `CliRefreshService`/`CliRefreshChain` (spec 104) and `SessionIssuer` (existing). Frontend reuses the browser-native Web Locks API (`navigator.locks`) — no library.
**Storage**: Postgres, via the **existing** `CliRefreshChain` table (`libs/persistence/prisma/schema.prisma:461+`) — no migration.
**Testing**: `apps/core-api` unit + Jest integration (Testcontainers) for the new endpoint and mint-on-login call sites; `apps/web` unit tests for the refresh-and-retry/dedup logic in `client.ts`.
**Target Platform**: `apps/core-api` (NestJS service, unchanged deployment shape) + `apps/web` (Vite SPA, unchanged deployment shape)
**Project Type**: Web application (existing backend + frontend split)
**Performance Goals**: N/A beyond "invisible" — one extra network round trip only at the moment of expiry, not on every request
**Constraints**: Zero regression to the CLI's existing `/auth/cli-refresh` flow (SC-005); zero new database table; zero widening of session authority on refresh (FR-008)
**Scale/Scope**: One new backend endpoint + one new service method call site × 8 login paths (mint) + 1 logout path (revoke); one new frontend storage key + refresh-and-retry logic in one existing chokepoint file

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

- **Principle I (Buy/adopt over build)**: Reuses the CLI's already-proven, already-audited refresh mechanism verbatim rather than building a second one; the only "new" client-side dependency is a browser built-in (Web Locks API). PASS.
- **Principle II (Security & multi-tenant isolation)**: The pinned-chain `sgen` re-check (fresh Postgres read at refresh time) and the pinned/unpinned revocation-scope distinction are inherited byte-for-byte from `CliRefreshService.refresh()`, not re-implemented — no new place for that logic to drift. Renewal never widens authority (FR-008): the same `amr`/`tid` carry forward unchanged, mirroring `mintCliSession`'s existing contract. PASS.
- **Principle III (Scale from day one)**: Stateless as before; the refresh chain already lives in Postgres, not in-process. Cross-tab coordination uses a browser-native mechanism, no new server-side coordination primitive. PASS.
- **Principle IV (Event-sourced truth)**: N/A — session refresh is account/auth plumbing, not incident timeline state; the existing audit-log record (`AuditService`) is reused for renewal events (FR-010), not a new event type. PASS.
- **Principle V (Human-in-the-loop)**: N/A — no agent or automation surface touched. PASS.
- **Principle VI (Monorepo & NestJS discipline)**: One new NestJS controller (thin, same module as the existing CLI one) + frontend changes confined to `apps/web`. No new service, no new app. PASS.
- **Principle VII (Test-backed delivery)**: New integration coverage for `POST /auth/session-refresh` (including the reuse-detection and org-revocation paths, mirroring spec 104's own `cli-refresh`/`cli-refresh-org-revocation` suites) + new frontend unit coverage for the refresh-and-retry/dedup logic — see quickstart.md. PASS.

No violations. Complexity Tracking table omitted.

## Project Structure

### Documentation (this feature)

```text
specs/114-web-session-refresh/
├── plan.md              # This file
├── research.md          # Phase 0 output — R1-R6
├── data-model.md         # Phase 1 output — reused entity + new response DTO
├── quickstart.md         # Phase 1 output — verification steps
└── tasks.md              # Phase 2 output (/speckit-tasks — NOT generated; explicitly deferred, matching specs 112/113's own plan-first review gate)
```

### Source Code (repository root)

```text
apps/core-api/src/tenant-idp/
├── cli-refresh.service.ts        # UNCHANGED logic; doc-comment updated to note it now serves both CLI and web callers
├── cli-refresh.controller.ts      # UNCHANGED — existing POST /auth/cli-refresh stays byte-identical (SC-005)
├── session-refresh.controller.ts  # NEW — thin sibling: POST /auth/session-refresh, delegates to CliRefreshService
└── session-refresh.controller.spec.ts # NEW

apps/core-api/src/auth/
├── auth.service.ts                # MODIFIED — login/register additionally call CliRefreshService.mint()
├── password-reset.service.ts      # MODIFIED — same addition
└── switch-organization.service.ts # MODIFIED — same addition

apps/core-api/src/tenant-idp/
├── keycloak-auth.service.ts       # MODIFIED — tenant-OIDC callback, same addition
└── tenant-auth.service.ts         # MODIFIED — org-switch path, same addition (mintCliSession's OWN call is unaffected — it already mints)

apps/core-api/src/invitations/invitations.service.ts   # MODIFIED — accept-invite path, same addition
apps/core-api/src/incidents/incident-share.service.ts   # MODIFIED — share-redeem path, same addition

apps/web/src/api/client.ts
├── + landfall.refreshToken storage key, getRefreshToken/setSession/clearSession
├── + module-level in-flight refresh promise (same-tab dedup)
├── + navigator.locks-serialized refresh (cross-tab dedup, double-checked)
└── fetchJson/fetchVoid MODIFIED — refresh-and-retry-once on 401

apps/web/src/features/auth/{LoginForm,RegisterForm,ResetPasswordConfirmForm}.tsx  # MODIFIED — setAccessToken(...) → setSession(...)
apps/web/src/shell/{OrgSwitcher,SwitchOrgMenu}.tsx                                 # MODIFIED — same
apps/web/src/pages/{SsoCompletePage,RedeemSharePage}.tsx                           # MODIFIED — same
apps/web/src/invitations/AcceptInvite.tsx                                          # MODIFIED — same
apps/web/src/{wherever sign-out lives, located in Phase 1}                         # MODIFIED — revoke on sign-out
```

**Structure Decision**: Backend change confined to `apps/core-api/src/tenant-idp` (new controller) plus one-line-per-file additions at every existing session-minting call site (mechanical, not logic-bearing — the logic lives once, in `CliRefreshService`, already). Frontend change confined to `apps/web/src/api/client.ts` (the refresh/retry/dedup logic, once) plus the same one-line-per-file mechanical addition at every existing `setAccessToken` call site. No new Nx project, no new library.

## Design detail (Phase 1)

### Backend: new endpoint, reused service

`POST /auth/session-refresh` — unauthenticated (must work precisely when the
access token has already expired, exactly like `/auth/cli-refresh`), body
`{ refreshToken: string }`, response `{ accessToken, refreshToken, expiresAt }`
— byte-identical shape to `CliRefreshService.refresh()`'s own
`RefreshedSession` return type, because it IS that same method, called from a
second, honestly-named controller. Every outcome (`null` from any refusal
cause) maps to the same uniform `{"error":"authentication_failed"}` body
`cli-refresh.controller.ts` already returns — FR-004/FR-005/FR-006's refusal
paths need no new refusal-shape design, only a second route to the same logic.

### Backend: mint-on-login (8 call sites → `CliRefreshService.mint()`)

Each of `auth.service.ts` (login, register), `password-reset.service.ts`,
`switch-organization.service.ts`, `keycloak-auth.service.ts` (tenant-OIDC
callback), `tenant-auth.service.ts` (org-switch — NOT `mintCliSession`,
which already mints), `invitations.service.ts` (accept-invite),
`incident-share.service.ts` (share-redeem) gains one additive call:
`const { refreshToken } = await this.cliRefresh.mint({ userId, tenantId,
amr, sgen })` immediately after its existing `signSession()` call, and
`refreshToken` joins the existing `accessToken` in that endpoint's response
DTO. `amr`/`tenantId`/`sgen` are already locally available at every one of
these call sites (they're exactly what `signSession()` itself already
needs) — no new lookup.

### Frontend: storage + trigger + concurrency

```ts
// apps/web/src/api/client.ts (additive)
const REFRESH_KEY = 'landfall.refreshToken';
export function setSession(s: { accessToken: string; refreshToken: string }): void {
  setAccessToken(s.accessToken);
  try { window.localStorage.setItem(REFRESH_KEY, s.refreshToken); } catch { /* ignore */ }
}
export function clearSession(): void {
  clearAccessToken();
  try { window.localStorage.removeItem(REFRESH_KEY); } catch { /* ignore */ }
}

let inFlightRefresh: Promise<boolean> | null = null;
async function refreshSession(): Promise<boolean> {
  if (inFlightRefresh) return inFlightRefresh; // same-tab dedup
  inFlightRefresh = (async () => {
    const run = async () => {
      const before = getAccessToken();
      // cross-tab: re-check AFTER acquiring the lock — another tab may have
      // already refreshed while this one waited.
      if (getAccessToken() !== before) return true;
      const rt = window.localStorage.getItem(REFRESH_KEY);
      if (!rt) return false;
      const res = await fetch(`${API_BASE}/auth/session-refresh`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ refreshToken: rt }),
      });
      if (!res.ok) { clearSession(); return false; }
      setSession(await res.json());
      return true;
    };
    return 'locks' in navigator
      ? navigator.locks.request('landfall-session-refresh', run)
      : run();
  })();
  try { return await inFlightRefresh; } finally { inFlightRefresh = null; }
}
```

`fetchJson`/`fetchVoid` call `refreshSession()` on (and only on) a 401 when a
refresh token is present, retry the original request once on success, and
fall through to today's error-throwing behavior otherwise — a caller with no
refresh token (e.g. a never-refreshed anonymous share view, if one exists)
sees byte-identical behavior to today.

### Sign-out

Phase 1 locates the web app's existing sign-out call site (deferred to
implementation — not yet confirmed which file/endpoint owns it) and adds one
call to a thin new revoke endpoint backed by
`CliRefreshService.revokeByRefreshToken()`, then `clearSession()`
client-side. If no backend sign-out endpoint exists today (session
termination may currently be purely client-side, given a stateless JWT has
nothing to revoke until this feature exists), this is the one place a
genuinely new, small endpoint is unavoidable — sized and confirmed during
Phase 1, not assumed here.

## Complexity Tracking

*No violations — table omitted.*
