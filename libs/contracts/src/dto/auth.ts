import { z } from 'zod';

/**
 * Native email+password auth (feature 037). Email is the sole login
 * identifier — reuses the existing unique, case-insensitive User.email, no
 * separate username/handle concept.
 */

/** Register a new native account (US1). Minimum length only — no composition
 * rules, per current OWASP guidance (length is the strongest predictor of
 * password strength; composition rules push users toward predictable patterns). */
export const RegisterSchema = z.object({
  email: z.string().email(),
  password: z.string().min(12).max(256),
});
export type Register = z.infer<typeof RegisterSchema>;

/**
 * Set the FIRST password on the caller's own, already-authenticated account
 * (2026-10-10, the replacement for the account-takeover "claim" branch
 * `register()` used to allow — see `AuthService.register`'s own header).
 * No email: the caller is identified by their session, not by a submitted
 * address.
 */
export const SetInitialPasswordSchema = z.object({
  password: z.string().min(12).max(256),
});
export type SetInitialPassword = z.infer<typeof SetInitialPasswordSchema>;

/**
 * Sign in with email + password (US2).
 *
 * Feature 045 adds `orgSlug`, and it is OPTIONAL on purpose. When it is
 * absent the behaviour is byte-for-byte what it was before that feature: an
 * unpinned native session (FR-020/FR-021). When it is present, the branch is
 * re-resolved server-side for that organization and the minted session is
 * PINNED to it — which is what lets a later visit answer "which organization"
 * from the session instead of from browser storage (FR-023).
 */
export const LoginSchema = z.object({
  email: z.string().email(),
  password: z.string(),
  orgSlug: z.string().min(1).max(128).optional(),
});
export type Login = z.infer<typeof LoginSchema>;

/**
 * Change which organization the current session is pinned to (feature 045,
 * FR-025) — a DISTINCT action from signing out.
 */
export const SwitchOrganizationSchema = z.object({
  slug: z.string().min(1).max(128),
});
export type SwitchOrganization = z.infer<typeof SwitchOrganizationSchema>;

/**
 * Either a re-minted session pinned to the target, or an instruction to
 * authenticate there through that organization's own branch.
 *
 * `accessToken: null` is not a failure. It is the case where re-minting would
 * be a privilege widening — a password-authenticated person must not walk into
 * an SSO-required or internal organization by asking nicely — so the browser is
 * sent through that organization's branch instead.
 */
export const SwitchOrganizationViewSchema = z.object({
  accessToken: z.string().nullable(),
  /** feature 114: present exactly when accessToken is (a re-mint) — same
   * silent-refresh companion every other session-issuing response carries. */
  refreshToken: z.string().optional(),
  orgSlug: z.string(),
  startUrl: z.string().optional(),
});
export type SwitchOrganizationView = z.infer<typeof SwitchOrganizationViewSchema>;

/** Request a password-reset link (US5). Always resolves the same way
 * regardless of whether the email is registered (no account enumeration). */
export const PasswordResetRequestSchema = z.object({
  email: z.string().email(),
});
export type PasswordResetRequest = z.infer<typeof PasswordResetRequestSchema>;

/** Confirm a password reset with the emailed token + a new password (US5). */
export const PasswordResetConfirmSchema = z.object({
  token: z.string(),
  password: z.string().min(12).max(256),
});
export type PasswordResetConfirm = z.infer<typeof PasswordResetConfirmSchema>;

/**
 * Dev-only, flag-gated passwordless login for the automated UX-audit routine
 * (issue #306). No password field exists anywhere in this contract — the
 * caller authenticates via the `X-Service-Token` header instead, checked by
 * `DevServiceLoginGuard` before this body is ever read.
 */
export const DevServiceSessionSchema = z.object({
  email: z.string().email(),
});
export type DevServiceSession = z.infer<typeof DevServiceSessionSchema>;
