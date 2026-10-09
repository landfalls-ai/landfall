// org-memory-admin.controller.spec.ts — specs/20260921-101054-war-room-chat-
// context (T057): `POST /o/:slug/memory` accepts an optional `expiresAt`
// (`org_memory_entries.expires_at`, migration 0068) alongside the Story 3
// hand-written-entry fields it already accepted. Same plain-construction,
// hand-built-fake style as `members.controller.spec.ts`.
//
// specs/20261002-second-brain-learning-cycle (contracts/rest.md section 1):
// `POST /o/:slug/memory/:entryId/retire`, over the real presenter, read
// service and in-memory store.
import { randomUUID } from 'node:crypto';
import { NotFoundException } from '@nestjs/common';
import { InMemoryMemoryRetriever, InMemoryMemoryStore } from '@landfall/org-memory';
import { RetireMemoryEntrySchema } from '@landfall/contracts';
import { OrgMemoryAdminController, CreateMemoryEntryWithExpirySchema } from './org-memory-admin.controller';
import { MemoryEntryPresenter } from './memory-entry-presenter';
import { OrgMemoryReadService } from './org-memory-read.service';

// The tenant arrives from `@OrgTenantId()` (PoliciesGuard resolved and
// checked it), so an unknown slug never reaches the handler; that 404 is
// covered by libs/auth's policies-guard spec.
jest.mock('@landfall/persistence', () => ({
  orgByTenantId: async () => ({ name: 'Acme Co' }),
  withTenant: async (_prisma: unknown, _tenantId: string, fn: (tx: unknown) => unknown) => fn({ incident: { findMany: async () => [] } }),
}));

function fakePrisma() {
  return {
    user: { findUnique: jest.fn(async () => ({ displayName: 'Dana Ops', email: 'dana@acme.com' })) },
    userIdentity: { findFirst: jest.fn(async () => null) },
  } as never;
}

interface ManualInput {
  subjectType: string;
  subjectKey: string;
  title: string;
  summary: string;
  tags: string[];
  expiresAt: Date | null;
}
type CreateManualMock = jest.Mock<Promise<{ id: string }>, [string, ManualInput, string, string]>;

function makeCreateManual(): CreateManualMock {
  return jest.fn(async () => ({ id: 'entry-1' })) as unknown as CreateManualMock;
}

function controllerWith(createManual: CreateManualMock) {
  const prisma = fakePrisma();
  const read = { listAllForAdmin: jest.fn(async () => []) };
  const repo = { createManual };
  return new OrgMemoryAdminController(prisma, read as never, repo as never, {} as never);
}

const REQ = { user: { sub: 'u-dana' } } as never;

describe('OrgMemoryAdminController.create — expiresAt (T057)', () => {
  it('accepts a future ISO expiresAt and passes it through to createManual as a Date', async () => {
    const createManual = makeCreateManual();
    const controller = controllerWith(createManual);
    const futureIso = new Date(Date.now() + 86_400_000).toISOString();

    await controller.create('t-acme', { subjectType: 'service', subjectKey: 'checkout-api', title: 'x', summary: 'y', expiresAt: futureIso } as never, REQ);

    expect(createManual).toHaveBeenCalledTimes(1);
    const [tenantId, input] = createManual.mock.calls[0]!;
    expect(tenantId).toBe('t-acme');
    expect(input.expiresAt).toBeInstanceOf(Date);
    expect((input.expiresAt as Date).toISOString()).toBe(futureIso);
  });

  it('omitting expiresAt defaults to null (never expires)', async () => {
    const createManual = makeCreateManual();
    const controller = controllerWith(createManual);

    await controller.create('t-acme', { subjectType: 'service', subjectKey: 'checkout-api', title: 'x', summary: 'y' } as never, REQ);

    const [, input] = createManual.mock.calls[0]!;
    expect(input.expiresAt).toBeNull();
  });

  it('an explicit null expiresAt is passed through as null', async () => {
    const createManual = makeCreateManual();
    const controller = controllerWith(createManual);

    await controller.create('t-acme', { subjectType: 'service', subjectKey: 'checkout-api', title: 'x', summary: 'y', expiresAt: null } as never, REQ);

    const [, input] = createManual.mock.calls[0]!;
    expect(input.expiresAt).toBeNull();
  });
});

// The validation itself (rejecting a past/malformed expiresAt) lives in the
// route's ZodValidationPipe, over the SAME exported schema the route wires
// up — no request-plumbing needed to assert a schema's own behaviour.
describe('CreateMemoryEntryWithExpirySchema (T057 validation)', () => {
  const BASE = { subjectType: 'service' as const, subjectKey: 'checkout-api', title: 'x', summary: 'y' };

  it('rejects a past expiresAt', () => {
    const result = CreateMemoryEntryWithExpirySchema.safeParse({ ...BASE, expiresAt: '2020-01-01T00:00:00.000Z' });
    expect(result.success).toBe(false);
  });

  it('rejects a non-ISO-datetime expiresAt', () => {
    const result = CreateMemoryEntryWithExpirySchema.safeParse({ ...BASE, expiresAt: 'not-a-date' });
    expect(result.success).toBe(false);
  });

  it('accepts null and a future datetime', () => {
    expect(CreateMemoryEntryWithExpirySchema.safeParse({ ...BASE, expiresAt: null }).success).toBe(true);
    expect(CreateMemoryEntryWithExpirySchema.safeParse({ ...BASE, expiresAt: new Date(Date.now() + 1000).toISOString() }).success).toBe(true);
  });

  it('still rejects an unknown key (strict preserved by .extend())', () => {
    const result = CreateMemoryEntryWithExpirySchema.safeParse({ ...BASE, bogus: 'nope' });
    expect(result.success).toBe(false);
  });
});

describe('OrgMemoryAdminController.retire (FR-021)', () => {
  const TENANT = 't-acme';
  const INCIDENT = randomUUID();

  async function setup() {
    const store = new InMemoryMemoryStore();
    const read = new OrgMemoryReadService(store, new InMemoryMemoryRetriever(store));
    const controller = new OrgMemoryAdminController(fakePrisma(), read, store, new MemoryEntryPresenter({} as never, read, store));
    const id = randomUUID();
    await store.applyWrite(
      TENANT,
      {
        kind: 'create',
        entryId: id,
        subjectType: 'service',
        subjectKey: 'checkout-api',
        tags: ['pool'],
        title: 'checkout-api exhausts its pool',
        summary: 'When concurrency exceeds the pool, checkout-api returns 5xx.',
        confidence: 'unconfirmed',
        sourceIncidentId: INCIDENT,
        sourceClaimRef: { incidentId: INCIDENT, seq: 7 },
        learned: { lens: 'stability', reasoning: 'r', evidence: [{ incidentId: INCIDENT, seq: 7, quote: 'pool exhausted', at: '2026-10-01T09:00:00.000Z' }] },
      },
      'system:learning',
    );
    return { store, controller, id };
  }

  it('retires the belief: it leaves the active set, stays readable, and its history carries the reason and who', async () => {
    const { store, controller, id } = await setup();

    const result = await controller.retire(TENANT, id, { reason: 'The pool was reworked in September.' }, REQ);

    // The route returns the list item, already retired.
    expect(result.entry).toMatchObject({ id, status: 'downgraded', maturity: 'retired', kind: 'lesson', title: 'checkout-api exhausts its pool' });
    expect((await store.listActive(TENANT)).some((e) => e.id === id)).toBe(false);
    expect((await store.listVisible(TENANT)).some((e) => e.id === id)).toBe(true);
    const events = await store.listEvents(TENANT, id);
    expect(events[events.length - 1]).toMatchObject({
      eventType: 'memory.entry.downgraded',
      actor: 'user:u-dana',
      payload: { reason: 'The pool was reworked in September.', actorName: 'Dana Ops' },
    });
    // Nothing was deleted: the evidence is still on the entry.
    expect((await store.getById(TENANT, id))!.evidence).toHaveLength(1);
  });

  it('answers the same 404 for an unknown id, an id that is not an id, another tenant and a belief already retired', async () => {
    const { controller, id } = await setup();
    const body = { reason: 'no longer true' };
    await expect(controller.retire(TENANT, randomUUID(), body, REQ)).rejects.toBeInstanceOf(NotFoundException);
    await expect(controller.retire(TENANT, 'not-a-uuid', body, REQ)).rejects.toBeInstanceOf(NotFoundException);
    await expect(controller.retire('t-other', id, body, REQ)).rejects.toBeInstanceOf(NotFoundException);
    await controller.retire(TENANT, id, body, REQ);
    await expect(controller.retire(TENANT, id, body, REQ)).rejects.toBeInstanceOf(NotFoundException);
  });

  it('the body is a reason of 1 to 500 characters and nothing else', () => {
    expect(RetireMemoryEntrySchema.safeParse({ reason: 'x' }).success).toBe(true);
    expect(RetireMemoryEntrySchema.safeParse({ reason: '' }).success).toBe(false);
    expect(RetireMemoryEntrySchema.safeParse({ reason: 'x'.repeat(501) }).success).toBe(false);
    expect(RetireMemoryEntrySchema.safeParse({ reason: 'x', status: 'deleted' }).success).toBe(false);
  });
});
