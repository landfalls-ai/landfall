// native-oncall-data.ts — the tenant-scoped reads native on-call shares between
// its provider (the on-call port), its CRUD service and the escalation config
// (specs/20261017-130858-native-oncall). Everything reads inside `withTenant`
// with an explicit tenant filter as well, so a missing RLS policy still cannot
// widen a read (constitution Principle II, plan.md).
import { createHash } from 'node:crypto';
import { orgByTenantId, withTenant, type PrismaService } from '@landfall/persistence';
import type {
  NativeLayer,
  NativePolicy,
  NativePolicyStep,
  NativeRestriction,
  NativeSchedule,
  NativeShift,
} from '@landfall/oncall';

export type OnCallSourceKind = 'derived' | 'landfall';

export interface NativeOrgSettings {
  source: OnCallSourceKind;
  defaultPolicyId: string | null;
}

export interface ActiveMember {
  userId: string;
  displayName: string;
  email: string;
}

export interface LoadedSchedule {
  id: string;
  name: string;
  timeZone: string;
  archivedAt: Date | null;
  engine: NativeSchedule;
}

export interface LoadedPolicy extends NativePolicy {
  name: string;
  archivedAt: Date | null;
}

/** The org's on-call source and default policy. NULL source reads as derived. */
export async function nativeOrgSettings(prisma: PrismaService, tenantId: string): Promise<NativeOrgSettings> {
  const org = await orgByTenantId(prisma, tenantId, { oncallSource: true, oncallDefaultPolicyId: true });
  return {
    source: org?.oncallSource === 'landfall' ? 'landfall' : 'derived',
    defaultPolicyId: org?.oncallDefaultPolicyId ?? null,
  };
}

/** Display name as the rest of the product shows a person, never a raw id. */
export function personName(user: { displayName: string | null; email: string }): string {
  return user.displayName?.trim() || user.email.split('@')[0] || 'a member';
}

/** The organization's active members, keyed by user id. */
export async function activeMembers(prisma: PrismaService, tenantId: string): Promise<Map<string, ActiveMember>> {
  const rows = await withTenant(prisma, tenantId, (tx) =>
    tx.membership.findMany({
      where: { tenantId, status: 'active' },
      select: { userId: true, user: { select: { displayName: true, email: true } } },
    }),
  );
  return new Map(rows.map((m) => [m.userId, { userId: m.userId, displayName: personName(m.user), email: m.user.email }]));
}

/** Display names for any user ids, members or not (an override by someone who
 * has since left still reads as a person). */
export async function namesOf(prisma: PrismaService, userIds: string[]): Promise<Map<string, string>> {
  const ids = [...new Set(userIds)].filter(Boolean);
  if (ids.length === 0) return new Map();
  const users = await prisma.user.findMany({ where: { id: { in: ids } }, select: { id: true, displayName: true, email: true } });
  return new Map(users.map((u) => [u.id, personName(u)]));
}

type LayerRow = {
  id: string;
  name: string;
  precedence: number;
  startsAtLocal: string;
  endsAtLocal: string | null;
  shiftKind: string;
  shiftHours: number | null;
  handoffTime: string;
  memberUserIds: string[];
  restrictions: unknown;
};

export function layerShift(row: Pick<LayerRow, 'shiftKind' | 'shiftHours'>): NativeShift {
  if (row.shiftKind === 'hours') return { kind: 'hours', hours: row.shiftHours ?? 24 };
  return row.shiftKind === 'daily' ? { kind: 'daily' } : { kind: 'weekly' };
}

export function toEngineLayer(row: LayerRow): NativeLayer {
  return {
    id: row.id,
    name: row.name,
    precedence: row.precedence,
    startsAtLocal: row.startsAtLocal,
    endsAtLocal: row.endsAtLocal,
    shift: layerShift(row),
    handoffTime: row.handoffTime,
    memberUserIds: row.memberUserIds,
    restrictions: (Array.isArray(row.restrictions) ? row.restrictions : []) as NativeRestriction[],
  };
}

/**
 * Schedules with their layers and the overrides that can matter in
 * [overridesFrom, overridesTo). Unknown ids are simply absent from the map.
 */
export async function loadSchedules(
  prisma: PrismaService,
  tenantId: string,
  scheduleIds: string[],
  overridesFrom: Date,
  overridesTo: Date,
): Promise<Map<string, LoadedSchedule>> {
  const ids = [...new Set(scheduleIds)];
  if (ids.length === 0) return new Map();
  const rows = await withTenant(prisma, tenantId, (tx) =>
    tx.onCallSchedule.findMany({
      where: { tenantId, id: { in: ids } },
      include: {
        layers: { where: { tenantId } },
        overrides: { where: { tenantId, endsAt: { gt: overridesFrom }, startsAt: { lt: overridesTo } } },
      },
    }),
  );
  return new Map(
    rows.map((s) => [
      s.id,
      {
        id: s.id,
        name: s.name,
        timeZone: s.timeZone,
        archivedAt: s.archivedAt,
        engine: {
          timeZone: s.timeZone,
          layers: s.layers.map(toEngineLayer),
          overrides: s.overrides.map((o) => ({
            id: o.id,
            userId: o.userId,
            startsAt: o.startsAt.toISOString(),
            endsAt: o.endsAt.toISOString(),
            createdAt: o.createdAt.toISOString(),
          })),
        },
      },
    ]),
  );
}

export function policySteps(raw: unknown): NativePolicyStep[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((s): s is { targets?: unknown; waitMinutes?: unknown } => Boolean(s) && typeof s === 'object')
    .map((s) => ({
      targets: (Array.isArray(s.targets) ? s.targets : [])
        .filter((t): t is { kind: string; id: string } => Boolean(t) && typeof t === 'object' && typeof (t as { id?: unknown }).id === 'string')
        .map((t) => ({ kind: t.kind === 'user' ? ('user' as const) : ('schedule' as const), id: t.id })),
      waitMinutes: Number(s.waitMinutes) || 5,
    }));
}

export async function loadPolicies(prisma: PrismaService, tenantId: string, policyIds: string[]): Promise<Map<string, LoadedPolicy>> {
  const ids = [...new Set(policyIds)];
  if (ids.length === 0) return new Map();
  const rows = await withTenant(prisma, tenantId, (tx) =>
    tx.onCallEscalationPolicy.findMany({ where: { tenantId, id: { in: ids } } }),
  );
  return new Map(
    rows.map((p) => [p.id, { id: p.id, name: p.name, steps: policySteps(p.steps), repeat: p.repeat, archivedAt: p.archivedAt }]),
  );
}

/**
 * The fingerprint the standing escalation approval is versioned by when the
 * source is Landfall (review #5): a sha256 of the source, the default policy id
 * and that policy's steps (targets and waits) and repeat. `undefined` for any
 * org that is not on Landfall, so its approval version is unchanged.
 */
export async function nativePolicyFingerprint(prisma: PrismaService, tenantId: string): Promise<string | undefined> {
  const settings = await nativeOrgSettings(prisma, tenantId);
  if (settings.source !== 'landfall') return undefined;
  const policy = settings.defaultPolicyId
    ? (await loadPolicies(prisma, tenantId, [settings.defaultPolicyId])).get(settings.defaultPolicyId)
    : undefined;
  const canonical = JSON.stringify({
    source: settings.source,
    policyId: settings.defaultPolicyId,
    steps: policy ? policy.steps.map((s) => ({ targets: s.targets.map((t) => [t.kind, t.id]), waitMinutes: s.waitMinutes })) : null,
    repeat: policy?.repeat ?? null,
    archived: Boolean(policy?.archivedAt),
  });
  return createHash('sha256').update(canonical).digest('hex');
}
