import { BadRequestException, HttpException } from '@nestjs/common';
import { SignupGuardService, type FetchLike } from './signup-guard.service';

function build(env: Record<string, string> = {}, secret = '', admit: (scope: string) => boolean = () => true) {
  const config = { aiLimitEnv: env, turnstileSecretKey: secret };
  const scopes: string[] = []; // windows that were SPENT (tryAcquire)
  const window = {
    wouldAdmit: async (scope: string) => admit(scope),
    tryAcquire: async (scope: string) => (scopes.push(scope), admit(scope)),
  };
  return { guard: new SignupGuardService(config as never, window as never), scopes };
}
const ok = (success: boolean): FetchLike => async () => ({ ok: true, json: async () => ({ success }) });
const args = { email: 'a@gmail.com', ip: '1.2.3.4' };

describe('SignupGuardService', () => {
  it('lets an ordinary registration through', async () => {
    await expect(build().guard.check(args)).resolves.toBeUndefined();
  });

  it('refuses a disposable address, and an operator-blocked domain', async () => {
    await expect(build().guard.check({ ...args, email: 'x@mailinator.com' })).rejects.toBeInstanceOf(BadRequestException);
    await expect(build({ SIGNUP_BLOCKED_EMAIL_DOMAINS: 'spam.example' }).guard.check({ ...args, email: 'x@spam.example' })).rejects.toBeInstanceOf(BadRequestException);
  });

  it('keys the limits on the client address and on a hash of the email, never the raw email', async () => {
    const { guard, scopes } = build();
    await guard.check(args);
    expect(scopes).toEqual([expect.stringMatching(/^signup:email:[0-9a-f]{32}$/), 'signup:ip:1.2.3.4']);
    expect(scopes.join()).not.toContain('a@gmail.com');
  });

  it('refuses with 429 when either window is full', async () => {
    const ip = build({}, '', (s) => !s.startsWith('signup:ip:'));
    await expect(ip.guard.check(args)).rejects.toMatchObject({ status: 429 });
    const em = build({}, '', (s) => !s.startsWith('signup:email:'));
    await expect(em.guard.check(args)).rejects.toBeInstanceOf(HttpException);
  });

  it('a refusal on one window spends NOTHING in the other (finding 5)', async () => {
    const ip = build({}, '', (s) => !s.startsWith('signup:ip:'));
    await expect(ip.guard.check(args)).rejects.toMatchObject({ status: 429 });
    expect(ip.scopes).toEqual([]); // before the fix the email slot was already taken
    const em = build({}, '', (s) => !s.startsWith('signup:email:'));
    await expect(em.guard.check(args)).rejects.toMatchObject({ status: 429 });
    expect(em.scopes).toEqual([]);
  });

  it('a request refused earlier (disposable address, failed Turnstile) spends nothing either', async () => {
    const d = build();
    await expect(d.guard.check({ ...args, email: 'x@mailinator.com' })).rejects.toBeInstanceOf(BadRequestException);
    expect(d.scopes).toEqual([]);
    const t = build({}, 's');
    await expect(t.guard.check({ ...args, turnstileToken: 'tok' }, ok(false))).rejects.toBeInstanceOf(BadRequestException);
    expect(t.scopes).toEqual([]);
  });

  describe('Turnstile', () => {
    it('is off with no secret: a missing token does not matter and nothing is fetched', async () => {
      const fetch = jest.fn();
      await expect(build().guard.check(args, fetch as never)).resolves.toBeUndefined();
      expect(fetch).not.toHaveBeenCalled();
    });

    it('with a secret, accepts a token Cloudflare approves', async () => {
      await expect(build({}, 's').guard.check({ ...args, turnstileToken: 'tok' }, ok(true))).resolves.toBeUndefined();
    });

    it.each([[undefined], [''], [123]])('with a secret, refuses a missing or malformed token (%j)', async (token) => {
      await expect(build({}, 's').guard.check({ ...args, turnstileToken: token }, ok(true))).rejects.toBeInstanceOf(BadRequestException);
    });

    it('with a secret, refuses a token Cloudflare rejects, and fails CLOSED when it cannot be reached', async () => {
      await expect(build({}, 's').guard.check({ ...args, turnstileToken: 'tok' }, ok(false))).rejects.toBeInstanceOf(BadRequestException);
      const down: FetchLike = async () => {
        throw new Error('network');
      };
      await expect(build({}, 's').guard.check({ ...args, turnstileToken: 'tok' }, down)).rejects.toBeInstanceOf(BadRequestException);
    });
  });
});
