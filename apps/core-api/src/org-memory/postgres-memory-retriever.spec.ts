// postgres-memory-retriever.spec.ts — specs/20260921-101054-war-room-chat-
// context (T054, research.md R12, FR-029): the +0.2/-0.2 related-incident-
// judgment boost `findRelevant` now applies on top of its existing
// lexical+vector fusion, and — the load-bearing regression guard — that a
// retriever with NO judgments on record behaves EXACTLY as it did before
// this change (same entries, same order, same scores).
//
// Same hand-built-fake-Prisma style as `org-memory-embedding-write.spec.ts`
// (no real DB; a small, honest fake implementing exactly the Prisma surface
// `findRelevant`/`applyRelatedJudgments` issue: `orgMemoryEntry.findMany`,
// `relatedIncidentJudgment.findMany`, and `withTenant`'s own
// `$executeRaw` set_config call via `$transaction`).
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
  createdAt: Date;
  updatedAt: Date;
  expiresAt: Date | null;
}

interface FakeJudgmentRow {
  relatedIncidentId: string;
  verdict: string;
}

function entry(overrides: Partial<FakeEntryRow> & Pick<FakeEntryRow, 'id' | 'sourceIncidentIds' | 'tags'>): FakeEntryRow {
  return {
    tenantId: TENANT,
    title: overrides.title ?? overrides.id,
    summary: overrides.summary ?? 'a summary',
    status: 'active',
    revision: 1,
    subjectType: 'service',
    subjectKey: 'checkout-api',
    confidence: 'established',
    createdAt: new Date('2026-01-01T00:00:00Z'),
    updatedAt: new Date('2026-01-01T00:00:00Z'),
    expiresAt: null,
    ...overrides,
  };
}

/** A never-embeds provider (returns null) — every test here exercises the
 * LEXICAL path only, which is the surface `applyRelatedJudgments` boosts;
 * the vector half is untouched by this feature and covered elsewhere. */
function noVectorProvider(): EmbeddingProvider {
  return { dimensions: 1024, embed: async () => null };
}

function makeFakePrisma(entries: FakeEntryRow[], judgments: FakeJudgmentRow[] = []) {
  const judgmentCalls: unknown[] = [];
  const tx = {
    $executeRaw: async () => undefined,
    orgMemoryEntry: {
      findMany: async () => entries,
    },
    relatedIncidentJudgment: {
      findMany: async ({ where }: { where: { relatedIncidentId: { in: string[] } } }) => {
        judgmentCalls.push(where);
        const ids = new Set(where.relatedIncidentId.in);
        return judgments.filter((j) => ids.has(j.relatedIncidentId));
      },
    },
  };
  const prisma = { $transaction: async (fn: (tx: unknown) => unknown) => fn(tx) };
  return { prisma: prisma as never, judgmentCalls };
}

describe('PostgresMemoryRetriever.findRelevant — related-incident judgment boost (T054)', () => {
  it('behaves exactly as before when there are no judgments on record (regression guard)', async () => {
    // Two entries, both lexically matching "checkout" — B has a stronger
    // overlap (2 shared tags) than A (1), so B ranks first on the lexical
    // signal alone, unboosted.
    const a = entry({ id: 'entry-a', sourceIncidentIds: ['inc-1'], tags: ['checkout', 'api'] });
    const b = entry({ id: 'entry-b', sourceIncidentIds: ['inc-2'], tags: ['checkout', 'api', 'timeout'] });
    const { prisma } = makeFakePrisma([a, b], []);
    const retriever = new PostgresMemoryRetriever(prisma, noVectorProvider());

    const result = await retriever.findRelevant(TENANT, 'checkout api timeout', { limit: 5 });

    expect(result.entries.map((r) => r.entry.id)).toEqual(['entry-b', 'entry-a']);
    expect(result.degraded).toBe(true); // the stub provider always returns null
  });

  it('boosts an entry +0.2 when one of its source incidents was judged related, enough to reorder it above a lexically-stronger entry', async () => {
    const strong = entry({ id: 'entry-strong', sourceIncidentIds: ['inc-strong'], tags: ['checkout', 'api', 'timeout'] });
    const weak = entry({ id: 'entry-weak', sourceIncidentIds: ['inc-weak'], tags: ['checkout', 'api'] });
    const { prisma } = makeFakePrisma([strong, weak], [{ relatedIncidentId: 'inc-weak', verdict: 'related' }]);
    const retriever = new PostgresMemoryRetriever(prisma, noVectorProvider());

    // Unboosted, `strong` (2 shared tags) ranks ahead of `weak` (1 shared
    // tag) — the RRF gap between adjacent lexical ranks is tiny (~1/61 vs
    // ~1/62), so +0.2 on `weak` is enough to flip the order.
    const result = await retriever.findRelevant(TENANT, 'checkout api timeout', { limit: 5 });

    expect(result.entries.map((r) => r.entry.id)).toEqual(['entry-weak', 'entry-strong']);
  });

  it('penalizes an entry -0.2 when one of its source incidents was judged not_related', async () => {
    const a = entry({ id: 'entry-a', sourceIncidentIds: ['inc-a'], tags: ['checkout', 'api', 'timeout'] });
    const b = entry({ id: 'entry-b', sourceIncidentIds: ['inc-b'], tags: ['checkout', 'api'] });
    const { prisma } = makeFakePrisma([a, b], [{ relatedIncidentId: 'inc-a', verdict: 'not_related' }]);
    const retriever = new PostgresMemoryRetriever(prisma, noVectorProvider());

    // `a` starts ahead of `b` on the lexical signal alone; the penalty must
    // be enough to drop it behind `b`.
    const result = await retriever.findRelevant(TENANT, 'checkout api timeout', { limit: 5 });

    expect(result.entries.map((r) => r.entry.id)).toEqual(['entry-b', 'entry-a']);
  });

  it('a related verdict on one source incident and a not_related verdict on a different source incident of the SAME entry net to zero — order and scores unaffected', async () => {
    const both = entry({ id: 'entry-both', sourceIncidentIds: ['inc-related', 'inc-not-related'], tags: ['checkout', 'api'] });
    const plain = entry({ id: 'entry-plain', sourceIncidentIds: ['inc-plain'], tags: ['checkout', 'api'] });

    const { prisma: unjudgedPrisma } = makeFakePrisma([both, plain], []);
    const baseline = await new PostgresMemoryRetriever(unjudgedPrisma, noVectorProvider()).findRelevant(TENANT, 'checkout api', { limit: 5 });

    const { prisma } = makeFakePrisma(
      [both, plain],
      [
        { relatedIncidentId: 'inc-related', verdict: 'related' },
        { relatedIncidentId: 'inc-not-related', verdict: 'not_related' },
      ],
    );
    const result = await new PostgresMemoryRetriever(prisma, noVectorProvider()).findRelevant(TENANT, 'checkout api', { limit: 5 });

    // `entry-both` carries BOTH a related and a not_related verdict (on two
    // different source incidents) — the +0.2/-0.2 nets to zero, so this run
    // is byte-identical to the unjudged baseline: same order, same scores.
    expect(result.entries.map((r) => r.entry.id)).toEqual(baseline.entries.map((r) => r.entry.id));
    expect(result.entries.map((r) => r.score)).toEqual(baseline.entries.map((r) => r.score));
  });

  it('a judgments-table read failure degrades to no boost rather than failing the whole ranking', async () => {
    const a = entry({ id: 'entry-a', sourceIncidentIds: ['inc-a'], tags: ['checkout', 'api'] });
    const prisma = {
      $transaction: async (fn: (tx: unknown) => unknown) =>
        fn({
          $executeRaw: async () => undefined,
          orgMemoryEntry: { findMany: async () => [a] },
          relatedIncidentJudgment: { findMany: async () => Promise.reject(new Error('db unavailable')) },
        }),
    } as never;
    const retriever = new PostgresMemoryRetriever(prisma, noVectorProvider());

    const result = await retriever.findRelevant(TENANT, 'checkout api', { limit: 5 });

    expect(result.entries.map((r) => r.entry.id)).toEqual(['entry-a']);
  });

  it('never queries judgments when the candidate pool is empty (nothing lexically or vector-matched)', async () => {
    const { prisma, judgmentCalls } = makeFakePrisma([], []);
    const retriever = new PostgresMemoryRetriever(prisma, noVectorProvider());

    const result = await retriever.findRelevant(TENANT, 'nothing matches this', { limit: 5 });

    expect(result.entries).toEqual([]);
    expect(judgmentCalls).toHaveLength(0);
  });
});
