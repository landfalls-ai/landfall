// alertmanager-webhook.guard.spec.ts — 20260824-otel-collector (T034, US3). Mirrors
// opsgenie-webhook.guard.spec.ts's structure: the properties worth proving are not "a good
// secret works", they are the ways this class of endpoint goes wrong — uniform, reason-free
// refusal for every failure mode; cheap checks costing zero database reads; a NULL stored hash
// refusing exactly like a wrong secret; and an audit-write failure never promoting a 401 to a 500.

import { ExecutionContext, UnauthorizedException } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { createHash } from 'node:crypto';
import { PrismaService } from '@landfall/persistence';
import {
  ALERTMANAGER_SECRET_HEADER,
  AM_AUDIT_SOURCE,
  MAX_SECRET_HEADER_LENGTH,
  AlertmanagerWebhookGuard,
  type AlertmanagerWebhookRequest,
} from './alertmanager-webhook.guard';
import { WebhookRejectionAudit } from './webhook-rejection-audit';

const SECRET = 'b4a2d1ef5c6b7089f2e3d4c5b6a7089123456789abcdef0123456789abcdef1';
const ORG = { id: '77777777-7777-4777-8777-777777777777', slug: 'acme' };

const hashOf = (value: string) => createHash('sha256').update(value).digest('hex');

function request(secret?: string | string[], ip = '203.0.113.7'): AlertmanagerWebhookRequest {
  return {
    headers: secret === undefined ? {} : { [ALERTMANAGER_SECRET_HEADER]: secret },
    ip,
  };
}

function contextFor(request: AlertmanagerWebhookRequest): ExecutionContext {
  return {
    switchToHttp: () => ({ getRequest: () => request }),
  } as unknown as ExecutionContext;
}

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
  const guard = new AlertmanagerWebhookGuard(prisma as never, audit as unknown as WebhookRejectionAudit);
  return { guard, prisma, audit };
}

async function refusal(
  guard: AlertmanagerWebhookGuard,
  req: AlertmanagerWebhookRequest,
): Promise<UnauthorizedException> {
  try {
    await guard.canActivate(contextFor(req));
  } catch (error) {
    return error as UnauthorizedException;
  }
  throw new Error('expected the guard to refuse, but it allowed the request');
}

describe('AlertmanagerWebhookGuard', () => {
  describe('a matching secret', () => {
    it('allows the request and attaches the resolved org', async () => {
      const { guard, prisma } = build(ORG);
      const req = request(SECRET);

      await expect(guard.canActivate(contextFor(req))).resolves.toBe(true);

      expect(req.alertmanagerOrg).toEqual({ id: ORG.id, slug: ORG.slug });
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
      expect(req.alertmanagerOrg).toEqual(ORG);
    });
  });

  describe('the uniform refusal', () => {
    const causes: Array<[string, () => AlertmanagerWebhookRequest]> = [
      ['a missing header', () => request(undefined)],
      ['an empty header', () => request('')],
      ['an over-long header', () => request('x'.repeat(MAX_SECRET_HEADER_LENGTH + 1))],
      ['a well-formed secret matching no organization', () => request(SECRET)],
    ];

    it.each(causes)('refuses %s with 401 {"error":"unauthorized"}', async (_label, make) => {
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
      expect([...bodies]).toEqual(['{"error":"unauthorized"}']);
    });

    it('never leaks the reason to the caller, only to the audit log', async () => {
      const { guard, audit } = build(null);
      const error = await refusal(guard, request('wrong-secret'));

      expect(JSON.stringify(error.getResponse())).not.toContain('secret');
      expect(audit.record).toHaveBeenCalledWith(AM_AUDIT_SOURCE, 'secret_invalid', '203.0.113.7');
    });
  });

  describe('cheap checks run before the database', () => {
    it.each([
      ['a missing header', undefined],
      ['an empty header', ''],
      ['an over-long header', 'x'.repeat(MAX_SECRET_HEADER_LENGTH + 1)],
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
      await refusal(guard, request('x'.repeat(MAX_SECRET_HEADER_LENGTH + 1)));

      expect(audit.record).toHaveBeenNthCalledWith(1, AM_AUDIT_SOURCE, 'missing_secret', expect.any(String));
      expect(audit.record).toHaveBeenNthCalledWith(2, AM_AUDIT_SOURCE, 'malformed_secret', expect.any(String));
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

      expect(audit.record).toHaveBeenCalledWith(AM_AUDIT_SOURCE, 'secret_invalid', '198.51.100.9');
    });

    it('falls back to a stable label when nothing identifies the caller', async () => {
      const { guard, audit } = build(null);
      await refusal(guard, { headers: {} });
      expect(audit.record).toHaveBeenCalledWith(AM_AUDIT_SOURCE, 'missing_secret', 'unknown');
    });
  });
});

// ---------------------------------------------------------------------------
// Resolved-through-the-real-injector coverage (mirrors opsgenie-webhook.guard.spec.ts's own
// #430/#431 blocks): a hand-built guard cannot fail the way the real one does if a provider
// token goes missing, and a recording double over EVERY Prisma access (not just the one query
// a test thought to stub) is what actually proves "zero database calls" rather than "not the one
// query I happened to check".
// ---------------------------------------------------------------------------

const NOT_A_QUERY = new Set([
  'onModuleInit',
  'onApplicationBootstrap',
  'onModuleDestroy',
  'beforeApplicationShutdown',
  'onApplicationShutdown',
  'enableShutdownHooks',
  'then',
  'catch',
  'finally',
  'constructor',
]);

function recordingPrisma(match: typeof ORG | null): { prisma: PrismaService; calls: string[] } {
  const calls: string[] = [];

  const model = (name: string) =>
    new Proxy(
      {},
      {
        get: (_target, method) => {
          if (typeof method !== 'string' || NOT_A_QUERY.has(method)) return undefined;
          return (..._args: unknown[]) => {
            calls.push(`${name}.${method}`);
            return Promise.resolve(name === 'organization' ? match : null);
          };
        },
      },
    );

  const prisma = new Proxy(
    {},
    {
      get: (_target, prop) => {
        if (typeof prop !== 'string' || NOT_A_QUERY.has(prop)) return undefined;
        if (prop.startsWith('$')) {
          return (..._args: unknown[]) => {
            calls.push(prop);
            return Promise.resolve(match ? [match] : []);
          };
        }
        return model(prop);
      },
    },
  );

  return { prisma: prisma as unknown as PrismaService, calls };
}

async function guardFromInjector(match: typeof ORG | null = ORG) {
  const { prisma, calls } = recordingPrisma(match);
  const record = jest.fn(async () => undefined);

  const moduleRef = await Test.createTestingModule({
    providers: [
      AlertmanagerWebhookGuard,
      { provide: PrismaService, useValue: prisma },
      { provide: WebhookRejectionAudit, useValue: { record } },
    ],
  }).compile();

  return {
    guard: moduleRef.get(AlertmanagerWebhookGuard),
    dbCalls: calls,
    record,
    close: () => moduleRef.close(),
  };
}

describe('AlertmanagerWebhookGuard, as Nest resolves it — zero I/O on a structural reject', () => {
  it('is constructible from the container with its real provider tokens', async () => {
    const h = await guardFromInjector();
    expect(h.guard).toBeInstanceOf(AlertmanagerWebhookGuard);
    await h.close();
  });

  it.each([
    ['a missing header', undefined],
    ['an empty header', ''],
    ['an over-long header', 'x'.repeat(MAX_SECRET_HEADER_LENGTH + 1)],
  ])('refuses %s having issued no query at all', async (_label, secret) => {
    const h = await guardFromInjector();
    await expect(h.guard.canActivate(contextFor(request(secret)))).rejects.toBeInstanceOf(UnauthorizedException);
    expect(h.dbCalls).toEqual([]);
    await h.close();
  });

  it('RECORDS A QUERY WHEN ONE IS ACTUALLY ISSUED — the control for every "zero" above', async () => {
    const h = await guardFromInjector(null);
    await expect(
      h.guard.canActivate(contextFor(request('well-formed-but-wrong'))),
    ).rejects.toBeInstanceOf(UnauthorizedException);
    expect(h.dbCalls).toEqual(['$queryRaw']);
    await h.close();
  });

  it('CONTROL: a matching secret spends the same one read and is admitted', async () => {
    const h = await guardFromInjector(ORG);
    const req = request(SECRET);

    await expect(h.guard.canActivate(contextFor(req))).resolves.toBe(true);

    expect(h.dbCalls).toEqual(['$queryRaw']);
    expect(h.record).not.toHaveBeenCalled();
    expect(req.alertmanagerOrg).toEqual({ id: ORG.id, slug: ORG.slug });
    await h.close();
  });
});
