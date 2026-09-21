// org-memory-admin.controller.spec.ts — specs/20260921-101054-war-room-chat-
// context (T057): `POST /o/:slug/memory` accepts an optional `expiresAt`
// (`org_memory_entries.expires_at`, migration 0068) alongside the Story 3
// hand-written-entry fields it already accepted. Same plain-construction,
// hand-built-fake style as `members.controller.spec.ts`.
import { NotFoundException } from '@nestjs/common';
import { OrgMemoryAdminController, CreateMemoryEntryWithExpirySchema } from './org-memory-admin.controller';

const resolveTenantIdBySlug = jest.fn(async (_prisma: unknown, slug: string) => (slug === 'acme' ? 't-acme' : undefined));

jest.mock('@landfall/persistence', () => ({
  resolveTenantIdBySlug: (...args: unknown[]) => (resolveTenantIdBySlug as (...a: unknown[]) => unknown)(...args),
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
  return new OrgMemoryAdminController(prisma, read as never, repo as never);
}

const REQ = { user: { sub: 'u-dana' } } as never;

describe('OrgMemoryAdminController.create — expiresAt (T057)', () => {
  it('accepts a future ISO expiresAt and passes it through to createManual as a Date', async () => {
    const createManual = makeCreateManual();
    const controller = controllerWith(createManual);
    const futureIso = new Date(Date.now() + 86_400_000).toISOString();

    await controller.create('acme', { subjectType: 'service', subjectKey: 'checkout-api', title: 'x', summary: 'y', expiresAt: futureIso } as never, REQ);

    expect(createManual).toHaveBeenCalledTimes(1);
    const [tenantId, input] = createManual.mock.calls[0]!;
    expect(tenantId).toBe('t-acme');
    expect(input.expiresAt).toBeInstanceOf(Date);
    expect((input.expiresAt as Date).toISOString()).toBe(futureIso);
  });

  it('omitting expiresAt defaults to null (never expires)', async () => {
    const createManual = makeCreateManual();
    const controller = controllerWith(createManual);

    await controller.create('acme', { subjectType: 'service', subjectKey: 'checkout-api', title: 'x', summary: 'y' } as never, REQ);

    const [, input] = createManual.mock.calls[0]!;
    expect(input.expiresAt).toBeNull();
  });

  it('an explicit null expiresAt is passed through as null', async () => {
    const createManual = makeCreateManual();
    const controller = controllerWith(createManual);

    await controller.create('acme', { subjectType: 'service', subjectKey: 'checkout-api', title: 'x', summary: 'y', expiresAt: null } as never, REQ);

    const [, input] = createManual.mock.calls[0]!;
    expect(input.expiresAt).toBeNull();
  });

  it('throws NotFoundException for an unknown org slug', async () => {
    const createManual = makeCreateManual();
    const controller = controllerWith(createManual);
    await expect(
      controller.create('nope', { subjectType: 'service', subjectKey: 'x', title: 'x', summary: 'y' } as never, REQ),
    ).rejects.toBeInstanceOf(NotFoundException);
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
