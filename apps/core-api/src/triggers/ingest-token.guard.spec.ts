// ingest-token.guard.spec.ts — regression cover for the defect that made
// `POST /triggers` answer 401 for EVERY token on any RLS-enforcing deployment.
//
// This guard had no test at all, which is how the bug survived: it resolved the
// caller's tenant with a bare
// `prisma.organization.findFirst({ where: { triggerIngestTokenHash } })`. That
// is a PRE-TENANT read — the token is what decides the tenant, so no
// `app.tenant_id` GUC is set yet — and `organizations` is FORCE ROW LEVEL
// SECURITY. Under the least-privilege `landfall_app` role it therefore matched
// ZERO rows for every token, including one minted seconds earlier through the
// admin endpoint. Net effect on dev: no Datadog webhook, CloudWatch alarm or
// Coralogix alert could open an incident at all. Verified live 2026-08-14.
//
// Local dev and CI never caught it because `prisma db push` skips the raw-SQL
// migrations and connects as a superuser, so RLS is inert there. The assertions
// below are therefore about the SHAPE of the call — that the lookup goes through
// migration 0039's SECURITY DEFINER resolver and never through a bare
// organization read — because that shape is the thing RLS punishes and the thing
// a unit test can actually pin.

import { ExecutionContext, UnauthorizedException } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { AuditService } from '@landfall/observability';
import {
  IngestTokenGuard,
  type TriggerIngestRequest,
} from './ingest-token.guard';

const TOKEN = 'f'.repeat(64);
const ORG = { id: '33333333-3333-4333-8333-333333333333', slug: 'acme' };

const hashOf = (value: string) =>
  createHash('sha256').update(value).digest('hex');

function request(token?: string): TriggerIngestRequest {
  return { headers: token === undefined ? {} : { authorization: `Bearer ${token}` } };
}

function contextFor(req: TriggerIngestRequest): ExecutionContext {
  return {
    switchToHttp: () => ({ getRequest: () => req }),
  } as unknown as ExecutionContext;
}

/** Prisma double shaped like the migrated database: the resolver exists, so the
 * lookup lands on `$queryRaw`. `organization.findFirst` is present only so the
 * spec can prove it is never reached. */
function prismaStub(match: typeof ORG | null) {
  const bound: unknown[] = [];
  return {
    bound,
    $queryRaw: jest.fn(async (_strings: unknown, ...values: unknown[]) => {
      bound.push(values[0]);
      return match ? [match] : [];
    }),
    organization: { findFirst: jest.fn(async () => match) },
  };
}

function build(match: typeof ORG | null) {
  const prisma = prismaStub(match);
  const record = jest.fn(async () => undefined);
  const guard = new IngestTokenGuard(
    prisma as never,
    { record } as unknown as AuditService,
  );
  return { guard, prisma, record };
}

describe('IngestTokenGuard', () => {
  it('resolves the tenant through the SECURITY DEFINER resolver, not a bare organization read', async () => {
    const { guard, prisma } = build(ORG);
    const req = request(TOKEN);

    await expect(guard.canActivate(contextFor(req))).resolves.toBe(true);

    expect(req.triggerOrg).toEqual({ id: ORG.id, slug: ORG.slug });
    expect(prisma.$queryRaw).toHaveBeenCalledTimes(1);
    // This is the regression assertion. A bare findFirst here is the defect.
    expect(prisma.organization.findFirst).not.toHaveBeenCalled();
  });

  it('matches on the SHA-256 hash, never on the raw token', async () => {
    const { guard, prisma } = build(ORG);

    await guard.canActivate(contextFor(request(TOKEN)));

    expect(prisma.bound).toEqual([hashOf(TOKEN)]);
    expect(prisma.bound[0]).not.toBe(TOKEN);
    expect(prisma.bound[0]).toMatch(/^[0-9a-f]{64}$/);
  });

  it('refuses a token matching no organization', async () => {
    const { guard, record } = build(null);

    await expect(
      guard.canActivate(contextFor(request(TOKEN))),
    ).rejects.toBeInstanceOf(UnauthorizedException);

    expect(record).toHaveBeenCalled();
  });

  it('refuses a missing token without querying at all', async () => {
    const { guard, prisma } = build(ORG);

    await expect(
      guard.canActivate(contextFor(request(undefined))),
    ).rejects.toBeInstanceOf(UnauthorizedException);

    expect(prisma.$queryRaw).not.toHaveBeenCalled();
  });

  it('a resolver that returns no rows is a refusal, never an undefined tenant downstream', async () => {
    // The failure mode this pins: `undefined` slipping past a `=== null` test
    // and reaching the controller as `req.triggerOrg === undefined`, which would
    // then ingest into no tenant.
    const { guard } = build(null);
    const req = request(TOKEN);

    await expect(guard.canActivate(contextFor(req))).rejects.toBeInstanceOf(
      UnauthorizedException,
    );

    expect(req.triggerOrg).toBeUndefined();
  });
});
