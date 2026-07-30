# Phase 1 Data Model: Username/Password Auth + Incident Share

## Changed entity: `User` (`libs/persistence/prisma/schema.prisma`)

```prisma
model User {
  id            String   @id @default(uuid(7)) @db.Uuid
  keycloakSub   String   @unique @map("keycloak_sub")
  email         String   @unique @db.Citext
  displayName   String?  @map("display_name")
  emailVerified Boolean  @default(false) @map("email_verified")
  passwordHash  String?  @map("password_hash")   // NEW — nullable: Keycloak-SSO and
                                                  // magic-link-only users never set one.
  createdAt     DateTime @default(now()) @map("created_at") @db.Timestamptz(6)
  ...
}
```

- `passwordHash` is `null` until a user registers with (or later sets) a password. A `null`
  value MUST always reject password-login attempts for that account (never treat null/empty as
  "any password matches").
- No new identity/username field — `email` (already unique, `citext`, case-insensitive) is the
  login identifier, per the confirmed clarification.
- Registration upserts/creates a `User` the same way `MagicLinkService.verify()` does today:
  `keycloakSub: 'native:' + randomUUID()`. If a `User` row already exists for that email (e.g.
  created previously via magic-link or invitation) with `passwordHash: null`, registration SETS
  the password hash on the existing row rather than erroring — a person who signed up via
  magic-link before this feature shipped can "claim" a password on their existing account. (This
  is a reasonable default per the spec's Assumptions; FR-002 governs the case where a
  `passwordHash` is already set — that's the real "already registered" rejection.)

## New entity: `PasswordResetToken`

```prisma
model PasswordResetToken {
  id         String    @id @default(uuid(7)) @db.Uuid
  email      String    @db.Citext
  tokenHash  String    @unique @map("token_hash")
  expiresAt  DateTime  @map("expires_at") @db.Timestamptz(6)
  consumedAt DateTime? @map("consumed_at") @db.Timestamptz(6)
  createdAt  DateTime  @default(now()) @map("created_at") @db.Timestamptz(6)

  @@index([email])
  @@map("password_reset_tokens")
}
```

Structurally identical to `MagicLinkToken` — same request/verify/consume shape, same
15-minute TTL convention, same "raw token emailed, only the hash persisted" pattern.

## Unchanged entity, reused as-is: `MagicLinkToken`

No schema change. Semantically narrowed at the application layer only: after this feature, a
`MagicLinkToken` row is created exclusively as a byproduct of incident creation (US3), not
general "sign in to your account" requests. See Key Entities below — the *incident binding* for
US3/US4 does not live in this table (it lives in the JWT ticket claims), so `MagicLinkToken`
itself needs no new column; it continues to answer only "is this raw token valid, unconsumed,
unexpired for this email."

Whether the pre-existing `POST /onboarding/magic-link` + `/onboarding/verify` general-account-
login endpoints are removed outright or kept-but-unused-by-the-UI is an implementation-task-level
decision, not a data-model one — flagged for `/speckit-tasks`.

## New concept (not a table): Incident-scoped access ticket

A short-lived HS256 JWT, modeled exactly on `EdgeShareService`'s existing ticket shape:

| Claim | Value |
|---|---|
| `sub` | the minting member's user id (US4) — or, for an auto-minted US3 invite, the incident creator's user id |
| `aud` | a NEW, distinct audience per link type — e.g. `landfall-incident-invite-ticket` (US3) and `landfall-human-share-ticket` (US4) — never `landfall-edge-ticket`, so link types can't be redeemed against each other's endpoints |
| `slug`, `incidentId` | tenant org slug + the bound incident — checked on redeem, exactly like `EdgeShareService.redeem` |
| `jti` | single-use marker, checked/consumed via an event-sourced timeline entry (e.g. `incident.invite.redeemed` / `incident.share.redeemed`), same optimistic-concurrency pattern as `edge.ticket.redeemed` |
| exp | 15 minutes, matching the existing magic-link/edge-ticket TTL convention |

Redemption issues a normal Landfall session (if the redeemer authenticates as an existing member)
or a guest edge-style session (if `guestJoinEnabled` and the redeemer supplies a display name) —
reusing the exact two branches `EdgeShareService.redeem` already implements.

## Key Entities (from spec.md, mapped to concrete shapes above)

- **User account credential** → `User.passwordHash` (new nullable column).
- **Incident-scoped access link** → JWT ticket, audience `landfall-incident-invite-ticket`
  (US3).
- **Incident share link** → JWT ticket, audience `landfall-human-share-ticket` (US4).
- **Password-reset link** → `PasswordResetToken` row + raw token in the emailed URL (US5).
