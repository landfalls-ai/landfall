// org-memory-embedding-write.spec.ts — 20260823-grandbo-memory-architecture,
// tasks.md T018. Unit tests (mocked `EmbeddingProvider`, no real DB — the raw
// SQL itself is already covered live by T010/T011's Testcontainers suite,
// review S7) confirming all FOUR real write sites (research.md R1) trigger
// the retriever's `indexEntry` with the right `(title, summary)`, and that a
// provider failure leaves the entry created/updated normally with `embedding`
// still NULL (FR-007's write-side guarantee) rather than failing the write.
//
// pluggable-core T072: the repository was split into `PostgresMemoryStore`
// (the four write sites) and `PostgresMemoryRetriever` (the embed + UPDATE,
// now `indexEntry`); this spec drives the store with a real retriever over the
// same fake Prisma, exactly as the module wires them.
//
// The store talks to Prisma exclusively through `withTenant`
// (`@landfall/persistence`), which itself calls `prisma.$transaction(fn)`.
// Rather than mock Prisma's generated client surface directly (brittle,
// couples this test to Prisma's own internal shape), this file provides a
// small, honest in-memory fake implementing exactly the operations the
// store and retriever issue — `orgMemoryEvent`/`orgMemoryEntry` create/update/
// findFirst, plus `$executeRaw` for both `withTenant`'s own `set_config` call
// and `indexEntry`'s vector UPDATE.
import { PostgresMemoryStore } from './postgres-memory-store';
import { PostgresMemoryRetriever } from './postgres-memory-retriever';
import type { EmbeddingProvider } from '@landfall/org-memory';

const TENANT = '11111111-1111-1111-1111-111111111111';

interface FakeEntryRow {
  id: string;
  tenantId: string;
  title: string;
  summary: string;
  status: string;
  revision: number;
  sourceIncidentIds: string[];
  subjectType: string;
  subjectKey: string;
  tags: string[];
  confidence: string;
  createdByUserId?: string | null;
  createdByName?: string | null;
  createdAt: Date;
  updatedAt: Date;
}

/** A minimal, honest in-memory fake for exactly the Prisma surface
 * `PostgresMemoryStore`/`PostgresMemoryRetriever` use — see file header. */
function makeFakePrisma() {
  const entries = new Map<string, FakeEntryRow>();
  const eventSeqs = new Map<string, number>();
  const vectorUpdates: Array<{ id: string; vec: string }> = [];

  const tx = {
    orgMemoryEvent: {
      findFirst: async ({ where }: { where: { entryId: string } }) => {
        const seq = eventSeqs.get(where.entryId);
        return seq ? { seq } : null;
      },
      create: async ({ data }: { data: { entryId: string; seq: number } }) => {
        eventSeqs.set(data.entryId, data.seq);
        return data;
      },
    },
    orgMemoryEntry: {
      create: async ({ data }: { data: FakeEntryRow }) => {
        const row = { ...data, createdAt: new Date(), updatedAt: new Date() };
        entries.set(data.id, row);
        return row;
      },
      update: async ({ where, data }: { where: { id: string }; data: Partial<FakeEntryRow> }) => {
        const current = entries.get(where.id)!;
        const updated = { ...current, ...data, updatedAt: new Date() };
        entries.set(where.id, updated);
        return updated;
      },
      // The guarded write every mutation of an existing entry goes through
      // (review round 2026-10-02, R6): it lands only on the revision that was read.
      updateMany: async ({ where, data }: { where: { id: string; revision?: number }; data: Partial<FakeEntryRow> }) => {
        const current = entries.get(where.id);
        if (!current || (where.revision !== undefined && current.revision !== where.revision)) return { count: 0 };
        entries.set(where.id, { ...current, ...data, updatedAt: new Date() });
        return { count: 1 };
      },
      findFirst: async ({ where }: { where: { id: string } }) => entries.get(where.id) ?? null,
    },
    $executeRaw: async (strings: TemplateStringsArray, ...values: unknown[]) => {
      // `withTenant`'s own `set_config` call also lands here — only capture
      // ones that look like the embedding UPDATE this test cares about.
      const sql = strings.join('?');
      if (sql.includes('SET embedding')) {
        vectorUpdates.push({ id: String(values[1]), vec: String(values[0]) });
      }
      return undefined;
    },
  };

  const prisma = {
    $transaction: async (fn: (tx: unknown) => unknown) => fn(tx),
    // Post-merge review fix (2026-08-21): `indexEntry` runs its UPDATE
    // through its own `withTenant` call (a separate transaction from the
    // entry's own write, but still AFTER it commits, per research.md R2)
    // rather than a bare `this.prisma.$executeRaw` — the bare call never set
    // the `app.tenant_id` GUC RLS checks, so it silently matched zero rows
    // under `landfall_app`. `$transaction` above already routes to `tx`, so
    // no separate top-level `$executeRaw` is exercised by this code path any
    // more; kept for the rare case a future call site adds one outside
    // `withTenant`.
    $executeRaw: tx.$executeRaw,
  };

  return { prisma: prisma as never, entries, vectorUpdates };
}

function mockProvider(impl: EmbeddingProvider['embed']): { provider: EmbeddingProvider; embed: jest.Mock } {
  const embed = jest.fn(impl);
  return { provider: { dimensions: 1024, embed }, embed };
}

function makeStore(prisma: never, provider: EmbeddingProvider): PostgresMemoryStore {
  return new PostgresMemoryStore(prisma, new PostgresMemoryRetriever(prisma, provider));
}

const flush = () => new Promise((r) => setImmediate(r));

describe('PostgresMemoryStore — indexEntry wiring across all four write sites (T018)', () => {
  it('applyWrite create: triggers embed with title+summary, and a real vector UPDATE follows a successful embed', async () => {
    const { prisma, vectorUpdates } = makeFakePrisma();
    const { provider, embed } = mockProvider(async () => [0.1, 0.2, 0.3]);
    const repo = makeStore(prisma, provider);

    await repo.applyWrite(
      TENANT,
      { kind: 'create', title: 'db pool exhausted', summary: 'core-api ran out of connections', confidence: 'established', subjectType: 'service', subjectKey: 'core-api', tags: ['core-api'], sourceIncidentId: 'inc-1', sourceClaimRef: { incidentId: 'inc-1', seq: 1 } },
      'system:test',
    );
    await flush(); // flush the fire-and-forget indexEntry
    await flush();

    expect(embed).toHaveBeenCalledWith('db pool exhausted\ncore-api ran out of connections', { tenantId: expect.any(String) });
    expect(vectorUpdates).toHaveLength(1);
  });

  it('applyWrite revise: triggers embed with the REVISED title+summary, not the original', async () => {
    const { prisma, entries, vectorUpdates } = makeFakePrisma();
    const { provider, embed } = mockProvider(async () => [0.1]);
    const repo = makeStore(prisma, provider);

    await repo.applyWrite(TENANT, { kind: 'create', title: 'original', summary: 'original summary', confidence: 'established', subjectType: 'service', subjectKey: 'x', tags: [], sourceIncidentId: 'inc-1', sourceClaimRef: { incidentId: 'inc-1', seq: 1 } }, 'system:test');
    await flush();
    await flush();
    // applyWrite's own return type is void — the entry id isn't handed back,
    // so read it from the fake's own in-memory store (exactly one entry
    // exists at this point).
    const entryId = [...entries.keys()][0];
    embed.mockClear();
    vectorUpdates.length = 0;

    await repo.applyWrite(TENANT, { kind: 'revise', entryId, subjectType: 'service', subjectKey: 'x', title: 'revised title', summary: 'revised summary', confidence: 'established', sourceIncidentId: 'inc-2', sourceClaimRef: { incidentId: 'inc-1', seq: 1 } }, 'system:test');
    await flush();
    await flush();

    expect(embed).toHaveBeenCalledWith('revised title\nrevised summary', { tenantId: expect.any(String) });
    expect(vectorUpdates).toHaveLength(1);
  });

  it('applyWrite revise: migrates the entry to the subject on the write (20260904-095747 R5, PR #2174 review) — a stale tag-derived key does not survive a re-extraction', async () => {
    const { prisma, entries } = makeFakePrisma();
    const { provider } = mockProvider(async () => [0.1]);
    const repo = makeStore(prisma, provider);

    await repo.applyWrite(TENANT, { kind: 'create', title: 'checkout-api 5xx', summary: 'pool exhaustion', confidence: 'established', subjectType: 'other', subjectKey: 'checkout-api-5xx-load', tags: [], sourceIncidentId: 'inc-1', sourceClaimRef: { incidentId: 'inc-1', seq: 1 } }, 'system:test');
    await flush();
    const entryId = [...entries.keys()][0];
    expect(entries.get(entryId)).toMatchObject({ subjectType: 'other', subjectKey: 'checkout-api-5xx-load' });

    await repo.applyWrite(TENANT, { kind: 'revise', entryId, subjectType: 'service', subjectKey: 'checkout-api', title: 'checkout-api 5xx', summary: 'pool exhaustion', confidence: 'established', sourceIncidentId: 'inc-1', sourceClaimRef: { incidentId: 'inc-1', seq: 1 } }, 'system:test');
    await flush();

    expect(entries.get(entryId)).toMatchObject({ subjectType: 'service', subjectKey: 'checkout-api', status: 'active', revision: 2 });
  });

  it("createManual: triggers embed with the manual entry's title+summary", async () => {
    const { prisma, vectorUpdates } = makeFakePrisma();
    const { provider, embed } = mockProvider(async () => [0.5, 0.5]);
    const repo = makeStore(prisma, provider);

    await repo.createManual(TENANT, { subjectType: 'service', subjectKey: 'checkout-api', title: 'manual title', summary: 'manual summary', tags: ['checkout-api'] }, 'user-1', 'Test User');
    await flush();
    await flush();

    expect(embed).toHaveBeenCalledWith('manual title\nmanual summary', { tenantId: expect.any(String) });
    expect(vectorUpdates).toHaveLength(1);
  });

  it('correct(): triggers embed with the CORRECTED title+summary after an admin patch', async () => {
    const { prisma, vectorUpdates } = makeFakePrisma();
    const { provider, embed } = mockProvider(async () => [0.9]);
    const repo = makeStore(prisma, provider);

    const created = await repo.createManual(TENANT, { subjectType: 'service', subjectKey: 'checkout-api', title: 'before', summary: 'before summary', tags: [] }, 'user-1', 'Test User');
    await flush();
    await flush();
    embed.mockClear();
    vectorUpdates.length = 0;

    // createManual leaves the entry 'active', and nextStatus('active',
    // 'memory.entry.corrected') is a defined no-op transition (an admin can
    // correct an already-active entry's wording without it having been
    // conflicted first) — so this drives correct() through its real,
    // supported path.
    await repo.correct(TENANT, created.id, 'user-1', { title: 'after', summary: 'after summary' });
    await flush();
    await flush();

    expect(embed).toHaveBeenCalledWith('after\nafter summary', { tenantId: expect.any(String) });
    expect(vectorUpdates).toHaveLength(1);
  });

  it("FR-007 write-side guarantee: a provider that REJECTS still leaves the entry created, embedding left NULL, and the caller's own promise resolves (never rejects)", async () => {
    const { prisma, entries, vectorUpdates } = makeFakePrisma();
    const { provider } = mockProvider(async () => {
      throw new Error('simulated provider outage');
    });
    const repo = makeStore(prisma, provider);

    await expect(
      repo.applyWrite(TENANT, { kind: 'create', title: 'title', summary: 'summary', confidence: 'established', subjectType: 'service', subjectKey: 'x', tags: [], sourceIncidentId: 'inc-1', sourceClaimRef: { incidentId: 'inc-1', seq: 1 } }, 'system:test'),
    ).resolves.toBeUndefined();
    await flush();
    await flush();

    expect(entries.size).toBe(1); // the entry itself was created successfully
    expect(vectorUpdates).toHaveLength(0); // no UPDATE ever ran — embedding stays NULL
  });

  it('FR-007 write-side guarantee: a provider that degrades gracefully (returns null) also leaves embedding NULL without any UPDATE', async () => {
    const { prisma, entries, vectorUpdates } = makeFakePrisma();
    const { provider } = mockProvider(async () => null);
    const repo = makeStore(prisma, provider);

    const created = await repo.createManual(TENANT, { subjectType: 'service', subjectKey: 'x', title: 't', summary: 's', tags: [] }, 'user-1', 'Test User');
    await flush();
    await flush();

    expect(entries.has(created.id)).toBe(true);
    expect(vectorUpdates).toHaveLength(0);
  });

  it('correct()/delete() on an unknown id reject with the port\'s MemoryNotFoundError (the controller\'s 404), never a Nest exception from the store', async () => {
    const { prisma } = makeFakePrisma();
    const { provider } = mockProvider(async () => null);
    const repo = makeStore(prisma, provider);
    await expect(repo.correct(TENANT, 'missing', 'user-1', { title: 'x' })).rejects.toMatchObject({ name: 'MemoryNotFoundError' });
    await expect(repo.delete(TENANT, 'missing', 'user-1')).rejects.toMatchObject({ name: 'MemoryNotFoundError' });
  });

  it('capabilities(): declares the vector(1024) column width, no temporal model, no self-extraction', () => {
    const { prisma } = makeFakePrisma();
    const { provider } = mockProvider(async () => null);
    const repo = makeStore(prisma, provider);
    expect(repo.name).toBe('postgres');
    expect(repo.capabilities()).toEqual({ embeddingDimensions: 1024, temporal: false, extractsItself: false });
  });
});
