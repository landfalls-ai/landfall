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

/** Sign in with email + password (US2). */
export const LoginSchema = z.object({
  email: z.string().email(),
  password: z.string(),
});
export type Login = z.infer<typeof LoginSchema>;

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
