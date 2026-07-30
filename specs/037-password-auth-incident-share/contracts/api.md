# Phase 1 Contracts: Username/Password Auth + Incident Share

REST endpoints on `apps/core-api`, contracts defined as Zod schemas in `libs/contracts/src/dto/`
(existing convention — see `onboarding.ts`). All responses follow the existing non-enumeration
convention already established by magic-link (`onboarding.ts`'s `MagicLinkRequestSchema`
contract): register/reset-request endpoints return a generic 202/200 regardless of whether the
email is already taken/known, to avoid account enumeration.

## `libs/contracts/src/dto/auth.ts` (new file)

```ts
export const RegisterSchema = z.object({
  email: z.string().email(),
  password: z.string().min(12).max(256), // FR-001 minimum strength — length-based, no
                                          // composition rules (per current OWASP guidance)
});
export type Register = z.infer<typeof RegisterSchema>;

export const LoginSchema = z.object({
  email: z.string().email(),
  password: z.string(),
});
export type Login = z.infer<typeof LoginSchema>;

export const PasswordResetRequestSchema = z.object({
  email: z.string().email(),
});
export type PasswordResetRequest = z.infer<typeof PasswordResetRequestSchema>;

export const PasswordResetConfirmSchema = z.object({
  token: z.string(),
  password: z.string().min(12).max(256),
});
export type PasswordResetConfirm = z.infer<typeof PasswordResetConfirmSchema>;
```

`VerifyResultSchema` (existing, in `onboarding.ts`) is reused unchanged as the response shape for
both register and login — `{ accessToken, user, memberships }` — since downstream web code
already knows how to consume it.

## Endpoints

### `POST /auth/register` (US1)

- Body: `RegisterSchema`.
- 201 + `VerifyResultSchema` body on success (immediately signed in, per FR-001/SC-001).
- 409-shaped-as-generic-4xx per FR-002 wording ("clear already-registered message") — spec
  explicitly asks for a clear message here (unlike login), so this is the one intentional
  exception to non-enumeration, matching FR-002's own text.
- Throttled per IP (Research Decision 5).

### `POST /auth/login` (US2)

- Body: `LoginSchema`.
- 200 + `VerifyResultSchema` on success.
- 401 generic "invalid credentials" on any failure (wrong password OR unknown email OR
  `passwordHash` null) — FR-004.
- Throttled per IP and per email (Research Decision 5).

### `POST /auth/password-reset` (US5 request)

- Body: `PasswordResetRequestSchema`.
- Always 202, regardless of whether the email is registered (FR-016) — same shape as the
  existing `POST /onboarding/magic-link` contract.
- Throttled identically to magic-link request.

### `POST /auth/password-reset/confirm` (US5 confirm)

- Body: `PasswordResetConfirmSchema`.
- 200 + `VerifyResultSchema` (reset immediately signs the user in, consistent with register)
  on success.
- 410 Gone if the token is invalid/expired/already-used — matches the existing magic-link/edge
  ticket 410 contract exactly (FR-019).

### `POST /o/:slug/incidents/:incidentId/share` (US4, guarded — member-authorized)

- No body.
- 201 + `{ shareUrl: string, expiresAt: string }` — same response shape as
  `EdgeShareService.mint` minus the agent-specific `instructions` field (this is a human link,
  not a paste-into-agent block).
- Guarded by `SessionAuthGuard` + the existing incident-membership authorization check (same
  guard chain `edge.controller.ts`'s mint route already uses).

### `POST /o/:slug/incidents/:incidentId/share/redeem` (US3 + US4 redemption, unguarded — the ticket is the credential)

- Body: `{ ticket: string, guestDisplayName?: string }` — mirrors
  `EdgeShareService.redeem`'s existing signature exactly.
- 200 + a Landfall session token (member) or guest edge-session token (guest, gated by
  `guestJoinEnabled`) — same two-branch response `EdgeShareService.redeem` already returns.
- 410 Gone on invalid/expired/already-used ticket.
- 403 `guest_join_disabled` if a guest-shaped redemption is attempted while the org's setting is
  off — identical to today's `EdgeShareService.redeem` behavior.

### `POST /onboarding/magic-link` and `POST /onboarding/verify` (existing — narrowed per US3)

- No longer mintable by an unauthenticated visitor for general account sign-in. Narrowed to be
  invoked internally when an incident is created (mints a `landfall-incident-invite-ticket` for
  the incident's intended recipient, delivered by email using the same
  `MagicLinkService`-owned SMTP transport). Exact call site (who is "the intended recipient" at
  incident-creation time — the creator themselves, an assignee, or an on-call responder) is an
  implementation-task-level decision flagged for `/speckit-tasks`, since it depends on how
  incidents get their initial member set today (`incidents.service.ts` — not yet inspected in
  this plan).
