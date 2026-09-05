// buzz-webhook.guard.spec.ts — feature 20260905-104436-buzz-acp-integration,
// US4 (FR-020). The Buzz mirror of `opsgenie-webhook.guard.spec.ts`.
//
// What is worth proving is not "a good secret works" — it is the ways this
// class of endpoint goes wrong:
//
//   * it refuses every way a delivery can fail to authenticate, and refuses
//     IDENTICALLY, so the route is not an organization-enumeration oracle —
//     including the one cause this guard adds over Opsgenie's, a valid secret
//     presented against another organization's URL;
//   * a structurally-invalid header costs ZERO database reads;
//   * an organization that has never been issued a secret refuses exactly as a
//     wrong secret does;
//   * a failing audit write never turns a clean 401 into a 500.

import { ExecutionContext, UnauthorizedException } from '@nestjs/common';
import { createHash } from 'node:crypto';
import {
  BUZZ_AUDIT_SOURCE,
  BUZZ_SECRET_HEADER,
  BuzzWebhookGuard,
  MAX_BUZZ_SECRET_HEADER_LENGTH,
  type BuzzWebhookRequest,
} from './buzz-webhook.guard';
import { WebhookRejectionAudit } from './webhook-rejection-audit';

const SECRET = 'b7e2d1c0f9a8b7c6d5e4f3a2b1c0d9e8f7a6b5c4d3e2f1a0b9c8d7e6f5a4b3c2';
const ORG = { id: '33333333-3333-4333-8333-333333333333', slug: 'acme' };

const hashOf = (value: string) =>
  createHash('sha256').update(value).digest('hex');

/** `slug: null` builds a request with NO route param at all (the "no slug"
 * cause); omitting it uses the organization's own slug. */
function request(
  secret?: string | string[],
  slug: string | null = ORG.slug,
  ip = '203.0.113.7',
): BuzzWebhookRequest {
  return {
    headers: secret === undefined ? {} : { [BUZZ_SECRET_HEADER]: secret },
    params: slug === null ? {} : { slug },
    ip,
  };
}

function contextFor(request: BuzzWebhookRequest): ExecutionContext {
  return {
    switchToHttp: () => ({ getRequest: () => request }),
  } as unknown as ExecutionContext;
}

/** A Prisma double recording every organization lookup. The lookup goes through
 * migration 0056's SECURITY DEFINER resolver (`$queryRaw`), never a bare
 * `findFirst`, which is kept here only so the zero-reads assertions can prove
 * it is never reached. */
function prismaStub(match: typeof ORG | null) {
  const calls: unknown[] = [];
  const $queryRaw = jest.fn(async (_strings: unknown, ...values: unknown[]) => {
    calls.push(values[0]);
    return match ? [match] : [];
  });
  return {
    calls,
    $queryRaw,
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
  return { record } as unknown as WebhookRejectionAudit & { record: jest.Mock };
}

function build(match: typeof ORG | null, audit = auditStub()) {
  const prisma = prismaStub(match);
  const guard = new BuzzWebhookGuard(
    prisma as never,
    audit as unknown as WebhookRejectionAudit,
  );
  return { guard, prisma, audit };
}

async function refusal(
  guard: BuzzWebhookGuard,
  req: BuzzWebhookRequest,
): Promise<UnauthorizedException> {
  try {
    await guard.canActivate(contextFor(req));
  } catch (error) {
    return error as UnauthorizedException;
  }
  throw new Error('expected the guard to refuse, but it allowed the request');
}

describe('BuzzWebhookGuard', () => {
  describe('a matching secret on its own organization URL', () => {
    it('allows the request and attaches the resolved org', async () => {
      const { guard, prisma } = build(ORG);
      const req = request(SECRET);

      await expect(guard.canActivate(contextFor(req))).resolves.toBe(true);

      expect(req.buzzOrg).toEqual({ id: ORG.id, slug: ORG.slug });
      expect(prisma.$queryRaw).toHaveBeenCalledTimes(1);
      expect(prisma.calls).toEqual([hashOf(SECRET)]);
      expect(prisma.organization.findFirst).not.toHaveBeenCalled();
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
      expect(req.buzzOrg).toEqual(ORG);
    });
  });

  describe('the uniform refusal (FR-020)', () => {
    const causes: Array<[string, () => BuzzWebhookRequest, typeof ORG | null]> = [
      ['a missing header', () => request(undefined), null],
      ['an empty header', () => request(''), null],
      ['an over-long header', () => request('x'.repeat(MAX_BUZZ_SECRET_HEADER_LENGTH + 1)), null],
      ['a well-formed secret matching no organization', () => request(SECRET), null],
      ["a valid secret against another organization's slug", () => request(SECRET, 'someone-else'), ORG],
      ['a valid secret with no slug at all', () => request(SECRET, null), ORG],
    ];

    it.each(causes)('refuses %s with 401 {"error":"unauthorized"}', async (_label, make, match) => {
      const { guard } = build(match);
      const error = await refusal(guard, make());
      expect(error).toBeInstanceOf(UnauthorizedException);
      expect(error.getStatus()).toBe(401);
      expect(error.getResponse()).toEqual({ error: 'unauthorized' });
    });

    it('produces a BYTE-IDENTICAL body for every cause', async () => {
      const bodies = new Set<string>();
      for (const [, make, match] of causes) {
        const { guard } = build(match);
        const error = await refusal(guard, make());
        bodies.add(JSON.stringify(error.getResponse()));
      }
      expect([...bodies]).toEqual(['{"error":"unauthorized"}']);
    });

    it('never leaks the reason to the caller, only to the audit log', async () => {
      const { guard, audit } = build(null);
      const error = await refusal(guard, request('wrong-secret'));
      expect(JSON.stringify(error.getResponse())).not.toContain('secret');
      expect(audit.record).toHaveBeenCalledWith(BUZZ_AUDIT_SOURCE, 'secret_invalid', '203.0.113.7');
    });

    it('files a slug mismatch under the same reason as a wrong secret', async () => {
      // A distinct reason would be harmless on the wire (the body is uniform)
      // but pointless in the audit log: the operator's question is "is someone
      // probing", and both are the same probe.
      const { guard, audit } = build(ORG);
      await refusal(guard, request(SECRET, 'someone-else'));
      expect(audit.record).toHaveBeenCalledWith(BUZZ_AUDIT_SOURCE, 'secret_invalid', expect.any(String));
    });
  });

  describe('cheap checks run before the database', () => {
    it.each([
      ['a missing header', undefined],
      ['an empty header', ''],
      ['an over-long header', 'x'.repeat(MAX_BUZZ_SECRET_HEADER_LENGTH + 1)],
    ])('makes ZERO organization lookups for %s', async (_label, secret) => {
      const { guard, prisma } = build(ORG);
      await refusal(guard, request(secret));
      expect(prisma.$queryRaw).not.toHaveBeenCalled();
      expect(prisma.organization.findFirst).not.toHaveBeenCalled();
      expect(prisma.calls).toHaveLength(0);
    });

    it('makes at most one lookup for a well-formed but wrong secret', async () => {
      const { guard, prisma } = build(null);
      await refusal(guard, request('wrong-secret'));
      expect(prisma.$queryRaw).toHaveBeenCalledTimes(1);
    });

    it('audits the structural refusals under their own reasons', async () => {
      const { guard, audit } = build(ORG);
      await refusal(guard, request(undefined));
      await refusal(guard, request('x'.repeat(MAX_BUZZ_SECRET_HEADER_LENGTH + 1)));
      expect(audit.record).toHaveBeenNthCalledWith(1, BUZZ_AUDIT_SOURCE, 'missing_secret', expect.any(String));
      expect(audit.record).toHaveBeenNthCalledWith(2, BUZZ_AUDIT_SOURCE, 'malformed_secret', expect.any(String));
    });
  });

  describe('it fails closed', () => {
    it('never lets a NULL stored hash match a presented secret', async () => {
      const { guard, prisma } = build(null);
      await refusal(guard, request(SECRET));
      const bound = prisma.calls[0];
      expect(bound).toBe(hashOf(SECRET));
      expect(bound).toMatch(/^[0-9a-f]{64}$/);
    });

    it('still returns the clean 401 when the audit write fails', async () => {
      const audit = {
        record: jest.fn(async () => {
          throw new Error('audit store unavailable');
        }),
      } as unknown as WebhookRejectionAudit & { record: jest.Mock };
      const { guard } = build(null, audit);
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
      expect(audit.record).toHaveBeenCalledWith(BUZZ_AUDIT_SOURCE, 'secret_invalid', '198.51.100.9');
    });

    it('falls back to a stable label when nothing identifies the caller', async () => {
      const { guard, audit } = build(null);
      await refusal(guard, { headers: {} });
      expect(audit.record).toHaveBeenCalledWith(BUZZ_AUDIT_SOURCE, 'missing_secret', 'unknown');
    });
  });
});
