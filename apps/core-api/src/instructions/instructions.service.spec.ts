// instructions.service.spec.ts — specs/20260921-101054-war-room-chat-context
// (FR-025, research.md R9, data-model.md `org_instruction_versions`). Proves the
// append-only versioning (max + 1), the seed from the legacy column on the
// first save, the bounds, the audit row, and what the diagnosis run receives.
//
// PR review finding (concurrent-edit data loss): `save()` used to read-then-
// write `componentSections` with no version guard, so a second admin's save
// could silently drop a first admin's concurrent section edit. These specs
// now also prove the `baseVersion` optimistic-concurrency guard: a stale
// `baseVersion` is refused with `ConflictException` (409) and writes nothing,
// a matching one succeeds and increments, and the retry loop (raised from one
// retry to the 6-attempt loop `org-memory-extraction.service.ts`'s
// `claimStart` uses) survives a raw unique-violation race without ever
// surfacing a raw 500.
import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import {
  InstructionsService,
  LEGACY_SEED_ACTOR,
  composeForRun,
  sanitizeSections,
} from './instructions.service';

jest.mock('@landfall/persistence', () => ({
  ...jest.requireActual('@landfall/persistence'),
  resolveTenantIdBySlug: jest.fn(),
  withTenant: jest.fn(),
}));
// eslint-disable-next-line @typescript-eslint/no-var-requires
const persistence = require('@landfall/persistence');

const TENANT = '11111111-1111-4111-8111-111111111111';

interface Row {
  tenantId: string;
  version: number;
  body: string;
  componentSections: unknown;
  actorId: string;
  createdAt: Date;
}

/** An in-memory stand-in for the two tables the service touches, honouring
 * the `(tenantId, version)` unique index the way Postgres would.
 *
 * `failFirstCreate`: simulates a REAL concurrent winner — the first `create`
 * call throws P2002 AND a competing row lands in `rows` at the same time (so
 * a retry's re-read sees the head has genuinely moved, which is exactly what
 * makes a `baseVersion` conflict fire on the very next attempt).
 *
 * `failCreateCountNoRace`: simulates a PURELY infra-level unique-violation —
 * the store throws P2002 the first N times with no competing row landing (the
 * version number genuinely never advanced), proving the retry loop itself
 * survives repeated raw collisions rather than the version-mismatch guard
 * doing all the work. */
function fakeDb(legacyColumn: string | null = null, opts: { failFirstCreate?: boolean; failCreateCountNoRace?: number } = {}) {
  const rows: Row[] = [];
  const org = { agentInstructions: legacyColumn };
  let createsSeen = 0;
  const tx = {
    orgInstructionVersion: {
      findFirst: jest.fn(async ({ select }: { select: Record<string, boolean> }) => {
        const head = [...rows].sort((a, b) => b.version - a.version)[0];
        if (!head) return null;
        return Object.fromEntries(Object.keys(select).map((k) => [k, (head as never)[k]]));
      }),
      findMany: jest.fn(async () => [...rows].sort((a, b) => b.version - a.version)),
      create: jest.fn(async ({ data }: { data: Omit<Row, 'createdAt'> }) => {
        createsSeen += 1;
        if (opts.failFirstCreate && createsSeen === 1) {
          // Simulate a concurrent winner: it already took this version number.
          rows.push({ ...data, actorId: 'racer', createdAt: new Date() });
          throw Object.assign(new Error('unique'), { code: 'P2002' });
        }
        if (opts.failCreateCountNoRace && createsSeen <= opts.failCreateCountNoRace) {
          // A transient/spurious P2002 — nothing actually landed.
          throw Object.assign(new Error('unique'), { code: 'P2002' });
        }
        if (rows.some((r) => r.version === data.version)) {
          throw Object.assign(new Error('unique'), { code: 'P2002' });
        }
        const row = { ...data, createdAt: new Date() };
        rows.push(row);
        return row;
      }),
    },
    organization: {
      findUnique: jest.fn(async () => ({ ...org })),
      update: jest.fn(async ({ data }: { data: { agentInstructions: string | null } }) => {
        org.agentInstructions = data.agentInstructions;
        return org;
      }),
    },
  };
  persistence.withTenant.mockImplementation(async (_p: unknown, _t: string, fn: (t: unknown) => unknown) => fn(tx));
  persistence.resolveTenantIdBySlug.mockResolvedValue(TENANT);
  return { rows, org, tx, createCallCount: () => createsSeen };
}

function makeService() {
  const audit = { record: jest.fn(async () => {}) };
  const service = new InstructionsService({} as never, audit as never);
  return { service, audit };
}

describe('InstructionsService.current / versions', () => {
  it('returns the empty document when nothing was saved', async () => {
    fakeDb();
    const { service } = makeService();
    await expect(service.current(TENANT)).resolves.toEqual({ version: 0, body: '', componentSections: {} });
    await expect(service.versions(TENANT)).resolves.toEqual([]);
  });

  it('requireTenantId is the RLS-safe resolver and 404s an unknown slug', async () => {
    fakeDb();
    const { service } = makeService();
    await expect(service.requireTenantId('acme')).resolves.toBe(TENANT);
    persistence.resolveTenantIdBySlug.mockResolvedValueOnce(null);
    await expect(service.requireTenantId('nope')).rejects.toBeInstanceOf(NotFoundException);
  });
});

describe('InstructionsService.save (append-only, FR-025)', () => {
  it('appends version 1 with no legacy column and audits instructions.changed', async () => {
    const db = fakeDb(null);
    const { service, audit } = makeService();
    const view = await service.save(TENANT, 'user-1', { body: 'Check payments first.', componentSections: { el1: 'Owned by team A' }, baseVersion: 0 });
    expect(view).toMatchObject({ version: 1, body: 'Check payments first.', componentSections: { el1: 'Owned by team A' }, updatedBy: 'user-1' });
    expect(view.updatedAt).toEqual(expect.any(String));
    expect(db.rows).toHaveLength(1);
    expect(audit.record).toHaveBeenCalledWith(
      expect.objectContaining({
        tenantId: TENANT,
        actorId: 'user-1',
        action: 'instructions.changed',
        targetType: 'organization',
        metadata: { version: 1, bodyLength: 'Check payments first.'.length, sections: 1 },
      }),
    );
  });

  it('the first save seeds version 1 from the legacy column, then writes version 2', async () => {
    const db = fakeDb('Legacy guidance.');
    const { service } = makeService();
    const view = await service.save(TENANT, 'user-1', { body: 'New guidance.', componentSections: {}, baseVersion: 0 });
    expect(view.version).toBe(2);
    expect(db.rows.map((r) => [r.version, r.body, r.actorId])).toEqual([
      [1, 'Legacy guidance.', LEGACY_SEED_ACTOR],
      [2, 'New guidance.', 'user-1'],
    ]);
    await expect(service.versions(TENANT)).resolves.toEqual([
      expect.objectContaining({ version: 2, actorId: 'user-1', bodyLength: 13 }),
      expect.objectContaining({ version: 1, actorId: LEGACY_SEED_ACTOR, bodyLength: 16 }),
    ]);
  });

  it('every later save is max + 1 and current() is the highest version', async () => {
    fakeDb(null);
    const { service } = makeService();
    await service.save(TENANT, 'a', { body: 'one', componentSections: {}, baseVersion: 0 });
    await service.save(TENANT, 'b', { body: 'two', componentSections: {}, baseVersion: 1 });
    const third = await service.save(TENANT, 'c', { body: 'three', componentSections: {}, baseVersion: 2 });
    expect(third.version).toBe(3);
    await expect(service.current(TENANT)).resolves.toMatchObject({ version: 3, body: 'three', updatedBy: 'c' });
  });

  it('mirrors the body into the legacy column (null when empty)', async () => {
    const db = fakeDb(null);
    const { service } = makeService();
    await service.save(TENANT, 'a', { body: '  Focus on payments.  ', componentSections: {}, baseVersion: 0 });
    expect(db.org.agentInstructions).toBe('Focus on payments.');
    await service.save(TENANT, 'a', { body: '', componentSections: {}, baseVersion: 1 });
    expect(db.org.agentInstructions).toBeNull();
  });

  it('rejects an over-long body, an over-long section, and too many sections', async () => {
    fakeDb(null);
    const { service } = makeService();
    await expect(service.save(TENANT, 'a', { body: 'x'.repeat(20_001), componentSections: {}, baseVersion: 0 })).rejects.toBeInstanceOf(BadRequestException);
    await expect(service.save(TENANT, 'a', { body: '', componentSections: { el: 'y'.repeat(4_001) }, baseVersion: 0 })).rejects.toBeInstanceOf(BadRequestException);
    const many = Object.fromEntries(Array.from({ length: 51 }, (_, i) => [`el${i}`, 'ok']));
    await expect(service.save(TENANT, 'a', { body: '', componentSections: many, baseVersion: 0 })).rejects.toBeInstanceOf(BadRequestException);
  });

  it('rejects a missing baseVersion (schema requires it, never defaulted)', async () => {
    fakeDb(null);
    const { service } = makeService();
    await expect(
      service.save(TENANT, 'a', { body: 'x', componentSections: {} } as unknown as Parameters<typeof service.save>[2]),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('a failed audit write never fails the save', async () => {
    fakeDb(null);
    const { service, audit } = makeService();
    audit.record.mockRejectedValueOnce(new Error('sink down'));
    await expect(service.save(TENANT, 'a', { body: 'ok', componentSections: {}, baseVersion: 0 })).resolves.toMatchObject({ version: 1 });
  });
});

describe('InstructionsService.save — optimistic concurrency (PR review finding)', () => {
  it('a stale baseVersion is refused with 409 and writes nothing', async () => {
    const db = fakeDb(null);
    const { service } = makeService();
    await service.save(TENANT, 'a', { body: 'v1 body', componentSections: {}, baseVersion: 0 });
    expect(db.rows).toHaveLength(1);

    await expect(service.save(TENANT, 'b', { body: 'stale write', componentSections: {}, baseVersion: 0 })).rejects.toBeInstanceOf(ConflictException);
    // Nothing was written by the refused save.
    expect(db.rows).toHaveLength(1);
    expect(db.rows[0].body).toBe('v1 body');
  });

  it('a matching baseVersion succeeds and increments', async () => {
    const db = fakeDb(null);
    const { service } = makeService();
    const v1 = await service.save(TENANT, 'a', { body: 'v1', componentSections: {}, baseVersion: 0 });
    expect(v1.version).toBe(1);
    const v2 = await service.save(TENANT, 'a', { body: 'v2', componentSections: {}, baseVersion: 1 });
    expect(v2.version).toBe(2);
    expect(db.rows).toHaveLength(2);
  });

  it("a legacy Beacon-panel save cannot clobber a section it never displayed — it 409s instead of dropping it", async () => {
    const db = fakeDb(null);
    const { service } = makeService();
    // Admin A opens the panel: reads v1 (no sections yet).
    const v1 = await service.save(TENANT, 'a', { body: 'Focus on payments.', componentSections: {}, baseVersion: 0 });
    expect(v1.version).toBe(1);
    // Admin B adds a component section via Settings -> Investigation: v2.
    const v2 = await service.save(TENANT, 'b', { body: 'Focus on payments.', componentSections: { compB: 'Owned by team B' }, baseVersion: 1 });
    expect(v2.version).toBe(2);
    expect(v2.componentSections).toEqual({ compB: 'Owned by team B' });

    // Admin A now saves, still holding baseVersion 1 (the version they loaded) —
    // refused, not silently overwritten.
    await expect(
      service.save(TENANT, 'a', { body: 'Focus on payments and checkout.', componentSections: {}, baseVersion: 1 }),
    ).rejects.toBeInstanceOf(ConflictException);

    // compB survives: the document is still exactly what B left it as.
    const current = await service.current(TENANT);
    expect(current.version).toBe(2);
    expect(current.componentSections).toEqual({ compB: 'Owned by team B' });
    expect(db.rows).toHaveLength(2);
  });

  it('the 409 carries the current document so the client can show what changed', async () => {
    fakeDb(null);
    const { service } = makeService();
    await service.save(TENANT, 'a', { body: 'v1', componentSections: { el: 'x' }, baseVersion: 0 });
    try {
      await service.save(TENANT, 'b', { body: 'stale', componentSections: {}, baseVersion: 0 });
      throw new Error('expected a ConflictException');
    } catch (e) {
      expect(e).toBeInstanceOf(ConflictException);
      const response = (e as ConflictException).getResponse() as { error: string; current: { version: number; body: string } };
      expect(response.error).toBe('instructions_conflict');
      expect(response.current).toMatchObject({ version: 1, body: 'v1' });
    }
  });

  it('the retry loop survives a raw unique-violation and never surfaces it as a raw error', async () => {
    // Three consecutive raw P2002s with no actual competing write — a purely
    // infra-level artifact, not a semantic conflict — the loop retries and
    // still lands version 1.
    const db = fakeDb(null, { failCreateCountNoRace: 3 });
    const { service } = makeService();
    const view = await service.save(TENANT, 'me', { body: 'mine', componentSections: {}, baseVersion: 0 });
    expect(view.version).toBe(1);
    expect(db.createCallCount()).toBe(4); // 3 failures + 1 success, well within the 6-attempt budget
  });

  it('a real race between two writers: the winner succeeds, the loser gets a clean 409, never a 500', async () => {
    const db = fakeDb(null, { failFirstCreate: true });
    const { service } = makeService();
    // "me" raced a genuine concurrent winner (the fake pushes the racer's row
    // the moment "me"'s first create attempt collides with it).
    await expect(service.save(TENANT, 'me', { body: 'mine', componentSections: {}, baseVersion: 0 })).rejects.toBeInstanceOf(ConflictException);
    expect(db.rows).toHaveLength(1);
    expect(db.rows[0].actorId).toBe('racer');
  });

  it('exhausting all 6 attempts on a persistent raw unique-violation surfaces a 409, never a raw 500', async () => {
    const db = fakeDb(null, { failCreateCountNoRace: 10 });
    const { service } = makeService();
    await expect(service.save(TENANT, 'me', { body: 'mine', componentSections: {}, baseVersion: 0 })).rejects.toBeInstanceOf(ConflictException);
    expect(db.createCallCount()).toBe(6);
  });
});

describe('InstructionsService.orgInstructionsForRun (research.md R9)', () => {
  it('composes body + a section per pinned component that has one', async () => {
    fakeDb(null);
    const { service } = makeService();
    await service.save(TENANT, 'a', {
      body: 'Always check the CDN first.',
      componentSections: { 'el-api': 'The API is owned by team Blue.', 'el-db': 'Never restart the DB.' },
      baseVersion: 0,
    });
    await expect(service.orgInstructionsForRun(TENANT, ['el-db', 'el-unknown'])).resolves.toBe(
      'Always check the CDN first.\n\n## Component el-db\nNever restart the DB.',
    );
    await expect(service.orgInstructionsForRun(TENANT, [])).resolves.toBe('Always check the CDN first.');
  });

  it('falls back to the legacy column when no version exists, null when both are empty', async () => {
    fakeDb('Legacy only.');
    const { service } = makeService();
    await expect(service.orgInstructionsForRun(TENANT, ['el-x'])).resolves.toBe('Legacy only.');
    fakeDb(null);
    await expect(service.orgInstructionsForRun(TENANT, ['el-x'])).resolves.toBeNull();
  });

  it('a version with an empty body and no matching section yields null, not an empty string', async () => {
    fakeDb('Legacy.');
    const { service } = makeService();
    await service.save(TENANT, 'a', { body: '', componentSections: { other: 'x' }, baseVersion: 0 });
    await expect(service.orgInstructionsForRun(TENANT, ['el'])).resolves.toBeNull();
  });
});

describe('pure helpers', () => {
  it('composeForRun dedupes ids and skips blank sections', () => {
    expect(composeForRun('b', { a: '  ', c: 'C' }, ['a', 'c', 'c'])).toBe('b\n\n## Component c\nC');
    expect(composeForRun('', {}, [])).toBeNull();
  });

  it('sanitizeSections keeps only string values', () => {
    expect(sanitizeSections({ a: 'x', b: 2, c: null })).toEqual({ a: 'x' });
    expect(sanitizeSections(['x'])).toEqual({});
    expect(sanitizeSections(null)).toEqual({});
  });
});
