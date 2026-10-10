// set-initial-password.spec.ts (2026-10-10): the invited/SCIM/tenant-IdP-JIT
// replacement for the account-takeover "claim" branch `register()` used to
// allow — see `AuthService.register`'s and `AuthService.setInitialPassword`'s
// own headers. The caller is identified by an already-resolved `userId`
// (the controller only reaches this after `SessionAuthGuard` verifies a real
// session), never by a submitted email — that is the whole point.
import { AuthService } from './auth.service';

const PASSWORD = 'correct-horse-battery-staple';

type UserRow = { id: string; email: string; passwordHash: string | null };

function build(user: UserRow | null) {
  const writes: { op: 'update'; data: Record<string, unknown> }[] = [];
  const prisma = {
    user: {
      findUnique: () => Promise.resolve(user),
      update: ({ data }: { data: Record<string, unknown> }) => {
        writes.push({ op: 'update', data });
        return Promise.resolve({ ...user, ...data });
      },
    },
  };
  const auth = new AuthService(
    prisma as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
  );
  return { auth, writes };
}

describe('setInitialPassword (2026-10-10 invitation-fix follow-up)', () => {
  it('sets the password on the caller\'s own passwordless account', async () => {
    const { auth, writes } = build({ id: 'u-invitee', email: 'a@b.com', passwordHash: null });
    await auth.setInitialPassword('u-invitee', PASSWORD);

    expect(writes).toHaveLength(1);
    expect(writes[0].data.passwordHash).toEqual(expect.stringContaining('$argon2id$'));
  });

  it('refuses with 409 when the account already has a password, and writes nothing', async () => {
    const { auth, writes } = build({
      id: 'u-has-one',
      email: 'a@b.com',
      passwordHash: '$argon2id$existing',
    });

    await expect(auth.setInitialPassword('u-has-one', PASSWORD)).rejects.toMatchObject({
      status: 409,
    });
    expect(writes).toEqual([]);
  });

  it('refuses when the resolved userId does not match a real account', async () => {
    const { auth, writes } = build(null);

    await expect(auth.setInitialPassword('u-ghost', PASSWORD)).rejects.toMatchObject({
      status: 401,
    });
    expect(writes).toEqual([]);
  });
});
