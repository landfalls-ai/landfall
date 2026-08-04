// declared-intent.spec.ts — the gate, in isolation (story #192, task #231).
//
// The integration suite proves the wiring against a real Postgres. What it
// cannot do cheaply is prove the NEGATIVE that matters most here: that a
// disabled organization is byte-for-byte indistinguishable from one that does
// not exist, and that nothing about the declaration reaches the resolver — or
// anywhere else — before the opt-in has been checked. Those are assertions
// about the shape of a refusal and about ORDER, so they live here where both
// are observable.
import { NotFoundException } from '@nestjs/common';
import type { AuditService } from '@landfall/observability';
import type { PrismaService } from '@landfall/persistence';
import { DeclaredIntentService } from './declared-intent.service';
import {
  NoopDeclaredIntentResolver,
  type DeclaredIntentResolver,
  type ResolvableIntent,
} from './declared-intent.resolver';

const TENANT = '0199a0f0-0000-7000-8000-0000000000aa';
const ACTOR = '0199a0f0-0000-7000-8000-0000000000bb';

const INTENT = {
  category: 'kubernetes' as const,
  entityHints: ['checkout-api'],
  startedAt: '2026-08-04T10:00:00.000Z',
};

/**
 * A Prisma stand-in covering exactly the two calls this service makes:
 * `resolveTenantIdBySlug`'s raw query, and the `withTenant` transaction. Rather
 * than mock `@landfall/persistence`, the real functions run against this — so
 * the test still exercises the actual transaction/GUC call path.
 */
function fakePrisma(orgs: Record<string, { id: string; edgeAutoAttachEnabled: boolean }>) {
  const updates: Array<{ id: string; enabled: boolean }> = [];
  const tenantScopes: string[] = [];
  const client = {
    async $queryRaw(_strings: TemplateStringsArray, slug: string) {
      return [{ id: orgs[slug]?.id ?? null }];
    },
    async $transaction<T>(fn: (tx: unknown) => Promise<T>): Promise<T> {
      const tx = {
        async $executeRaw(_s: TemplateStringsArray, tenantId: string) {
          tenantScopes.push(tenantId);
          return 1;
        },
        organization: {
          async findUnique({ where }: { where: { id: string } }) {
            const row = Object.values(orgs).find((o) => o.id === where.id);
            return row ? { edgeAutoAttachEnabled: row.edgeAutoAttachEnabled } : null;
          },
          async update({ where, data }: { where: { id: string }; data: { edgeAutoAttachEnabled: boolean } }) {
            updates.push({ id: where.id, enabled: data.edgeAutoAttachEnabled });
            const row = Object.values(orgs).find((o) => o.id === where.id);
            if (row) row.edgeAutoAttachEnabled = data.edgeAutoAttachEnabled;
            return row;
          },
        },
      };
      return fn(tx);
    },
  };
  return { client: client as unknown as PrismaService, updates, tenantScopes };
}

function build(
  orgs: Record<string, { id: string; edgeAutoAttachEnabled: boolean }>,
  resolver: DeclaredIntentResolver = new NoopDeclaredIntentResolver(),
) {
  const prisma = fakePrisma(orgs);
  const recorded: Array<Record<string, unknown>> = [];
  const audit = {
    record: async (entry: Record<string, unknown>) => {
      recorded.push(entry);
    },
  } as unknown as AuditService;
  const service = new DeclaredIntentService(prisma.client, audit, resolver);
  return { service, recorded, ...prisma };
}

const ENABLED = { acme: { id: TENANT, edgeAutoAttachEnabled: true } };
const DISABLED = { acme: { id: TENANT, edgeAutoAttachEnabled: false } };

describe('DeclaredIntentService — the opt-in gate', () => {
  it('accepts a declaration for an enabled organization', async () => {
    const { service } = build(ENABLED);
    await expect(service.declare('acme', ACTOR, INTENT)).resolves.toEqual({
      decision: 'none',
      reason: 'resolution-not-enabled',
    });
  });

  it('refuses a DISABLED organization exactly as it refuses an UNKNOWN one', async () => {
    // The acceptance criterion is "404-equivalent behaviour", and equivalence is
    // the whole point: a distinct refusal for "disabled" would tell a member
    // being monitored — or anyone else — that the feature exists here and could
    // be switched on, which is precisely what an org that never opted in should
    // not be broadcasting.
    const disabled = build(DISABLED);
    const unknown = build({});

    const a = await disabled.service.declare('acme', ACTOR, INTENT).catch((e) => e);
    const b = await unknown.service.declare('acme', ACTOR, INTENT).catch((e) => e);

    expect(a).toBeInstanceOf(NotFoundException);
    expect(b).toBeInstanceOf(NotFoundException);
    expect(a.getStatus()).toBe(b.getStatus());
    expect(a.getResponse()).toEqual(b.getResponse());
    expect(a.message).toBe(b.message);
  });

  it('persists NOTHING and calls no resolver when the organization is disabled', async () => {
    // "Nothing unclassified is persisted" has a stronger sibling that is easy to
    // miss: for a disabled org, nothing CLASSIFIED is persisted either. The
    // declaration must not leave a trace in the audit log of an organization
    // that never opted in to receiving it.
    const resolve = jest.fn();
    const { service, recorded } = build(DISABLED, { resolve } as unknown as DeclaredIntentResolver);

    await expect(service.declare('acme', ACTOR, INTENT)).rejects.toBeInstanceOf(NotFoundException);
    expect(recorded).toHaveLength(0);
    expect(resolve).not.toHaveBeenCalled();
  });

  it('reads the setting inside a tenant scope', async () => {
    const { service, tenantScopes } = build(ENABLED);
    await service.declare('acme', ACTOR, INTENT);
    expect(tenantScopes).toContain(TENANT);
  });
});

describe('DeclaredIntentService — what gets recorded', () => {
  it('audits the declaration BEFORE consulting the resolver', async () => {
    // Order matters: a resolver that throws (or, once #235 lands, that fails
    // partway through opening an incident) must not be able to erase the fact
    // that a member declared something.
    const order: string[] = [];
    const resolver: DeclaredIntentResolver = {
      async resolve() {
        order.push('resolve');
        throw new Error('resolver exploded');
      },
    };
    const prisma = fakePrisma(ENABLED);
    const audit = {
      record: async () => {
        order.push('audit');
      },
    } as unknown as AuditService;
    const service = new DeclaredIntentService(prisma.client, audit, resolver);

    await expect(service.declare('acme', ACTOR, INTENT)).rejects.toThrow('resolver exploded');
    expect(order).toEqual(['audit', 'resolve']);
  });

  it('records the classified fields and nothing else', async () => {
    const { service, recorded } = build(ENABLED);
    await service.declare('acme', ACTOR, INTENT);

    expect(recorded).toHaveLength(1);
    const entry = recorded[0];
    expect(entry).toMatchObject({
      tenantId: TENANT,
      actorType: 'human',
      actorId: ACTOR,
      action: 'edge.intent.declared',
      outcome: 'allowed',
    });
    // The metadata is the whole of what crossed the boundary — three keys, all
    // of them from the closed schema.
    expect(Object.keys(entry.metadata as object).sort()).toEqual([
      'category',
      'entityHints',
      'startedAt',
    ]);
  });

  it('attributes the declaration to the caller the service was given', async () => {
    // There is no body field naming a member; the controller passes
    // `req.user.sub`. This pins that the service has no other source.
    const { service, recorded } = build(ENABLED);
    await service.declare('acme', ACTOR, INTENT);
    expect(recorded[0].actorId).toBe(ACTOR);
  });
});

describe('DeclaredIntentService — the resolver seam (#235)', () => {
  it('hands the resolver the resolved tenant, slug, actor and intent', async () => {
    let seen: ResolvableIntent | undefined;
    const resolver: DeclaredIntentResolver = {
      async resolve(input) {
        seen = input;
        return { decision: 'none' };
      },
    };
    const { service } = build(ENABLED, resolver);
    await service.declare('acme', ACTOR, INTENT);

    expect(seen).toEqual({ tenantId: TENANT, slug: 'acme', humanActorId: ACTOR, intent: INTENT });
  });

  it('returns the resolver decision verbatim', async () => {
    const outcome = {
      decision: 'attach' as const,
      incidentId: '0199a0f0-0000-7000-8000-0000000000cc',
      workspaceUrl: 'https://app.example.com/o/acme/incidents/0199a0f0-0000-7000-8000-0000000000cc',
    };
    const { service } = build(ENABLED, { async resolve() { return outcome; } });
    await expect(service.declare('acme', ACTOR, INTENT)).resolves.toEqual(outcome);
  });

  it('the shipped resolver decides NOTHING — it never attaches or opens', async () => {
    // Until #235 tunes join-before-create, guessing is the failure story #192
    // names outright ("junk incidents burning the feature's credibility").
    const result = await new NoopDeclaredIntentResolver().resolve();
    expect(result.decision).toBe('none');
    expect(result.incidentId).toBeUndefined();
    expect(result.workspaceUrl).toBeUndefined();
  });
});

describe('DeclaredIntentService — the admin setting', () => {
  it('reads and writes the flag', async () => {
    const { service, updates } = build(DISABLED);
    await expect(service.getAutoAttach('acme')).resolves.toEqual({ edgeAutoAttachEnabled: false });

    await expect(service.setAutoAttach('acme', true)).resolves.toEqual({ edgeAutoAttachEnabled: true });
    expect(updates).toEqual([{ id: TENANT, enabled: true }]);
    await expect(service.getAutoAttach('acme')).resolves.toEqual({ edgeAutoAttachEnabled: true });
  });

  it('turns the feature back off, and a declaration stops being accepted', async () => {
    // The rollback path. An admin switching this off must actually close the
    // door, not just hide the toggle.
    const { service } = build(ENABLED);
    await expect(service.declare('acme', ACTOR, INTENT)).resolves.toBeDefined();

    await service.setAutoAttach('acme', false);
    await expect(service.declare('acme', ACTOR, INTENT)).rejects.toBeInstanceOf(NotFoundException);
  });

  it('404s on an unknown organization for both read and write', async () => {
    const { service } = build({});
    await expect(service.getAutoAttach('nope')).rejects.toBeInstanceOf(NotFoundException);
    await expect(service.setAutoAttach('nope', true)).rejects.toBeInstanceOf(NotFoundException);
  });
});
