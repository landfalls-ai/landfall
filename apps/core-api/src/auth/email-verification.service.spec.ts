import { GoneException, HttpException } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { EmailVerificationService } from './email-verification.service';

function build(opts: { verified?: boolean; admit?: boolean } = {}) {
  const tokens: Array<{ id: string; tokenHash: string; userId: string; email: string; expiresAt: Date; consumedAt: Date | null }> = [];
  const users = new Map([['u1', { email: 'a@b.co', emailVerified: opts.verified ?? false }]]);
  const sent: Array<{ to: string; email: { text: string } }> = [];
  const prisma = {
    emailVerificationToken: {
      updateMany: async ({ where, data }: { where: { userId: string; consumedAt: null }; data: { consumedAt: Date } }) => {
        for (const t of tokens) if (t.userId === where.userId && t.consumedAt === null) t.consumedAt = data.consumedAt;
      },
      create: async ({ data }: { data: { userId: string; email: string; tokenHash: string; expiresAt: Date } }) => void tokens.push({ id: `t${tokens.length}`, consumedAt: null, ...data }),
      findUnique: async ({ where }: { where: { tokenHash: string } }) => tokens.find((t) => t.tokenHash === where.tokenHash) ?? null,
      update: async ({ where, data }: { where: { id: string }; data: { consumedAt: Date } }) => Object.assign(tokens.find((t) => t.id === where.id)!, data),
    },
    user: {
      findUnique: async ({ where }: { where: { id: string } }) => users.get(where.id) ?? null,
      update: async ({ where, data }: { where: { id: string }; data: { emailVerified: boolean } }) => Object.assign(users.get(where.id)!, data),
    },
    userIdentity: { updateMany: async () => ({ count: 1 }) },
    $transaction: async (ops: Array<Promise<unknown>>) => Promise.all(ops),
  };
  const mailer = { send: async (to: string, email: { text: string }) => void sent.push({ to, email }) };
  const window = { tryAcquire: async () => opts.admit ?? true };
  const svc = new EmailVerificationService({ webBaseUrl: 'https://app.test' } as never, prisma as never, mailer as never, window as never);
  return { svc, tokens, users, sent };
}

const tokenFromMail = (text: string) => /token=([0-9a-f]{64})/.exec(text)![1];

describe('EmailVerificationService', () => {
  it('sends a link whose token is stored only as a hash', async () => {
    const { svc, tokens, sent } = build();
    await svc.send('u1', 'a@b.co');
    const raw = tokenFromMail(sent[0].email.text);
    expect(tokens[0].tokenHash).toBe(createHash('sha256').update(raw).digest('hex'));
    expect(JSON.stringify(tokens)).not.toContain(raw);
  });

  it('verifies once: the account becomes verified and the same link cannot be used again', async () => {
    const { svc, users, sent } = build();
    await svc.send('u1', 'a@b.co');
    const raw = tokenFromMail(sent[0].email.text);
    await expect(svc.verify(raw)).resolves.toEqual({ verified: true });
    expect(users.get('u1')!.emailVerified).toBe(true);
    await expect(svc.verify(raw)).rejects.toBeInstanceOf(GoneException);
  });

  it('refuses an unknown token and an expired one', async () => {
    const { svc, tokens, sent } = build();
    await expect(svc.verify('f'.repeat(64))).rejects.toBeInstanceOf(GoneException);
    await svc.send('u1', 'a@b.co');
    tokens[0].expiresAt = new Date(Date.now() - 1000);
    await expect(svc.verify(tokenFromMail(sent[0].email.text))).rejects.toBeInstanceOf(GoneException);
  });

  it('send never throws, so it can never fail a registration', async () => {
    const { svc } = build();
    (svc as unknown as { prisma: unknown }).prisma = { emailVerificationToken: { create: async () => { throw new Error('db'); } } };
    await expect(svc.send('u1', 'a@b.co')).resolves.toBeUndefined();
  });

  it('issuing a new link retires the older ones: only the newest works (finding 9)', async () => {
    const { svc, sent } = build();
    await svc.send('u1', 'a@b.co');
    await svc.send('u1', 'a@b.co');
    const [first, second] = sent.map((m) => tokenFromMail(m.email.text));
    await expect(svc.verify(first)).rejects.toBeInstanceOf(GoneException);
    await expect(svc.verify(second)).resolves.toEqual({ verified: true });
  });

  it('refuses a link whose address is no longer the account address, and leaves the account unverified (finding 9)', async () => {
    const { svc, users, sent } = build();
    await svc.send('u1', 'a@b.co');
    users.get('u1')!.email = 'new@b.co'; // the address changed after the link was sent
    await expect(svc.verify(tokenFromMail(sent[0].email.text))).rejects.toBeInstanceOf(GoneException);
    expect(users.get('u1')!.emailVerified).toBe(false);
  });

  it('compares the address without regard to case', async () => {
    const { svc, users, sent } = build();
    await svc.send('u1', 'A@B.co');
    users.get('u1')!.email = 'a@b.co';
    await expect(svc.verify(tokenFromMail(sent[0].email.text))).resolves.toEqual({ verified: true });
  });

  it('resend sends for an unverified user, does nothing for a verified one, and is limited to a few an hour', async () => {
    const a = build();
    await a.svc.resend('u1');
    expect(a.sent).toHaveLength(1);
    const b = build({ verified: true });
    await b.svc.resend('u1');
    expect(b.sent).toHaveLength(0);
    await expect(build({ admit: false }).svc.resend('u1')).rejects.toBeInstanceOf(HttpException);
  });
});
