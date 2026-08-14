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
import { Test } from '@nestjs/testing';
import { createHash } from 'node:crypto';
import { PrismaService } from '@landfall/persistence';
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

/** A Prisma double that records every organization lookup it is asked for.
 *
 * The lookup goes through migration 0039's SECURITY DEFINER resolver
 * (`$queryRaw`), not `organization.findFirst`. That is not an implementation
 * detail to paper over in the double: the bare `findFirst` this replaced matched
 * ZERO rows under FORCE ROW LEVEL SECURITY, so every real Opsgenie delivery was
 * rejected as an invalid secret. `findFirst` is kept here purely so the
 * "zero reads" assertions can prove it is never reached either. */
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
      // Matched on the HASH, never on the raw secret — and through the resolver,
      // never through a bare (RLS-blind) organization read.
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

      // The resolver is parameterized on the hash, so `prisma.calls[0]` is the
      // bound value rather than a `where` object. The property under test is
      // unchanged and still holds at the SQL level: migration 0039's function
      // filters `WHERE opsgenie_webhook_secret_hash = $1`, and a NULL column is
      // never `=` a non-null digest.
      const bound = prisma.calls[0];
      expect(bound).toBe(hashOf(SECRET));
      // The value searched for is a 64-char hex digest — never null/undefined,
      // which is what would make Postgres match the unconfigured rows.
      expect(bound).toMatch(/^[0-9a-f]{64}$/);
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

// ---------------------------------------------------------------------------
// Task #430 (story #208, `specs/054-ingest-hardening/` tasks.md T014) — the
// Opsgenie mirror of T012.
//
// The `cheap checks run before the database (T025)` block above already asserts
// an ordering, but it does so against a guard NEWED UP BY HAND with a Prisma
// double that has exactly one method on it. Two things that leaves open, and
// this block closes:
//
//   * A hand-built guard cannot fail the way the real one does. If a provider
//     token goes missing or an injected dependency changes shape, the direct
//     construction keeps compiling and keeps passing while the route it is meant
//     to protect refuses to boot. Here the guard is resolved out of a real Nest
//     injector, which is how it is resolved in production — the "standalone Nest
//     testing module" this task asks for.
//   * `expect(organization.findFirst).not.toHaveBeenCalled()` only proves the ONE
//     query the test thought to stub did not run. The double below records EVERY
//     model access and every `$`-prefixed client call, so a NEW database read
//     added ahead of the secret check fails this test without anyone remembering
//     to stub it — which is the whole point of FR-006's "zero", as opposed to
//     "not that one query".
//
// The recording double is deliberately a local copy rather than a shared helper:
// the PagerDuty half of this pair (task #428) is still an open PR against the
// same tree, and extracting a shared fixture from here would collide with it.
// Extraction belongs in a follow-up once both halves have landed.
// ---------------------------------------------------------------------------

/**
 * Names Nest itself may probe on a provider, which must therefore resolve to
 * `undefined` rather than to a recording function — otherwise the container's
 * own lifecycle bookkeeping would show up as database traffic and every
 * "zero calls" assertion below would be measuring the wrong thing.
 */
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

/** A `PrismaService` stand-in that records every call made through it. */
function recordingPrisma(match: typeof ORG | null): {
  prisma: PrismaService;
  calls: string[];
} {
  const calls: string[] = [];

  const model = (name: string) =>
    new Proxy(
      {},
      {
        get: (_target, method) => {
          if (typeof method !== 'string' || NOT_A_QUERY.has(method)) {
            return undefined;
          }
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
            // The secret lookup is now migration 0039's SECURITY DEFINER
            // resolver, reached through `$queryRaw` — a bare
            // `organization.findFirst` here matched zero rows under FORCE RLS
            // and rejected every real delivery. The double therefore has to
            // answer in the resolver's shape (a row SET), not `undefined`,
            // or the guard cannot be exercised at all.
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
      OpsgenieWebhookGuard,
      { provide: PrismaService, useValue: prisma },
      { provide: WebhookRejectionAudit, useValue: { record } },
    ],
  }).compile();

  return {
    guard: moduleRef.get(OpsgenieWebhookGuard),
    dbCalls: calls,
    record,
    close: () => moduleRef.close(),
  };
}

describe('OpsgenieWebhookGuard, as Nest resolves it — zero I/O on a structural reject (task #430)', () => {
  it('is constructible from the container with its real provider tokens', async () => {
    const h = await guardFromInjector();
    expect(h.guard).toBeInstanceOf(OpsgenieWebhookGuard);
    await h.close();
  });

  it.each([
    ['a missing header', undefined],
    ['an empty header', ''],
    ['an over-long header', 'x'.repeat(MAX_SECRET_HEADER_LENGTH + 1)],
  ])(
    'refuses %s having issued no query at all',
    async (_label, secret) => {
      // Step 1 of the check-ordering contract: the presented secret fails a
      // check that is pure string work, so NOTHING downstream may be consulted.
      const h = await guardFromInjector();

      await expect(
        h.guard.canActivate(contextFor(request(secret))),
      ).rejects.toBeInstanceOf(UnauthorizedException);

      expect(h.dbCalls).toEqual([]);
      await h.close();
    },
  );

  it('refuses an array header whose first value is structurally invalid, with no query', async () => {
    // The guard reads a repeated header as its first value, so a decoy in second
    // position must not buy a malformed first value a trip to the database.
    const h = await guardFromInjector();

    await expect(
      h.guard.canActivate(contextFor(request(['', SECRET]))),
    ).rejects.toBeInstanceOf(UnauthorizedException);

    expect(h.dbCalls).toEqual([]);
    await h.close();
  });

  it('treats a whitespace-only secret as well-formed-but-wrong: exactly one lookup', async () => {
    // The boundary of "structural", pinned deliberately. A whitespace-only
    // header is a non-empty string inside the length cap, so it is NOT a
    // structural reject — the guard does not trim, and it costs the one secret
    // lookup that any wrong secret costs. That is the correct reading of the
    // check-ordering contract (the cheap checks are presence and length, not
    // plausibility), and it is bounded: one read, no match, uniform refusal.
    const h = await guardFromInjector(null);

    await expect(
      h.guard.canActivate(contextFor(request('   '))),
    ).rejects.toBeInstanceOf(UnauthorizedException);

    expect(h.dbCalls).toEqual(['$queryRaw']);
    await h.close();
  });

  it('RECORDS A QUERY WHEN ONE IS ACTUALLY ISSUED — the control for every "zero" above', async () => {
    // Without this, a double that silently recorded nothing would make every
    // assertion above pass while proving nothing whatsoever. A structurally
    // well-formed secret gets past step 1 and must reach the organization
    // lookup, and that lookup has to show up in the recording.
    const h = await guardFromInjector(null);

    await expect(
      h.guard.canActivate(contextFor(request('well-formed-but-wrong'))),
    ).rejects.toBeInstanceOf(UnauthorizedException);

    expect(h.dbCalls).toEqual(['$queryRaw']);
    await h.close();
  });

  it('still records the rejection where it is safe to record it', async () => {
    // Zero database calls is not zero observability: the reason a delivery was
    // refused belongs in the audit log, which is the one place it cannot become
    // an enumeration oracle for whoever sent it.
    const h = await guardFromInjector();

    await expect(
      h.guard.canActivate(contextFor(request(undefined))),
    ).rejects.toBeInstanceOf(UnauthorizedException);

    expect(h.record).toHaveBeenCalledWith(
      OG_AUDIT_SOURCE,
      'missing_secret',
      expect.any(String),
    );
    expect(h.dbCalls).toEqual([]);
    await h.close();
  });
});

// ---------------------------------------------------------------------------
// Task #431 (story #208, `specs/054-ingest-hardening/` tasks.md T015) — the
// Opsgenie mirror of T013, extending T014's block above.
//
// T014 proves the ZERO case: a delivery that fails a pure-string check costs no
// database read at all. This block proves the case immediately after it, which
// is the one an attacker with a well-formed forgery actually reaches — a secret
// that survives every free check and then MATCHES NO ORGANIZATION.
//
// The budget for that request is exactly one Postgres read (resolve the hash)
// and then a rejection. Not two reads, not a read plus a write, not an audit
// INSERT that re-enters the database. That ceiling is FR-005/FR-006's whole
// point: a forged flood must cost a bounded, known amount of work per request,
// or the endpoint is a database-load amplifier anyone on the internet can pull
// for free.
//
// WHY THIS NEEDS ITS OWN BLOCK RATHER THAN ONE MORE CASE IN T014'S. Everything
// in T014 asserts `dbCalls` is EMPTY, which is trivially true of a guard that
// rejected before it started. Asserting a budget of exactly ONE is a different
// shape of claim: the recording double has to let the guard run all the way to
// step 3, and the assertion is then on the full recorded sequence — which is
// what would catch a second read added between the lookup and the refusal.
//
// WHERE THE OPSGENIE MIRROR DIVERGES FROM T013, deliberately. The PagerDuty
// guard resolves a per-tenant secret out of feature 041's `SecretsBackend`
// after its organization lookup, so T013 carries a matching `secretCalls`
// budget. This guard has no such step — the secret is a SHA-256 column on
// `Organization` and the single `findFirst` both authenticates and resolves the
// tenant. There is therefore no second store to budget, and the assertion that
// none appears is not a missing mirror: `dbCalls` records every `$`-prefixed
// client call too, so `toEqual(['$queryRaw'])` fails if a
// transaction, a raw query or any other backend round-trip is ever added here.
// ---------------------------------------------------------------------------

describe('OpsgenieWebhookGuard — at most one query for a bad secret (task #431)', () => {
  it('rejects a well-formed secret that matches no organization', async () => {
    // Every structural check passes — right shape, right length, inside the
    // cap. Only the lookup refuses.
    const h = await guardFromInjector(null);

    await expect(
      h.guard.canActivate(contextFor(request(SECRET))),
    ).rejects.toBeInstanceOf(UnauthorizedException);

    await h.close();
  });

  it('spends EXACTLY ONE database read doing it — the hash lookup, nothing after', async () => {
    const h = await guardFromInjector(null);

    await expect(
      h.guard.canActivate(contextFor(request(SECRET))),
    ).rejects.toBeInstanceOf(UnauthorizedException);

    // `toEqual` on the whole recorded sequence, deliberately, rather than
    // `toHaveLength(1)` or a `not.toHaveBeenCalled()` on one hand-picked query:
    // this fails if ANY second access appears, including one nobody thought to
    // spy on, and it names which one in the diff.
    expect(h.dbCalls).toEqual(['$queryRaw']);

    await h.close();
  });

  it('holds the same budget for an organization that never had a secret issued', async () => {
    // The fail-closed case, priced. A NULL `opsgenieWebhookSecretHash` is not a
    // special branch in this guard — it simply cannot equal a 64-character hex
    // digest, so "not configured" collapses into "no match". What matters here
    // is that it collapses at the SAME cost: an organization that never
    // configured Opsgenie must not be cheaper or more expensive to probe than
    // one that did, or the difference in timing is an enumeration oracle even
    // though the response bodies are byte-identical.
    const h = await guardFromInjector(null);

    await expect(
      h.guard.canActivate(contextFor(request(SECRET))),
    ).rejects.toBeInstanceOf(UnauthorizedException);

    expect(h.dbCalls).toEqual(['$queryRaw']);

    await h.close();
  });

  it('prices a secret at exactly the length cap the same way — one read, no more', async () => {
    // The boundary, pinned. `MAX_SECRET_HEADER_LENGTH` is the largest value the
    // guard will hash; one byte over is a free structural reject (T014 covers
    // that). Exactly at the cap is well-formed, so it costs the one lookup —
    // and it must cost only one, because this is the most expensive request an
    // unauthenticated caller can construct.
    const h = await guardFromInjector(null);

    await expect(
      h.guard.canActivate(
        contextFor(request('x'.repeat(MAX_SECRET_HEADER_LENGTH))),
      ),
    ).rejects.toBeInstanceOf(UnauthorizedException);

    expect(h.dbCalls).toEqual(['$queryRaw']);

    await h.close();
  });

  it('records the rejection through the audit path, not through a second query', async () => {
    // The reason is observable — but via `WebhookRejectionAudit`, whose whole
    // job is to AGGREGATE rather than write a row per refusal. If auditing ever
    // moves back to a direct INSERT, the `dbCalls` assertion breaks, which is
    // precisely the regression this pairing is here to catch.
    const h = await guardFromInjector(null);

    await expect(
      h.guard.canActivate(contextFor(request(SECRET))),
    ).rejects.toBeInstanceOf(UnauthorizedException);

    expect(h.record).toHaveBeenCalledTimes(1);
    expect(h.record).toHaveBeenCalledWith(
      OG_AUDIT_SOURCE,
      'secret_invalid',
      expect.any(String),
    );
    expect(h.dbCalls).toEqual(['$queryRaw']);

    await h.close();
  });

  it('CONTROL: a matching secret spends the same one read and is admitted', async () => {
    // Without this the block above could pass against a guard that rejects
    // everything for the wrong reason. The budget is a property of the happy
    // path too — one read, nothing else — and the difference between the two
    // outcomes is the hash comparison Postgres does, not the amount of work
    // this guard does.
    const h = await guardFromInjector(ORG);
    const req = request(SECRET);

    await expect(h.guard.canActivate(contextFor(req))).resolves.toBe(true);

    expect(h.dbCalls).toEqual(['$queryRaw']);
    expect(h.record).not.toHaveBeenCalled();
    // And the verified delivery carries the resolved tenant downstream, so the
    // controller never reads one out of the untrusted body.
    expect(req.opsgenieOrg).toEqual({ id: ORG.id, slug: ORG.slug });

    await h.close();
  });
});
