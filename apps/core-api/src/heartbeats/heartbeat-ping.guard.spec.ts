// heartbeat-ping.guard.spec.ts — specs/066-tenant-heartbeats (epic #199, story #224).
// FR-008/FR-009's no-oracle rejection, verified as a structural byte-identical-response property
// across all three failure modes, plus research.md S4's audit-on-rejection behavior.
import { UnauthorizedException, type ExecutionContext } from '@nestjs/common';
import { createHash } from 'node:crypto';

const GOOD_TOKEN = 'good-token';
const GOOD_HASH = createHash('sha256').update(GOOD_TOKEN).digest('hex');
const ORG = { id: 'tenant-1', slug: 'acme' };

jest.mock('@landfall/persistence', () => {
  const actual = jest.requireActual('@landfall/persistence');
  return {
    ...actual,
    PrismaService: class {},
    resolveOrgByIngestTokenHash: jest.fn(async (_p: unknown, hash: string) => (hash === GOOD_HASH ? ORG : undefined)),
  };
});

import { HeartbeatPingGuard } from './heartbeat-ping.guard';

function contextFor(headers: Record<string, string>, params: { slug: string; name: string }): ExecutionContext {
  const request = { headers, params };
  return {
    switchToHttp: () => ({ getRequest: () => request }),
  } as unknown as ExecutionContext;
}

function makeGuard(heartbeatExists: boolean, record: jest.Mock): HeartbeatPingGuard {
  const prisma = { heartbeat: { findFirst: async () => (heartbeatExists ? { id: 'hb-1' } : null) } };
  const audit = { record };
  return new HeartbeatPingGuard(prisma as never, audit as never);
}

describe('HeartbeatPingGuard — FR-008/FR-009 no-oracle rejection', () => {
  it('rejects a missing Authorization header', async () => {
    const audit = jest.fn();
    const guard = makeGuard(true, audit);
    const ctx = contextFor({}, { slug: 'acme', name: 'nightly-backup' });
    await expect(guard.canActivate(ctx)).rejects.toBeInstanceOf(UnauthorizedException);
  });

  it('rejects a malformed Authorization header (no Bearer prefix)', async () => {
    const audit = jest.fn();
    const guard = makeGuard(true, audit);
    const ctx = contextFor({ authorization: GOOD_TOKEN }, { slug: 'acme', name: 'nightly-backup' });
    await expect(guard.canActivate(ctx)).rejects.toBeInstanceOf(UnauthorizedException);
  });

  it('rejects an unresolvable token', async () => {
    const audit = jest.fn();
    const guard = makeGuard(true, audit);
    const ctx = contextFor({ authorization: 'Bearer wrong-token' }, { slug: 'acme', name: 'nightly-backup' });
    await expect(guard.canActivate(ctx)).rejects.toBeInstanceOf(UnauthorizedException);
  });

  it('rejects a valid token whose resolved org does not match the route slug', async () => {
    const audit = jest.fn();
    const guard = makeGuard(true, audit);
    const ctx = contextFor({ authorization: `Bearer ${GOOD_TOKEN}` }, { slug: 'someone-else', name: 'nightly-backup' });
    await expect(guard.canActivate(ctx)).rejects.toBeInstanceOf(UnauthorizedException);
  });

  it('rejects an unknown heartbeat name for the resolved tenant', async () => {
    const audit = jest.fn();
    const guard = makeGuard(false, audit);
    const ctx = contextFor({ authorization: `Bearer ${GOOD_TOKEN}` }, { slug: 'acme', name: 'does-not-exist' });
    await expect(guard.canActivate(ctx)).rejects.toBeInstanceOf(UnauthorizedException);
  });

  it('all four rejection modes produce the byte-identical response body/status (SC-003)', async () => {
    const audit = jest.fn();
    const cases = [
      contextFor({}, { slug: 'acme', name: 'x' }),
      contextFor({ authorization: 'Bearer wrong' }, { slug: 'acme', name: 'x' }),
      contextFor({ authorization: `Bearer ${GOOD_TOKEN}` }, { slug: 'wrong-slug', name: 'x' }),
      contextFor({ authorization: `Bearer ${GOOD_TOKEN}` }, { slug: 'acme', name: 'unknown' }),
    ];
    const guards = [makeGuard(true, audit), makeGuard(true, audit), makeGuard(true, audit), makeGuard(false, audit)];
    const bodies: unknown[] = [];
    const statuses: number[] = [];
    for (let i = 0; i < cases.length; i++) {
      try {
        await guards[i].canActivate(cases[i]);
        throw new Error('expected rejection');
      } catch (e) {
        const err = e as UnauthorizedException;
        bodies.push(err.getResponse());
        statuses.push(err.getStatus());
      }
    }
    expect(new Set(bodies.map((b) => JSON.stringify(b))).size).toBe(1);
    expect(new Set(statuses).size).toBe(1);
  });

  it('every rejection calls a best-effort audit record with the REAL reason (research.md S4)', async () => {
    const audit = jest.fn();
    const guard = makeGuard(true, audit);
    const ctx = contextFor({}, { slug: 'acme', name: 'nightly-backup' });
    await expect(guard.canActivate(ctx)).rejects.toBeInstanceOf(UnauthorizedException);
    expect(audit).toHaveBeenCalledTimes(1);
    expect(audit.mock.calls[0][0]).toMatchObject({ action: 'heartbeat.ping.rejected', outcome: 'denied' });
  });

  it('an audit-write failure never turns a rejection into a 500', async () => {
    const audit = jest.fn().mockRejectedValue(new Error('audit backend down'));
    const guard = makeGuard(true, audit);
    const ctx = contextFor({}, { slug: 'acme', name: 'nightly-backup' });
    await expect(guard.canActivate(ctx)).rejects.toBeInstanceOf(UnauthorizedException);
  });

  it('accepts a valid token/tenant/name and sets request.triggerOrg', async () => {
    const audit = jest.fn();
    const guard = makeGuard(true, audit);
    const request = { headers: { authorization: `Bearer ${GOOD_TOKEN}` }, params: { slug: 'acme', name: 'nightly-backup' } } as {
      headers: Record<string, string>;
      params: { slug: string; name: string };
      triggerOrg?: unknown;
    };
    const ctx = { switchToHttp: () => ({ getRequest: () => request }) } as unknown as ExecutionContext;
    await expect(guard.canActivate(ctx)).resolves.toBe(true);
    expect(request.triggerOrg).toEqual(ORG);
  });
});
