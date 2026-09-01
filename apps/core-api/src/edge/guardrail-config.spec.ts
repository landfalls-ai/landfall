// guardrail-config.spec.ts — the tenant's guardrail rule set (Landfall Edge
// T159/T161; `data-model.md` §11, `contracts/control-plane.md` §8).
//
// ⚠️ DEFAULT-OFF, AND **404 RATHER THAN 403** WHEN OFF. `DeclaredIntentService`
// argues the posture in this same directory, in its own words: *"a refusal that
// says 'not allowed' also says 'this exists and your org could turn it on'."* An
// organization that never opted in should not be able to learn from a status
// code that the feature exists.
//
// ⚠️ AND THE RULE VOCABULARY IS THE SECURITY BOUNDARY, NOT A TIDINESS RULE. The
// local PDP matches a tool call's computed CLASSIFICATION against a rule's
// `classification`. A client that could store a classification outside the closed
// enum could store one no classifier ever produces — a rule that EXISTS, reads as
// protection in the admin UI, and matches nothing forever.
import { BadRequestException, NotFoundException } from '@nestjs/common';
import type { GuardrailConfig } from '@landfall/contracts';
import type { PrismaService } from '@landfall/persistence';

import { GuardrailConfigService } from './guardrail-config.service';

const TENANT = '0199a0f0-0000-7000-8000-0000000000c1';

/**
 * A Prisma double that answers the two calls this service makes.
 *
 * ⚠️ `resolveTenantIdBySlug` GOES THROUGH `$queryRaw`, NOT `findUnique`, and
 * that is deliberate in the production code rather than an accident this fake
 * has to model around: dev runs as `landfall_app` under FORCE RLS, where a bare
 * pre-tenant `organization.findUnique({where:{slug}})` matches ZERO rows and
 * every route 404s for organizations that plainly exist (`signals.service.ts`
 * carries the same note).
 */
function prismaDouble(stored: unknown, options: { unknownSlug?: boolean } = {}): {
  prisma: PrismaService;
  written: unknown[];
} {
  const written: unknown[] = [];
  const organization = {
    findUnique: async () => (options.unknownSlug ? null : { guardrailConfig: stored }),
    update: async ({ data }: { data: { guardrailConfig: unknown } }) => {
      written.push(data.guardrailConfig);
      return {};
    },
  };
  const client = {
    organization,
    $transaction: async (fn: (tx: unknown) => Promise<unknown>) => fn(client),
    $executeRaw: async () => 0,
    $queryRaw: async () => (options.unknownSlug ? [] : [{ id: TENANT }]),
  };
  return { prisma: client as unknown as PrismaService, written };
}

function config(overrides: Partial<GuardrailConfig> = {}): GuardrailConfig {
  return {
    enabled: true,
    version: 1,
    asOf: '2026-08-31T12:00:00.000Z',
    rules: [
      {
        ruleId: 'prod-write-during-incident',
        classification: 'infra-mutate',
        action: 'refuse',
        reason: 'Incident is active; writes to production infrastructure are refused.',
      },
    ],
    ...overrides,
  };
}

describe('T159 — reading the rule set', () => {
  it('answers 404 when the column is NULL, never 403', () => {
    const { prisma } = prismaDouble(null);
    return expect(new GuardrailConfigService(prisma).read('acme')).rejects.toBeInstanceOf(NotFoundException);
  });

  it('never manufactures an empty-but-present set from a NULL', async () => {
    // ⚠️ "THIS ORG HAS NO GUARDRAILS" AND "THIS ORG HAS AN EMPTY RULE SET" ARE
    // DIFFERENT FACTS, and the daemon distinguishes them: `undefined` reports
    // `inactive` in the panel, while a present-but-empty set reports `active` and
    // refuses nothing. Manufacturing the second from the first would tell every
    // un-opted-in organization that its guardrails are working.
    const { prisma } = prismaDouble(null);
    await expect(new GuardrailConfigService(prisma).readForTenant(TENANT)).resolves.toBeUndefined();
  });

  it('returns a stored, valid set', async () => {
    const { prisma } = prismaDouble(config());
    await expect(new GuardrailConfigService(prisma).read('acme')).resolves.toEqual(config());
  });

  it('does NOT serve a stored value that no longer validates', async () => {
    // It reads as "none", which the daemon reports as `inactive` — VISIBLE —
    // rather than being pushed to a laptop that would then have to decide what a
    // half-understood rule means. The same direction `rules.ts` takes on a
    // corrupt cache, from the other end of the wire.
    const { prisma } = prismaDouble({ enabled: true, rules: [{ ruleId: 'x' }] });
    await expect(new GuardrailConfigService(prisma).readForTenant(TENANT)).resolves.toBeUndefined();
  });

  it('404s an unknown slug', () => {
    const { prisma } = prismaDouble(null, { unknownSlug: true });
    return expect(new GuardrailConfigService(prisma).read('nope')).rejects.toBeInstanceOf(NotFoundException);
  });
});

describe('T159 — writing the rule set', () => {
  it('validates the vocabulary against the CLOSED server-side enum at save time', async () => {
    const { prisma } = prismaDouble(null);
    const service = new GuardrailConfigService(prisma);
    await expect(
      service.write('acme', config({ rules: [{ ruleId: 'x', classification: 'invented-class', action: 'refuse', reason: 'r' }] as never })),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('refuses an unknown `action`', async () => {
    const { prisma } = prismaDouble(null);
    await expect(
      new GuardrailConfigService(prisma).write(
        'acme',
        config({ rules: [{ ruleId: 'x', classification: 'deploy', action: 'ignore', reason: 'r' }] as never }),
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('refuses DUPLICATE rule ids rather than deduping them', async () => {
    // ⚠️ `pdp.ts` PICKS THE STRONGEST MATCHING RULE AND REPORTS ITS ID. Two rules
    // sharing an id make that report ambiguous, and an ambiguous rule id is an
    // audit entry nobody can trace back to a policy.
    const { prisma } = prismaDouble(null);
    const rules = [
      { ruleId: 'dup', classification: 'deploy' as const, action: 'refuse' as const, reason: 'a' },
      { ruleId: 'dup', classification: 'restart' as const, action: 'refuse' as const, reason: 'b' },
    ];
    await expect(new GuardrailConfigService(prisma).write('acme', config({ rules }))).rejects.toThrow('duplicate');
  });

  it('does NOT echo the rejected value back in the message', async () => {
    // The input is admin-supplied and would otherwise be reflected into a
    // response and, through the global AuditInterceptor, into the hash-chained
    // log.
    const { prisma } = prismaDouble(null);
    await expect(
      new GuardrailConfigService(prisma).write('acme', { enabled: true, secret: 'hunter2' }),
    ).rejects.toThrow(/^(?!.*hunter2).*$/);
  });

  it('REPLACES the whole set rather than merging', async () => {
    // ⚠️ A MERGE WOULD MAKE REMOVING A RULE A DIFFERENT OPERATION FROM ADDING
    // ONE, and "I deleted that rule and it kept firing" is the single worst thing
    // a policy surface can do.
    const { prisma, written } = prismaDouble(config());
    await new GuardrailConfigService(prisma).write('acme', config({ version: 2, rules: [] }));
    expect(written).toHaveLength(1);
    expect((written[0] as GuardrailConfig).rules).toEqual([]);
    expect((written[0] as GuardrailConfig).version).toBe(2);
  });
});
