// signin-analytics.spec.ts — feature 102, US1 (T017/T019).
//
// Sign-in is now recorded, and the recorded FAILURE reason distinguishes a wrong
// password from an unknown organization from an SSO-only organization.
//
// That distinction is exactly the thing feature 045 went out of its way to hide
// from the client: an unknown organization must be byte-identical to a wrong
// password, or the sign-in screen becomes an oracle for which organizations
// exist. This suite exists to prove that adding analytics did not leak it.
//
// So there are two halves here, and the second matters more than the first:
//   1. the right reason is RECORDED
//   2. the response is UNCHANGED — same status, same message, same shape
import { AuthService } from './auth.service';

const PASSWORD = 'correct-horse-battery-staple';

interface Captured {
  userId: string | null;
  event: string;
  props: Record<string, unknown>;
}

function build(opts: {
  /** A user row, or null for "no such email". */
  user?: { id: string; email: string; passwordHash: string | null; emailVerified: boolean } | null;
  /** What `resolveBranch` reports for the named slug. */
  branch?: { organization: unknown; resolution: { branches: { kind: string }[] } };
}) {
  const captured: Captured[] = [];
  const analytics = {
    enabled: true,
    capture: (userId: string | null, event: string, props: Record<string, unknown>) =>
      captured.push({ userId, event, props }),
  };
  const prisma = {
    user: { findUnique: () => Promise.resolve(opts.user ?? null) },
  };
  const sessions = {
    issue: () => Promise.resolve({ accessToken: 'token' }),
  };
  const branches = {
    resolveBranch: () =>
      Promise.resolve(opts.branch ?? { organization: null, resolution: { branches: [{ kind: 'password' }] } }),
  };
  const organizations = {
    listForUser: () => Promise.resolve([]),
    listMembershipsForUser: () => Promise.resolve([]),
  };
  // feature 114: AuthService now also mints a refresh token.
  const cliRefresh = {
    mint: () => Promise.resolve({ refreshToken: 'refresh-token', expiresAt: new Date() }),
  };
  const auth = new AuthService(
    prisma as never,
    sessions as never,
    branches as never,
    organizations as never,
    analytics as never,
    cliRefresh as never,
  );
  return { auth, captured };
}

/** Every observable property of a rejection, so a change in ANY of them fails.
 *
 * The `succeeded` flag is set INSIDE the try and checked after it: throwing the
 * sentinel in there would be caught by this function's own catch and returned as
 * if it were the rejection under test, which silently turns "the call
 * unexpectedly succeeded" into a passing assertion. */
async function rejection(fn: () => Promise<unknown>) {
  let succeeded = false;
  let captured: unknown;
  try {
    await fn();
    succeeded = true;
  } catch (err) {
    captured = err;
  }
  if (succeeded) throw new Error('expected a rejection but the call succeeded');
  const e = captured as { status?: number; message?: string; response?: unknown; name?: string };
  return {
    name: e.name,
    status: e.status,
    message: e.message,
    response: JSON.stringify(e.response ?? null),
  };
}

describe('sign-in analytics (feature 102 US1)', () => {
  describe('records the true reason, internally', () => {
    it('a wrong password is invalid_credentials', async () => {
      const { auth, captured } = build({
        user: { id: 'u1', email: 'a@b.com', passwordHash: 'not-a-real-hash', emailVerified: true },
      });
      await rejection(() => auth.login('a@b.com', 'wrong', undefined));
      const failed = captured.find((c) => c.event === 'signin.failed');
      expect(failed?.props).toEqual({ method: 'password', reason: 'invalid_credentials' });
    });

    it('an unknown email is also invalid_credentials, not a separate class', async () => {
      // Deliberate: the server knows, but recording "no such account" would make
      // the analytics vocabulary itself an account-existence oracle for anyone
      // who can read a dashboard.
      const { auth, captured } = build({ user: null });
      await rejection(() => auth.login('nobody@b.com', PASSWORD, undefined));
      expect(captured.find((c) => c.event === 'signin.failed')?.props).toEqual({
        method: 'password',
        reason: 'invalid_credentials',
      });
    });

    it('an unknown organization is unknown_organization', async () => {
      const { auth, captured } = build({
        user: { id: 'u1', email: 'a@b.com', passwordHash: 'h', emailVerified: true },
        branch: { organization: null, resolution: { branches: [{ kind: 'password' }] } },
      });
      await rejection(() => auth.login('a@b.com', PASSWORD, 'no-such-org'));
      expect(captured.find((c) => c.event === 'signin.failed')?.props).toEqual({
        method: 'password',
        reason: 'unknown_organization',
      });
    });

    it('an SSO-only organization is sso_required', async () => {
      const { auth, captured } = build({
        user: { id: 'u1', email: 'a@b.com', passwordHash: 'h', emailVerified: true },
        branch: { organization: { id: 't1', sessionGeneration: 1 }, resolution: { branches: [{ kind: 'tenant-oidc' }] } },
      });
      await rejection(() => auth.login('a@b.com', PASSWORD, 'sso-org'));
      expect(captured.find((c) => c.event === 'signin.failed')?.props).toEqual({
        method: 'password',
        reason: 'sso_required',
      });
    });

    it('an attempt is recorded before the outcome is known', async () => {
      const { auth, captured } = build({ user: null });
      await rejection(() => auth.login('nobody@b.com', PASSWORD, undefined));
      expect(captured[0].event).toBe('signin.attempted');
      expect(captured[0].userId).toBeNull();
    });

    it('a failure is never attributed to a person, even a known one', async () => {
      // This request proved nothing about who is at the keyboard. Attributing it
      // would let anyone who knows an email address generate activity under that
      // person's pseudonym.
      const { auth, captured } = build({
        user: { id: 'u1', email: 'a@b.com', passwordHash: 'h', emailVerified: true },
      });
      await rejection(() => auth.login('a@b.com', 'wrong', undefined));
      expect(captured.every((c) => c.userId === null)).toBe(true);
    });
  });

  // THE IMPORTANT HALF. Feature 045's FR: these two must be indistinguishable.
  describe('the reason never reaches the client (feature 045)', () => {
    it('a wrong password and an unknown organization reject identically', async () => {
      const wrongPassword = build({
        user: { id: 'u1', email: 'a@b.com', passwordHash: 'h', emailVerified: true },
      });
      const unknownOrg = build({
        user: { id: 'u1', email: 'a@b.com', passwordHash: 'h', emailVerified: true },
        branch: { organization: null, resolution: { branches: [{ kind: 'password' }] } },
      });

      const a = await rejection(() => wrongPassword.auth.login('a@b.com', 'wrong', undefined));
      const b = await rejection(() => unknownOrg.auth.login('a@b.com', PASSWORD, 'no-such-org'));

      expect(a).toEqual(b);

      // ...and they were nonetheless recorded differently, which is the whole
      // point: the server distinguishes them, the client cannot.
      expect(wrongPassword.captured.find((c) => c.event === 'signin.failed')?.props).not.toEqual(
        unknownOrg.captured.find((c) => c.event === 'signin.failed')?.props,
      );
    });

    it('an unknown email rejects identically to a wrong password', async () => {
      const unknownEmail = build({ user: null });
      const wrongPassword = build({
        user: { id: 'u1', email: 'a@b.com', passwordHash: 'h', emailVerified: true },
      });
      const a = await rejection(() => unknownEmail.auth.login('nobody@b.com', PASSWORD, undefined));
      const b = await rejection(() => wrongPassword.auth.login('a@b.com', 'wrong', undefined));
      expect(a).toEqual(b);
    });

    it('an SSO-only organization rejects identically to a wrong password', async () => {
      const ssoOnly = build({
        user: { id: 'u1', email: 'a@b.com', passwordHash: 'h', emailVerified: true },
        branch: { organization: { id: 't1', sessionGeneration: 1 }, resolution: { branches: [{ kind: 'tenant-oidc' }] } },
      });
      const wrongPassword = build({
        user: { id: 'u1', email: 'a@b.com', passwordHash: 'h', emailVerified: true },
      });
      const a = await rejection(() => ssoOnly.auth.login('a@b.com', PASSWORD, 'sso-org'));
      const b = await rejection(() => wrongPassword.auth.login('a@b.com', 'wrong', undefined));
      expect(a).toEqual(b);
    });
  });
});
