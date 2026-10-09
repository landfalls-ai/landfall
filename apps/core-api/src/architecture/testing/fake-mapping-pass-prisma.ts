// fake-mapping-pass-prisma.ts — 20260825-architecture-auto-mapping test helper.
//
// The "simplest honest stub" pattern `diagnosis-launcher.spec.ts` already uses for a
// `withTenant`-calling service: a `$transaction`-shaped passthrough, extended here with an
// in-memory `mappingPass`/`observation` store so `MappingPassService`'s own unit tests can
// exercise its real Prisma-calling code paths without a real database.
import { randomUUID } from 'node:crypto';

interface MappingPassRow {
  id: string;
  tenantId: string;
  trigger: string;
  status: string;
  startedAt: Date;
  finishedAt: Date | null;
  providerBudgets: unknown;
  skipped: unknown;
  summary: unknown;
}

interface ObservationRow {
  id: string;
  tenantId: string;
  mappingPassId: string;
  mapSubjectRef: string | null;
  createdAt: Date;
}

export interface FakeMappingPassPrisma {
  $transaction: (fn: (tx: unknown) => unknown) => unknown;
  mappingPasses: MappingPassRow[];
  observations: ObservationRow[];
}

/** `startedAt` timestamps are made strictly decreasing per seeded row (most-recently-seeded
 * row sorts first) so `orderBy: { startedAt: 'desc' }` behaves realistically without a real
 * clock. */
export function makeFakeMappingPassPrisma(): FakeMappingPassPrisma {
  const mappingPasses: MappingPassRow[] = [];
  const observations: ObservationRow[] = [];
  let clock = Date.now();

  const tx = {
    // withTenant's own `SELECT set_config(...)` call — a no-op here, mirroring
    // diagnosis-launcher.spec.ts's "simplest honest stub" ($executeRaw: jest.fn()). Called as
    // a tagged template literal, so it must accept that call shape even though it ignores it.
    $executeRaw: async (_strings: TemplateStringsArray, ..._values: unknown[]) => undefined,
    mappingPass: {
      create: async ({ data }: { data: Record<string, unknown> }) => {
        const row: MappingPassRow = {
          id: randomUUID(),
          tenantId: data.tenantId as string,
          trigger: data.trigger as string,
          status: (data.status as string) ?? 'running',
          startedAt: new Date(clock--),
          finishedAt: null,
          providerBudgets: data.providerBudgets ?? {},
          skipped: data.skipped ?? [],
          summary: null,
        };
        mappingPasses.push(row);
        return row;
      },
      update: async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => {
        const row = mappingPasses.find((r) => r.id === where.id);
        if (!row) throw new Error(`mappingPass ${where.id} not found`);
        Object.assign(row, data);
        return row;
      },
      findFirst: async ({ where, orderBy }: { where: Record<string, unknown>; orderBy?: { startedAt: 'asc' | 'desc' } }) => {
        const matches = mappingPasses.filter((r) => matchesWhere(r, where));
        if (matches.length === 0) return null;
        matches.sort((a, b) => (orderBy?.startedAt === 'asc' ? a.startedAt.getTime() - b.startedAt.getTime() : b.startedAt.getTime() - a.startedAt.getTime()));
        return matches[0];
      },
      findFirstOrThrow: async ({ where }: { where: Record<string, unknown> }) => {
        const row = mappingPasses.find((r) => matchesWhere(r, where));
        if (!row) throw new Error('mappingPass not found');
        return row;
      },
    },
    observation: {
      create: async ({ data }: { data: Record<string, unknown> }) => {
        const row: ObservationRow = {
          id: randomUUID(),
          tenantId: data.tenantId as string,
          mappingPassId: data.mappingPassId as string,
          mapSubjectRef: (data.mapSubjectRef as string | null) ?? null,
          createdAt: new Date(),
        };
        observations.push(row);
        return row;
      },
      findMany: async ({ where, distinct }: { where: Record<string, unknown>; distinct?: string[] }) => {
        let matches = observations.filter((r) => matchesWhere(r, where));
        if (distinct?.includes('mapSubjectRef')) {
          const seen = new Set<string>();
          matches = matches.filter((r) => {
            const key = r.mapSubjectRef ?? '';
            if (seen.has(key)) return false;
            seen.add(key);
            return true;
          });
        }
        return matches;
      },
      deleteMany: async ({ where }: { where: Record<string, unknown> }) => {
        const before = observations.length;
        const kept = observations.filter((r) => !matchesWhere(r, where));
        observations.length = 0;
        observations.push(...kept);
        return { count: before - kept.length };
      },
    },
  };

  return {
    $transaction: (fn: (tx: unknown) => unknown) => fn(tx),
    mappingPasses,
    observations,
  };
}

function matchesWhere(row: object, where: Record<string, unknown>): boolean {
  const record = row as Record<string, unknown>;
  return Object.entries(where).every(([key, condition]) => {
    const value = record[key];
    if (condition && typeof condition === 'object' && !Array.isArray(condition)) {
      const cond = condition as { not?: unknown; in?: unknown[]; lte?: Date };
      if ('not' in cond) return value !== cond.not;
      if ('in' in cond && cond.in) return cond.in.includes(value);
      if ('lte' in cond && cond.lte) return (value as Date).getTime() <= cond.lte.getTime();
      return true;
    }
    return value === condition;
  });
}
