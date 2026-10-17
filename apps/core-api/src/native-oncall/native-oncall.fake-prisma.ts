// native-oncall.fake-prisma.ts — a test-only, in-memory stand-in for the Prisma
// calls the native on-call provider and data helpers make. It filters every
// read by `tenantId` the way RLS plus the explicit filter would, so a test can
// prove a provider never answers with another tenant's rows. Not imported by
// any production file.
import type { PrismaService } from '@landfall/persistence';

export interface FakeLayer {
  id: string;
  tenantId: string;
  scheduleId: string;
  name: string;
  precedence: number;
  startsAtLocal: string;
  endsAtLocal: string | null;
  shiftKind: string;
  shiftHours: number | null;
  handoffTime: string;
  memberUserIds: string[];
  restrictions: unknown;
}

export interface FakeOverride {
  id: string;
  tenantId: string;
  scheduleId: string;
  userId: string;
  startsAt: Date;
  endsAt: Date;
  createdBy: string;
  createdAt: Date;
}

export interface FakeState {
  orgs: Array<{ id: string; slug: string; oncallSource: string | null; oncallDefaultPolicyId: string | null }>;
  users: Array<{ id: string; displayName: string | null; email: string }>;
  memberships: Array<{ tenantId: string; userId: string; status: string }>;
  schedules: Array<{ id: string; tenantId: string; name: string; timeZone: string; archivedAt: Date | null }>;
  layers: FakeLayer[];
  overrides: FakeOverride[];
  policies: Array<{ id: string; tenantId: string; name: string; steps: unknown; repeat: number; archivedAt?: Date | null }>;
}

export function emptyState(): FakeState {
  return { orgs: [], users: [], memberships: [], schedules: [], layers: [], overrides: [], policies: [] };
}

const inIds = (where: { id?: { in?: string[] } }, id: string) => !where.id?.in || where.id.in.includes(id);

export function fakePrisma(state: FakeState): PrismaService {
  const tx = {
    $executeRaw: async () => 0,
    organization: {
      findUnique: async ({ where }: { where: { id: string } }) => state.orgs.find((o) => o.id === where.id) ?? null,
    },
    membership: {
      findMany: async ({ where }: { where: { tenantId: string; status?: string } }) =>
        state.memberships
          .filter((m) => m.tenantId === where.tenantId && (!where.status || m.status === where.status))
          .map((m) => ({ userId: m.userId, user: state.users.find((u) => u.id === m.userId) ?? { displayName: null, email: 'x@example.com' } })),
    },
    onCallSchedule: {
      findMany: async ({ where }: { where: { tenantId: string; id?: { in?: string[] } } }) =>
        state.schedules
          .filter((s) => s.tenantId === where.tenantId && inIds(where, s.id))
          .map((s) => ({
            ...s,
            layers: state.layers.filter((l) => l.scheduleId === s.id && l.tenantId === where.tenantId),
            overrides: state.overrides.filter((o) => o.scheduleId === s.id && o.tenantId === where.tenantId),
          })),
    },
    onCallEscalationPolicy: {
      findMany: async ({ where }: { where: { tenantId: string; id?: { in?: string[] } } }) =>
        state.policies.filter((p) => p.tenantId === where.tenantId && inIds(where, p.id)),
    },
  };
  return {
    ...tx,
    user: {
      findMany: async ({ where }: { where: { id: { in: string[] } } }) => state.users.filter((u) => where.id.in.includes(u.id)),
    },
    $transaction: async (fn: (t: typeof tx) => Promise<unknown>) => fn(tx),
  } as unknown as PrismaService;
}
