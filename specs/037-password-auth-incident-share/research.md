# Phase 0 Research: Username/Password Auth + Incident Share

## Decision 1: Password hashing library

**Decision**: `argon2` (argon2id variant), via the `argon2` npm package (native bindings,
actively maintained, used broadly in the Node ecosystem).

**Rationale**: OWASP's current Password Storage Cheat Sheet recommends Argon2id as the first
choice for new applications (memory-hard, tunable, resists GPU/ASIC cracking better than bcrypt
at equivalent settings). No password-hashing library exists in this repo today —
`node:crypto`'s `createHash('sha256')` is used only for hashing high-entropy random tokens
(magic-link tokens, edge tickets), a fundamentally different threat model (attacker cannot
brute-force a 32-byte random token offline the way they can a human-chosen password). This is a
Principle I (buy-over-build) case at the *library* level: adopt a proven, purpose-built primitive
rather than hand-roll password hashing.

**Alternatives considered**:
- `bcrypt` — mature, simpler, no memory-hardness tuning; still OWASP-acceptable as a second
  choice. Rejected in favor of argon2id per current OWASP guidance, but noted as an acceptable
  fallback if `argon2`'s native-module build proves troublesome in the target container images
  (already builds native modules elsewhere in this repo, e.g. Prisma's engine, so precedent
  exists).
- Hand-rolled PBKDF2 via `node:crypto.pbkdf2` — rejected: works, but is exactly the "reinvent
  infra plumbing" pattern Principle I prohibits when a proven library is available.

## Decision 2: Incident-scoped link mechanism (US3 magic link, US4 human share)

**Decision**: Both reuse `EdgeShareService`'s mint/redeem/consume pattern (feature 021): a
short-lived HS256 JWT ticket (distinct audience claim per link type so an agent-share ticket, a
magic-link ticket, and a human-share ticket are never interchangeable), single-use enforced by an
event-sourced `*.ticket.redeemed` timeline entry written under optimistic concurrency.

**Rationale**: This primitive already solves every requirement FR-009/FR-010/FR-014 need
(single-use, time-limited, incident-bound, auditable-via-timeline) and is already proven in
production for the structurally identical agent-share case. Introducing a second, DB-table-based
mechanism (like the current general-purpose `MagicLinkToken`) would duplicate logic for no
benefit — the only reason the *original* magic link used a DB table was that it needed to
survive independent of any single incident (it authenticated into an account generally); once
narrowed to "one incident," the JWT-ticket pattern is a strictly better fit.

**Alternatives considered**: Extending the existing `MagicLinkToken` DB table with a nullable
`incidentId` column. Rejected: mixes two different consumption models (a DB-row-consumed token
vs. a JWT-ticket-consumed-via-timeline-event) in one table, and the JWT pattern is already the
established idiom for incident-scoped access.

## Decision 3: Password-reset token

**Decision**: New `PasswordResetToken` table, structurally identical to the existing
`MagicLinkToken` (email, tokenHash, expiresAt, consumedAt) — but a separate model, not a reused/
repurposed `MagicLinkToken` row.

**Rationale**: Reset is a two-step flow (request → land on a "set new password" form → submit)
whereas the old magic-link verify was a one-step "this token IS your login." Reusing the same
table with a discriminator column would couple two different consumption semantics onto one
model. A second small table matching an already-proven shape is simpler than a shared model with
a purpose flag threaded through every query.

**Alternatives considered**: A generic `SingleUseEmailToken { purpose }` table shared by both
magic-link-successor and reset flows. Rejected as premature generalization — two clear call sites
with different consumption semantics don't yet justify one shared abstraction; the incident-scoped
link already moved off this table (Decision 2), so only reset is left needing it.

## Decision 4: Session issuance path for password login

**Decision**: Extract `MagicLinkService.signSession()` into a small shared helper (e.g.
`libs/auth`'s existing token-verifier neighbor, or a `SessionIssuer` provider in `apps/core-api/src/onboarding`) that both `MagicLinkService` and the new `AuthService` (password login) call, rather than duplicating the `SignJWT`/issuer/secret/TTL logic.

**Rationale**: The session shape (HS256, `LANDFALL_SESSION_ISSUER`, verified by the unchanged
`SessionAuthGuard`) must stay identical regardless of which credential proved the user — the
guard and everything downstream (tenant context, `/me`, realtime) must not need to know or care
whether a session originated from a password login or (formerly) a magic link.

**Alternatives considered**: Duplicate the ~10-line sign helper into the new `AuthService`.
Rejected as a needless drift risk (TTL/issuer/secret handling could silently diverge between the
two call sites over time).

## Decision 5: Throttling values for register/login

**Decision**: Reuse the existing magic-link throttle shape and values as the starting point —
`@Throttle({ default: { limit: 5, ttl: 900_000 } })` (5/15min) for registration (mirrors the
magic-link *request* endpoint, since both create durable side effects — an account vs. an email
send), and `@Throttle({ default: { limit: 10, ttl: 60_000 } })` (10/min, slightly tighter than
magic-link verify's 20/min) for login, per-IP and per-username, since credential-guessing is the
specific risk FR-005 calls out.

**Rationale**: The magic-link throttle values were already a considered, shipped decision for a
structurally similar abuse surface (unauthenticated endpoint reachable by anyone, cost/abuse
risk). Starting from the same order of magnitude avoids inventing new numbers without operational
data to justify them.
