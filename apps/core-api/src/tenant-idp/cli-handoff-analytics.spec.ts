// cli-handoff-analytics.spec.ts: 2026-08-17 analytics fix.
//
// `landfall login` is the CLI-adoption signal and previously emitted nothing.
// The rules under test: exactly one `signin.succeeded { method: 'cli' }` per
// handoff, emitted from the push route only (poll is a second pickup path for
// the SAME login), attributed to the resolved account id, and never emitted
// when the mint itself failed.
import { CliHandoffController } from './cli-handoff.controller';

interface Captured {
  userId: string | null;
  event: string;
  props: Record<string, unknown>;
}

function build(opts: { resolvedUserId?: string | null; mintFails?: boolean } = {}) {
  const captured: Captured[] = [];
  const analytics = {
    enabled: true,
    capture: (userId: string | null, event: string, props: Record<string, unknown>) =>
      captured.push({ userId, event, props }),
  };
  const minted = { token: 'cli.jwt', orgSlug: 'landfall', port: 43117 };
  const auth = {
    mintCliSession: opts.mintFails
      ? () => Promise.reject(new Error('mint exploded'))
      : () => Promise.resolve(minted),
  };
  const me = {
    resolveUserId: () =>
      Promise.resolve('resolvedUserId' in opts ? opts.resolvedUserId : 'user-1'),
  };
  const stored: unknown[] = [];
  const grants = {
    store: (nonce: string, claims: unknown) => {
      stored.push({ nonce, claims });
      return Promise.resolve(undefined);
    },
    redeem: () => Promise.resolve(null),
  };
  const controller = new CliHandoffController(
    auth as never,
    me as never,
    grants as never,
    analytics as never,
  );
  const req = {
    user: { sub: 'user-1', email: 'jhonny@landfalls.ai', issuer: 'native' },
  } as never;
  return { controller, captured, req };
}

describe('CliHandoffController analytics (2026-08-17)', () => {
  it('records one attributed signin.succeeded with method cli per handoff', async () => {
    const { controller, captured, req } = build();
    await controller.cliHandoff({ port: 43117 }, req);
    expect(captured).toEqual([
      { userId: 'user-1', event: 'signin.succeeded', props: { method: 'cli' } },
    ]);
  });

  it('records nothing when the mint itself fails', async () => {
    const { controller, captured, req } = build({ mintFails: true });
    await controller.cliHandoff({ port: 43117 }, req).catch(() => undefined);
    expect(captured).toEqual([]);
  });

  it('degrades to anonymous when the subject resolves to no account', async () => {
    // Pseudonymizing a non-account subject would mint an analytics person that
    // can never be joined to the same human's lf_ pseudonym elsewhere.
    const { controller, captured, req } = build({ resolvedUserId: null });
    await controller.cliHandoff({ port: 43117 }, req);
    expect(captured).toEqual([
      { userId: null, event: 'signin.succeeded', props: { method: 'cli' } },
    ]);
  });

  it('the poll route emits nothing, it is a second pickup of the same login', async () => {
    const { controller, captured } = build();
    await controller.pollCliHandoff({ nonce: 'unknown' }).catch(() => undefined);
    expect(captured).toEqual([]);
  });
});
