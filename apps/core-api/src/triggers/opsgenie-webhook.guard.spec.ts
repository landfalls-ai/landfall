// opsgenie-webhook.guard.spec.ts — task #381 / tasks.md T005 (+ the T025/T026
// hardening assertions, which are properties of this guard rather than of any
// route that uses it).
//
// What is worth proving here is not "a good secret works" — it is the four ways
// this class of endpoint goes wrong:
//
//   * it refuses every way a delivery can fail to authenticate, and refuses
//     IDENTICALLY, so the route is not an organization-enumeration oracle;
//   * a structurally-invalid header costs ZERO database reads, so an
//     unauthenticated flood never reaches Postgres;
//   * an organization that has never been issued a secret (NULL column) refuses
//     exactly as a wrong secret does — no NULL match, ever;
//   * a failing audit write never turns a clean 401 into a 500.

import { ExecutionContext, UnauthorizedException } from '@nestjs/common';
import { createHash } from 'node:crypto';
import {
  MAX_SECRET_HEADER_LENGTH,
  OG_AUDIT_SOURCE,
  OPSGENIE_SECRET_HEADER,
  OpsgenieWebhookGuard,
  type OpsgenieWebhookRequest,
} from './opsgenie-webhook.guard';
import { WebhookRejectionAudit } from './webhook-rejection-audit';

const SECRET = 'a3f1c0de4b5a6978e1d2c3b4a5960718293a4b5c6d7e8f9012345678abcdef01';
// A real UUID: `withTenant` refuses anything else downstream, which is part of
// the tenant-isolation guard rail this endpoint rides on.
const ORG = { id: '22222222-2222-4222-8222-222222222222', slug: 'acme' };

const hashOf = (value: string) =>
  createHash('sha256').update(value).digest('hex');

function request(
  secret?: string | string[],
  ip = '203.0.113.7',
): OpsgenieWebhookRequest {
  return {
    headers: secret === undefined ? {} : { [OPSGENIE_SECRET_HEADER]: secret },
    ip,
  };
}

function contextFor(request: OpsgenieWebhookRequest): ExecutionContext {
  return {
    switchToHttp: () => ({ getRequest: () => request }),
  } as unknown as ExecutionContext;
}

/** A Prisma double that records every organization lookup it is asked for. */
function prismaStub(match: typeof ORG | null) {
  const calls: unknown[] = [];
  return {
    calls,
    organization: {
      findFirst: jest.fn(async (args: unknown) => {
        calls.push(args);
        return match;
      }),
    },
  };
}

function auditStub() {
  const record = jest.fn(async () => undefined);
  return { record } as unknown as WebhookRejectionAudit & {
    record: jest.Mock;
  };
}

function build(match: typeof ORG | null, audit = auditStub()) {
  const prisma = prismaStub(match);
  const guard = new OpsgenieWebhookGuard(
    prisma as never,
    audit as unknown as WebhookRejectionAudit,
  );
  return { guard, prisma, audit };
}

/** Runs the guard and returns the thrown exception, failing if none was thrown. */
async function refusal(
  guard: OpsgenieWebhookGuard,
  req: OpsgenieWebhookRequest,
): Promise<UnauthorizedException> {
  try {
    await guard.canActivate(contextFor(req));
  } catch (error) {
    return error as UnauthorizedException;
  }
  throw new Error('expected the guard to refuse, but it allowed the request');
}

describe('OpsgenieWebhookGuard', () => {
  describe('a matching secret', () => {
    it('allows the request and attaches the resolved org', async () => {
      const { guard, prisma } = build(ORG);
      const req = request(SECRET);

      await expect(guard.canActivate(contextFor(req))).resolves.toBe(true);

      expect(req.opsgenieOrg).toEqual({ id: ORG.id, slug: ORG.slug });
      // Matched on the HASH, never on the raw secret.
      expect(prisma.organization.findFirst).toHaveBeenCalledWith({
        where: { opsgenieWebhookSecretHash: hashOf(SECRET) },
        select: { id: true, slug: true },
      });
    });

    it('records nothing in the rejection audit', async () => {
      const { guard, audit } = build(ORG);

      await guard.canActivate(contextFor(request(SECRET)));

      expect(audit.record).not.toHaveBeenCalled();
    });

    it('reads a repeated header as its first value', async () => {
      const { guard } = build(ORG);
      const req = request([SECRET, 'decoy']);

      await expect(guard.canActivate(contextFor(req))).resolves.toBe(true);
      expect(req.opsgenieOrg).toEqual(ORG);
    });
  });

  describe('the uniform refusal (FR-003 / T026)', () => {
    // The heart of this spec: every cause must be indistinguishable ON THE WIRE.
    const causes: Array<[string, () => OpsgenieWebhookRequest]> = [
      ['a missing header', () => request(undefined)],
      ['an empty header', () => request('')],
      ['an over-long header', () => request('x'.repeat(MAX_SECRET_HEADER_LENGTH + 1))],
      ['a well-formed secret matching no organization', () => request(SECRET)],
    ];

    it.each(causes)('refuses %s with 401 {"error":"unauthorized"}', async (_label, make) => {
      // `null` match, so even the syntactically perfect secret misses.
      const { guard } = build(null);

      const error = await refusal(guard, make());

      expect(error).toBeInstanceOf(UnauthorizedException);
      expect(error.getStatus()).toBe(401);
      expect(error.getResponse()).toEqual({ error: 'unauthorized' });
    });

    it('produces a BYTE-IDENTICAL body for every cause', async () => {
      const { guard } = build(null);

      const bodies = new Set<string>();
      for (const [, make] of causes) {
        const error = await refusal(guard, make());
        bodies.add(JSON.stringify(error.getResponse()));
      }

      // One distinct body across all four causes, or the endpoint is an oracle.
      expect([...bodies]).toEqual(['{"error":"unauthorized"}']);
    });

    it('never leaks the reason to the caller, only to the audit log', async () => {
      const { guard, audit } = build(null);

      const error = await refusal(guard, request('wrong-secret'));

      expect(JSON.stringify(error.getResponse())).not.toContain('secret');
      expect(audit.record).toHaveBeenCalledWith(
        OG_AUDIT_SOURCE,
        'secret_invalid',
        '203.0.113.7',
      );
    });
  });

  describe('cheap checks run before the database (T025)', () => {
    it.each([
      ['a missing header', undefined],
      ['an empty header', ''],
      ['an over-long header', 'x'.repeat(MAX_SECRET_HEADER_LENGTH + 1)],
    ])('makes ZERO organization lookups for %s', async (_label, secret) => {
      const { guard, prisma } = build(ORG);

      await refusal(guard, request(secret));

      expect(prisma.organization.findFirst).not.toHaveBeenCalled();
      expect(prisma.calls).toHaveLength(0);
    });

    it('makes at most one lookup for a well-formed but wrong secret', async () => {
      const { guard, prisma } = build(null);

      await refusal(guard, request('wrong-secret'));

      expect(prisma.organization.findFirst).toHaveBeenCalledTimes(1);
    });

    it('audits the structural refusals under their own reasons', async () => {
      const { guard, audit } = build(ORG);

      await refusal(guard, request(undefined));
      await refusal(guard, request('x'.repeat(MAX_SECRET_HEADER_LENGTH + 1)));

      expect(audit.record).toHaveBeenNthCalledWith(
        1,
        OG_AUDIT_SOURCE,
        'missing_secret',
        expect.any(String),
      );
      expect(audit.record).toHaveBeenNthCalledWith(
        2,
        OG_AUDIT_SOURCE,
        'malformed_secret',
        expect.any(String),
      );
    });
  });

  describe('it fails closed', () => {
    it('never lets a NULL stored hash match a presented secret', async () => {
      // An organization with `opsgenieWebhookSecretHash = NULL` has had no
      // secret issued. The query must be BY HASH so a NULL column cannot be
      // reached — if this ever became "resolve the org, then compare", a
      // `null === null` branch would admit everyone who guessed a slug.
      const { guard, prisma } = build(null);

      await refusal(guard, request(SECRET));

      const where = (prisma.calls[0] as { where: Record<string, unknown> }).where;
      expect(where).toEqual({ opsgenieWebhookSecretHash: hashOf(SECRET) });
      // The value searched for is a 64-char hex digest — never null/undefined,
      // which is what would make Postgres match the unconfigured rows.
      expect(where.opsgenieWebhookSecretHash).toMatch(/^[0-9a-f]{64}$/);
    });

    it('still returns the clean 401 when the audit write fails', async () => {
      const audit = {
        record: jest.fn(async () => {
          throw new Error('audit store unavailable');
        }),
      } as unknown as WebhookRejectionAudit & { record: jest.Mock };
      const { guard } = build(null, audit);

      // Auditing is best-effort. An audit-store outage must not promote a
      // refusal into a 500 — that would both leak that something internal broke
      // and hand Opsgenie a 5xx worth retrying.
      const error = await refusal(guard, request(SECRET));

      expect(error).toBeInstanceOf(UnauthorizedException);
      expect(error.getResponse()).toEqual({ error: 'unauthorized' });
      expect(audit.record).toHaveBeenCalled();
    });
  });

  describe('the audit source ip', () => {
    it('prefers the first hop of x-forwarded-for', async () => {
      const { guard, audit } = build(null);
      const req = request(SECRET);
      req.headers['x-forwarded-for'] = '198.51.100.9, 10.0.0.1';

      await refusal(guard, req);

      expect(audit.record).toHaveBeenCalledWith(
        OG_AUDIT_SOURCE,
        'secret_invalid',
        '198.51.100.9',
      );
    });

    it('falls back to a stable label when nothing identifies the caller', async () => {
      const { guard, audit } = build(null);

      await refusal(guard, { headers: {} });

      expect(audit.record).toHaveBeenCalledWith(
        OG_AUDIT_SOURCE,
        'missing_secret',
        'unknown',
      );
    });
  });
});
