// opsgenie-secret.spec.ts — story #207 / task #382.
//
// `issueOpsgenieWebhookSecret` mints the credential that authenticates
// `POST /triggers/opsgenie`, an endpoint which can open an incident while
// carrying no session and no bearer token. What is worth proving is therefore
// not "it returns a string" but the four properties that make the credential
// safe to hand out:
//
//   * only the HASH reaches the database — a database disclosure hands over no
//     live secret, and the raw value appears in nothing else either (not the
//     audit entry, not the update payload);
//   * the write is TENANT-SCOPED — it runs inside `withTenant`, so RLS is in
//     force for it exactly as for every other tenant write;
//   * re-issuing REPLACES — there is no dual-valid window in which two secrets
//     both open incidents;
//   * an unknown organization writes and audits NOTHING.
//
// The real `withTenant` runs here (against a Prisma double), rather than being
// mocked out. Mocking it would remove the one line this spec most wants to see
// executed — the transaction that sets `app.tenant_id`.

import { NotFoundException } from '@nestjs/common';
import { Prisma } from '@landfall/persistence';
import { createHash } from 'node:crypto';
import { TriggersService } from './triggers.service';

const ORG = { id: '33333333-3333-4333-8333-333333333333', slug: 'acme' };
const ACTOR = '44444444-4444-4444-8444-444444444444';

const sha256 = (value: string) =>
  createHash('sha256').update(value).digest('hex');

/**
 * A Prisma double that records every organization update it is asked for and
 * every tenant GUC the transaction sets.
 */
function prismaStub(org: typeof ORG | null) {
  const updates: Array<Record<string, unknown>> = [];
  const guc: unknown[] = [];
  return {
    updates,
    guc,
    organization: {
      findUnique: jest.fn(async () => org),
    },
    // #1166: the slug resolver probes migration 0006's SECURITY DEFINER
    // function first; rejecting with Postgres 42883 (absent in this emulated
    // db-push schema) routes it through the findUnique stub above.
    $queryRaw: jest.fn().mockRejectedValue(
      new Prisma.PrismaClientKnownRequestError('function does not exist', {
        code: 'P2010',
        clientVersion: 'test',
        meta: { code: '42883' },
      }),
    ),
    $transaction: jest.fn(async (fn: (tx: unknown) => Promise<unknown>) =>
      fn({
        $executeRaw: async (
          _strings: TemplateStringsArray,
          ...values: unknown[]
        ) => {
          guc.push(...values);
          return 1;
        },
        organization: {
          update: jest.fn(async (args: Record<string, unknown>) => {
            updates.push(args);
            return {};
          }),
        },
      }),
    ),
  };
}

function build(org: typeof ORG | null = ORG) {
  const prisma = prismaStub(org);
  const audit = { record: jest.fn(async () => undefined) };
  const service = new TriggersService(
    {} as never, // incidents — unreached on this path
    prisma as never,
    audit as never,
    {} as never, // config — unreached on this path
    {} as never, // diagnosis — unreached on this path
    {} as never, // opsgenieLinks — unreached on this path
  );
  return { service, prisma, audit };
}

/** The single organization update this method performs. */
function soleUpdate(prisma: ReturnType<typeof prismaStub>) {
  expect(prisma.updates).toHaveLength(1);
  return prisma.updates[0] as {
    where: { id: string };
    data: { opsgenieWebhookSecretHash: string };
  };
}

describe('TriggersService.issueOpsgenieWebhookSecret', () => {
  it('persists only the SHA-256 hash of the secret it returns', async () => {
    const { service, prisma } = build();

    const { secret } = await service.issueOpsgenieWebhookSecret(
      ACTOR,
      ORG.slug,
    );

    const update = soleUpdate(prisma);
    expect(update.where).toEqual({ id: ORG.id });
    expect(update.data.opsgenieWebhookSecretHash).toBe(sha256(secret));
    // The guard matches BY hash, so the stored value has to be exactly this.
    expect(update.data.opsgenieWebhookSecretHash).toMatch(/^[0-9a-f]{64}$/);
  });

  it('lets the raw secret reach the caller and nothing else', async () => {
    const { service, prisma, audit } = build();

    const { secret } = await service.issueOpsgenieWebhookSecret(
      ACTOR,
      ORG.slug,
    );

    // 32 random bytes, hex — the shape `MAX_SECRET_HEADER_LENGTH` is sized for.
    expect(secret).toMatch(/^[0-9a-f]{64}$/);
    // Nothing handed to Prisma or the audit log contains the raw value. If this
    // ever fails, the secret has become recoverable from storage.
    expect(JSON.stringify(prisma.updates)).not.toContain(secret);
    expect(JSON.stringify(audit.record.mock.calls)).not.toContain(secret);
  });

  it('writes inside a tenant-scoped transaction', async () => {
    const { service, prisma } = build();

    await service.issueOpsgenieWebhookSecret(ACTOR, ORG.slug);

    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
    // `withTenant` binds the tenant id into `set_config('app.tenant_id', …)`.
    expect(prisma.guc).toEqual([ORG.id]);
  });

  it('audits the issuance against the organization', async () => {
    const { service, audit } = build();

    await service.issueOpsgenieWebhookSecret(ACTOR, ORG.slug);

    expect(audit.record).toHaveBeenCalledWith({
      tenantId: ORG.id,
      actorType: 'human',
      actorId: ACTOR,
      action: 'trigger.opsgenie_webhook_secret.issued',
      targetType: 'organization',
      targetId: ORG.id,
      outcome: 'allowed',
    });
  });

  it('replaces the previous secret on re-issue, leaving no dual-valid window', async () => {
    const { service, prisma } = build();

    const first = await service.issueOpsgenieWebhookSecret(ACTOR, ORG.slug);
    const second = await service.issueOpsgenieWebhookSecret(ACTOR, ORG.slug);

    expect(second.secret).not.toBe(first.secret);
    expect(prisma.updates).toHaveLength(2);
    // Both writes target the SAME single column, so after the second call the
    // first secret's hash is gone — one organization, one live secret.
    const [before, after] = prisma.updates as Array<{
      data: { opsgenieWebhookSecretHash: string };
    }>;
    expect(before.data.opsgenieWebhookSecretHash).toBe(sha256(first.secret));
    expect(after.data.opsgenieWebhookSecretHash).toBe(sha256(second.secret));
    expect(after.data.opsgenieWebhookSecretHash).not.toBe(
      before.data.opsgenieWebhookSecretHash,
    );
  });

  it('404s an unknown organization without writing or auditing anything', async () => {
    const { service, prisma, audit } = build(null);

    await expect(
      service.issueOpsgenieWebhookSecret(ACTOR, 'no-such-org'),
    ).rejects.toBeInstanceOf(NotFoundException);

    expect(prisma.$transaction).not.toHaveBeenCalled();
    expect(prisma.updates).toHaveLength(0);
    expect(audit.record).not.toHaveBeenCalled();
  });
});
