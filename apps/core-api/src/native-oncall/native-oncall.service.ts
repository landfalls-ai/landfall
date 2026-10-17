// native-oncall.service.ts — schedules, layers, overrides, escalation policies
// and the on-call source for Landfall's own on-call
// (specs/20261017-130858-native-oncall, contracts/http.md, data-model.md).
//
// Every read and write goes through `withTenant` with an explicit tenant filter,
// and every write is recorded with `AuditService.record` (FR-007, research.md
// R7), best-effort like every other semantic audit write: the global audit
// interceptor's row exists regardless. Another organization's ids are a 404.
//
// Times: layers are stored in the schedule's local wall time; overrides as
// instants (review #8). Views never carry a raw id where a person is shown;
// every person comes with a display name.
import { DateTime } from 'luxon';
import { BadRequestException, ConflictException, ForbiddenException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { AuditService } from '@landfall/observability';
import { PrismaService, resolveTenantIdBySlug, withTenant } from '@landfall/persistence';
import {
  MAX_SHIFT_WINDOW_DAYS,
  shiftsMerged,
  shiftsUnmerged,
  whoIsOnCall,
  type NativePolicyStep,
  type Segment,
} from '@landfall/oncall';
import type {
  NativeLayerInput,
  NativeOnCallSourcePut,
  NativeOverrideCreate,
  NativePolicyCreate,
  NativePolicyPatch,
  NativeScheduleCreate,
  NativeSchedulePatch,
} from '@landfall/contracts';
import { isOrgAdmin } from '../organizations/org-admin';
import { IntegrationsService } from '../integrations/integrations.service';
import {
  activeMembers,
  layerShift,
  loadSchedules,
  namesOf,
  nativeOrgSettings,
  policySteps,
  type ActiveMember,
  type LoadedSchedule,
  type OnCallSourceKind,
} from './native-oncall-data';

const DAY_MS = 86_400_000;
/** The schedules list's lookahead for "next". */
const LIST_HORIZON_DAYS = 14;

export interface OnCallPersonView {
  userId: string;
  displayName: string;
  until: string;
}

export interface ScheduleSummaryView {
  id: string;
  name: string;
  timeZone: string;
  now: OnCallPersonView | null;
  next: OnCallPersonView | null;
  gapNow: boolean;
}

export interface LayerView {
  id: string;
  name: string;
  startsAtLocal: string;
  endsAtLocal: string | null;
  shift: { kind: 'daily' | 'weekly' | 'hours'; hours?: number };
  handoffTime: string;
  memberUserIds: string[];
  restrictions: Array<{ days: string[]; from: string; to: string }>;
}

export interface OverrideView {
  id: string;
  userId: string;
  displayName: string;
  startsAt: string;
  endsAt: string;
  mine: boolean;
}

export interface ScheduleDetailView {
  id: string;
  name: string;
  timeZone: string;
  layers: LayerView[];
  overrides: OverrideView[];
  memberIssues: Array<{ userId: string; reason: 'not-a-member' }>;
}

export interface ShiftsView {
  timeZone: string;
  segments: Array<{ start: string; end: string; userId: string | null; displayName: string | null; source: Segment['source'] }>;
}

export interface TimelineSeg {
  start: string;
  end: string;
  userId: string | null;
  displayName: string | null;
  source: Segment['source'];
}

export interface TimelineView {
  timeZone: string;
  from: string;
  to: string;
  /** What actually rings: layers and overrides merged, gaps included. */
  final: TimelineSeg[];
  /** Each layer on its own, in precedence order (highest first), gaps omitted. */
  layers: Array<{ id: string; name: string; segments: TimelineSeg[] }>;
  /** The override rows that touch the window. */
  overrides: TimelineSeg[];
}

/** The longest window the timeline serves. */
export const MAX_TIMELINE_DAYS = 31;

export interface PolicyView {
  id: string;
  name: string;
  steps: NativePolicyStep[];
  repeat: number;
  archivedAt: string | null;
}

export interface SourceView {
  source: OnCallSourceKind;
  defaultPolicyId: string | null;
  /** False when Landfall is the source but no usable default policy is set. */
  complete: boolean;
  /** What the org's connections would choose (e.g. 'pagerduty'), or null. */
  derivedProvider: string | null;
  /** The caller's own user id, so the On-call tab can offer "add an override
   * for me" without matching on names. */
  viewerUserId: string;
}

@Injectable()
export class NativeOnCallService {
  private readonly log = new Logger(NativeOnCallService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly integrations: IntegrationsService,
  ) {}

  /** Unknown slug: 404. */
  async requireTenantId(slug: string): Promise<string> {
    const tenantId = await resolveTenantIdBySlug(this.prisma, slug);
    if (!tenantId) throw new NotFoundException(`Organization not found: ${slug}`);
    return tenantId;
  }

  // ---- schedules ----

  async listSchedules(tenantId: string, now = new Date()): Promise<{ items: ScheduleSummaryView[] }> {
    const rows = await withTenant(this.prisma, tenantId, (tx) =>
      tx.onCallSchedule.findMany({ where: { tenantId, archivedAt: null }, orderBy: { name: 'asc' }, select: { id: true } }),
    );
    const loaded = await this.load(tenantId, rows.map((r) => r.id), now);
    const members = await activeMembers(this.prisma, tenantId);
    const items = rows
      .map((r) => loaded.get(r.id))
      .filter((s): s is LoadedSchedule => Boolean(s))
      .map((s) => this.summary(s, members, now));
    return { items };
  }

  async createSchedule(tenantId: string, actorId: string, body: NativeScheduleCreate): Promise<ScheduleSummaryView> {
    await this.assertScheduleNameFree(tenantId, body.name);
    const row = await withTenant(this.prisma, tenantId, (tx) =>
      tx.onCallSchedule.create({
        data: { tenantId, name: body.name, timeZone: body.timeZone, createdBy: actorId, updatedBy: actorId },
      }),
    );
    await this.record(tenantId, actorId, 'oncall.schedule.created', 'oncall_schedule', row.id, { name: row.name, timeZone: row.timeZone });
    return this.scheduleSummary(tenantId, row.id);
  }

  async getSchedule(tenantId: string, scheduleId: string, viewerUserId: string, now = new Date()): Promise<ScheduleDetailView> {
    const row = await withTenant(this.prisma, tenantId, (tx) =>
      tx.onCallSchedule.findFirst({
        where: { tenantId, id: scheduleId },
        include: {
          layers: { where: { tenantId }, orderBy: { precedence: 'desc' } },
          overrides: { where: { tenantId, endsAt: { gt: now } }, orderBy: { startsAt: 'asc' } },
        },
      }),
    );
    if (!row) throw new NotFoundException('schedule not found');
    const members = await activeMembers(this.prisma, tenantId);
    const names = await namesOf(this.prisma, row.overrides.map((o) => o.userId));
    const issues = new Set<string>();
    for (const l of row.layers) for (const u of l.memberUserIds) if (!members.has(u)) issues.add(u);
    for (const o of row.overrides) if (!members.has(o.userId)) issues.add(o.userId);
    return {
      id: row.id,
      name: row.name,
      timeZone: row.timeZone,
      layers: row.layers.map((l) => {
        const shift = layerShift(l);
        return {
          id: l.id,
          name: l.name,
          startsAtLocal: l.startsAtLocal,
          endsAtLocal: l.endsAtLocal,
          shift: shift.kind === 'hours' ? { kind: 'hours', hours: shift.hours } : { kind: shift.kind },
          handoffTime: l.handoffTime,
          memberUserIds: l.memberUserIds,
          restrictions: (Array.isArray(l.restrictions) ? l.restrictions : []) as LayerView['restrictions'],
        };
      }),
      overrides: row.overrides.map((o) => ({
        id: o.id,
        userId: o.userId,
        displayName: members.get(o.userId)?.displayName ?? names.get(o.userId) ?? 'a former member',
        startsAt: o.startsAt.toISOString(),
        endsAt: o.endsAt.toISOString(),
        mine: o.createdBy === viewerUserId,
      })),
      memberIssues: [...issues].map((userId) => ({ userId, reason: 'not-a-member' as const })),
    };
  }

  async patchSchedule(tenantId: string, scheduleId: string, actorId: string, body: NativeSchedulePatch): Promise<ScheduleSummaryView> {
    const existing = await this.requireSchedule(tenantId, scheduleId);
    if (body.name !== undefined && body.name.toLowerCase() !== existing.name.toLowerCase()) {
      await this.assertScheduleNameFree(tenantId, body.name);
    }
    await withTenant(this.prisma, tenantId, (tx) =>
      tx.onCallSchedule.update({
        where: { id: scheduleId },
        data: { ...(body.name !== undefined ? { name: body.name } : {}), ...(body.timeZone !== undefined ? { timeZone: body.timeZone } : {}), updatedBy: actorId },
      }),
    );
    await this.record(tenantId, actorId, 'oncall.schedule.updated', 'oncall_schedule', scheduleId, { ...body });
    return this.scheduleSummary(tenantId, scheduleId);
  }

  /** Refused while a non-archived policy targets it (data-model referential rules). */
  async archiveSchedule(tenantId: string, scheduleId: string, actorId: string): Promise<void> {
    const schedule = await this.requireSchedule(tenantId, scheduleId);
    if (schedule.archivedAt) return;
    const policies = await withTenant(this.prisma, tenantId, (tx) =>
      tx.onCallEscalationPolicy.findMany({ where: { tenantId, archivedAt: null }, select: { id: true, steps: true } }),
    );
    const policyIds = policies
      .filter((p) => policySteps(p.steps).some((s) => s.targets.some((t) => t.kind === 'schedule' && t.id === scheduleId)))
      .map((p) => p.id);
    if (policyIds.length) throw new ConflictException({ reason: 'in-use', policyIds });
    await withTenant(this.prisma, tenantId, (tx) =>
      tx.onCallSchedule.update({ where: { id: scheduleId }, data: { archivedAt: new Date(), updatedBy: actorId } }),
    );
    await this.record(tenantId, actorId, 'oncall.schedule.archived', 'oncall_schedule', scheduleId, { name: schedule.name });
  }

  /**
   * Replace the schedule's layers with this ordered set (review #7). Existing
   * ids are kept, new rows get ids, rows not in the set are deleted, and
   * precedence is `layers.length - index`, so the first is highest. Members
   * must be active members of the organization.
   */
  async putLayers(tenantId: string, scheduleId: string, actorId: string, layers: NativeLayerInput[]): Promise<ScheduleDetailView> {
    await this.requireSchedule(tenantId, scheduleId);
    const members = await activeMembers(this.prisma, tenantId);
    const notMembers = [...new Set(layers.flatMap((l) => l.memberUserIds))].filter((u) => !members.has(u));
    if (notMembers.length) throw new BadRequestException({ message: 'every layer member must be an active member of the organization', userIds: notMembers });

    await withTenant(this.prisma, tenantId, async (tx) => {
      const existing = await tx.onCallLayer.findMany({ where: { tenantId, scheduleId }, select: { id: true } });
      const existingIds = new Set(existing.map((l) => l.id));
      for (const l of layers) {
        if (l.id && !existingIds.has(l.id)) throw new BadRequestException(`layer ${l.id} does not belong to this schedule`);
      }
      const keep = new Set(layers.map((l) => l.id).filter((id): id is string => Boolean(id)));
      await tx.onCallLayer.deleteMany({ where: { tenantId, scheduleId, id: { notIn: [...keep] } } });
      // Park kept rows on negative precedences first, so the new order never
      // collides with the old one (the unique constraint is also deferred).
      for (const id of keep) {
        await tx.onCallLayer.update({ where: { id }, data: { precedence: -1 - [...keep].indexOf(id) } });
      }
      for (const [index, l] of layers.entries()) {
        const data = {
          name: l.name,
          precedence: layers.length - index,
          startsAtLocal: l.startsAtLocal,
          endsAtLocal: l.endsAtLocal ?? null,
          shiftKind: l.shift.kind,
          shiftHours: l.shift.kind === 'hours' ? l.shift.hours : null,
          handoffTime: l.handoffTime,
          memberUserIds: l.memberUserIds,
          restrictions: l.restrictions as never,
        };
        if (l.id) await tx.onCallLayer.update({ where: { id: l.id }, data });
        else await tx.onCallLayer.create({ data: { ...data, tenantId, scheduleId } });
      }
      await tx.onCallSchedule.update({ where: { id: scheduleId }, data: { updatedBy: actorId } });
    });
    await this.record(tenantId, actorId, 'oncall.layers.replaced', 'oncall_schedule', scheduleId, {
      layers: layers.length,
      members: [...new Set(layers.flatMap((l) => l.memberUserIds))].length,
    });
    return this.getSchedule(tenantId, scheduleId, actorId);
  }

  /** Merged shifts and gaps for [from, to), at most 90 days (FR-004). */
  async shifts(tenantId: string, scheduleId: string, fromIso?: string, toIso?: string, now = new Date()): Promise<ShiftsView> {
    const from = fromIso ? new Date(fromIso) : now;
    const to = toIso ? new Date(toIso) : new Date(from.getTime() + LIST_HORIZON_DAYS * DAY_MS);
    if (!(to.getTime() > from.getTime())) throw new BadRequestException('to must be after from');
    if (to.getTime() - from.getTime() > MAX_SHIFT_WINDOW_DAYS * DAY_MS) {
      throw new BadRequestException(`the window is longer than ${MAX_SHIFT_WINDOW_DAYS} days`);
    }
    const schedule = (await loadSchedules(this.prisma, tenantId, [scheduleId], from, to)).get(scheduleId);
    if (!schedule) throw new NotFoundException('schedule not found');
    const members = await activeMembers(this.prisma, tenantId);
    const segments = shiftsMerged(schedule.engine, from.toISOString(), to.toISOString(), { isActive: (u) => members.has(u) });
    return {
      timeZone: schedule.timeZone,
      segments: segments.map((s) => ({
        start: s.start,
        end: s.end,
        userId: s.userId,
        displayName: s.userId ? (members.get(s.userId)?.displayName ?? null) : null,
        source: s.source,
      })),
    };
  }

  /**
   * The schedule drawn as a calendar: the final answer, each layer's own
   * rotation and the overrides, for [from, to), at most 31 days. The default is
   * the current week (Monday start) in the schedule's zone. A layer row is the
   * engine run on that layer alone, without overrides, unmerged so each shift
   * boundary shows; its gaps are left out (the final row shows them).
   */
  async timeline(tenantId: string, scheduleId: string, fromIso?: string, toIso?: string, now = new Date()): Promise<TimelineView> {
    const explicit = fromIso ? new Date(fromIso) : undefined;
    const peek = explicit ?? now;
    // The zone is not known before the load, so the default window is computed
    // from a first read of the schedule over a one-instant window.
    let schedule = (await loadSchedules(this.prisma, tenantId, [scheduleId], peek, new Date(peek.getTime() + 1))).get(scheduleId);
    if (!schedule) throw new NotFoundException('schedule not found');
    const zone = schedule.timeZone;
    const weekStart = DateTime.fromJSDate(now, { zone }).startOf('week');
    const from = explicit ?? weekStart.toJSDate();
    const to = toIso ? new Date(toIso) : explicit ? new Date(from.getTime() + 7 * DAY_MS) : weekStart.plus({ weeks: 1 }).toJSDate();
    if (!(to.getTime() > from.getTime())) throw new BadRequestException('to must be after from');
    if (to.getTime() - from.getTime() > MAX_TIMELINE_DAYS * DAY_MS) {
      throw new BadRequestException(`the window is longer than ${MAX_TIMELINE_DAYS} days`);
    }
    schedule = (await loadSchedules(this.prisma, tenantId, [scheduleId], from, to)).get(scheduleId);
    if (!schedule) throw new NotFoundException('schedule not found');
    const members = await activeMembers(this.prisma, tenantId);
    const opts = { isActive: (u: string) => members.has(u) };
    const fromS = from.toISOString();
    const toS = to.toISOString();
    const extra = await namesOf(this.prisma, schedule.engine.overrides.map((o) => o.userId).filter((u) => !members.has(u)));
    const nameOf = (u: string | null): string | null => (u ? (members.get(u)?.displayName ?? extra.get(u) ?? null) : null);
    const seg = (s: Segment): TimelineSeg => ({ start: s.start, end: s.end, userId: s.userId, displayName: nameOf(s.userId), source: s.source });

    const final = shiftsMerged(schedule.engine, fromS, toS, opts).map(seg);
    const layers = [...schedule.engine.layers]
      .sort((a, b) => b.precedence - a.precedence)
      .map((layer) => ({
        id: layer.id,
        name: layer.name ?? 'Layer',
        segments: shiftsUnmerged({ timeZone: schedule!.engine.timeZone, layers: [layer], overrides: [] }, fromS, toS, opts)
          .filter((s) => s.source !== 'gap')
          .map(seg),
      }));
    const overrides = [...schedule.engine.overrides]
      .sort((a, b) => a.startsAt.localeCompare(b.startsAt))
      .map((o) => ({ start: o.startsAt, end: o.endsAt, userId: o.userId, displayName: nameOf(o.userId), source: 'override' as const }));
    return { timeZone: zone, from: fromS, to: toS, final, layers, overrides };
  }

  // ---- overrides ----

  /** A member may name only themselves; an admin may name any member (FR-005). */
  async createOverride(tenantId: string, scheduleId: string, actorId: string, body: NativeOverrideCreate): Promise<OverrideView> {
    await this.requireSchedule(tenantId, scheduleId);
    if (body.userId !== actorId && !(await isOrgAdmin(this.prisma, tenantId, actorId))) {
      throw new ForbiddenException('only an admin can add an override for someone else');
    }
    const members = await activeMembers(this.prisma, tenantId);
    const who = members.get(body.userId);
    if (!who) throw new BadRequestException('the override must name an active member of the organization');
    const row = await withTenant(this.prisma, tenantId, (tx) =>
      tx.onCallOverride.create({
        data: { tenantId, scheduleId, userId: body.userId, startsAt: new Date(body.startsAt), endsAt: new Date(body.endsAt), createdBy: actorId },
      }),
    );
    await this.record(tenantId, actorId, 'oncall.override.created', 'oncall_override', row.id, {
      scheduleId,
      userId: row.userId,
      startsAt: row.startsAt.toISOString(),
      endsAt: row.endsAt.toISOString(),
    });
    return this.overrideView(row, who, actorId);
  }

  /** Its creator or an admin may remove it. */
  async deleteOverride(tenantId: string, scheduleId: string, overrideId: string, actorId: string): Promise<void> {
    const row = await withTenant(this.prisma, tenantId, (tx) =>
      tx.onCallOverride.findFirst({ where: { tenantId, scheduleId, id: overrideId } }),
    );
    if (!row) throw new NotFoundException('override not found');
    if (row.createdBy !== actorId && !(await isOrgAdmin(this.prisma, tenantId, actorId))) {
      throw new ForbiddenException('only its creator or an admin can remove this override');
    }
    await withTenant(this.prisma, tenantId, (tx) => tx.onCallOverride.delete({ where: { id: overrideId } }));
    await this.record(tenantId, actorId, 'oncall.override.deleted', 'oncall_override', overrideId, { scheduleId, userId: row.userId });
  }

  // ---- policies ----

  async listPolicies(tenantId: string): Promise<{ items: PolicyView[] }> {
    const rows = await withTenant(this.prisma, tenantId, (tx) =>
      tx.onCallEscalationPolicy.findMany({ where: { tenantId, archivedAt: null }, orderBy: { name: 'asc' } }),
    );
    return { items: rows.map(policyView) };
  }

  async createPolicy(tenantId: string, actorId: string, body: NativePolicyCreate): Promise<PolicyView> {
    await this.assertTargets(tenantId, body.steps);
    const row = await withTenant(this.prisma, tenantId, (tx) =>
      tx.onCallEscalationPolicy.create({
        data: { tenantId, name: body.name, steps: body.steps as never, repeat: body.repeat, createdBy: actorId, updatedBy: actorId },
      }),
    );
    await this.record(tenantId, actorId, 'oncall.policy.created', 'oncall_policy', row.id, { name: row.name, steps: body.steps.length, repeat: row.repeat });
    return policyView(row);
  }

  async patchPolicy(tenantId: string, policyId: string, actorId: string, body: NativePolicyPatch): Promise<PolicyView> {
    await this.requirePolicy(tenantId, policyId);
    if (body.steps) await this.assertTargets(tenantId, body.steps);
    const row = await withTenant(this.prisma, tenantId, (tx) =>
      tx.onCallEscalationPolicy.update({
        where: { id: policyId },
        data: {
          ...(body.name !== undefined ? { name: body.name } : {}),
          ...(body.steps !== undefined ? { steps: body.steps as never } : {}),
          ...(body.repeat !== undefined ? { repeat: body.repeat } : {}),
          updatedBy: actorId,
        },
      }),
    );
    await this.record(tenantId, actorId, 'oncall.policy.updated', 'oncall_policy', policyId, {
      ...(body.name !== undefined ? { name: body.name } : {}),
      ...(body.steps !== undefined ? { steps: body.steps.length } : {}),
      ...(body.repeat !== undefined ? { repeat: body.repeat } : {}),
    });
    return policyView(row);
  }

  /** Refused while it is the organization's default. */
  async archivePolicy(tenantId: string, policyId: string, actorId: string): Promise<void> {
    const policy = await this.requirePolicy(tenantId, policyId);
    if (policy.archivedAt) return;
    const settings = await nativeOrgSettings(this.prisma, tenantId);
    if (settings.defaultPolicyId === policyId) throw new ConflictException({ reason: 'is-default' });
    await withTenant(this.prisma, tenantId, (tx) =>
      tx.onCallEscalationPolicy.update({ where: { id: policyId }, data: { archivedAt: new Date(), updatedBy: actorId } }),
    );
    await this.record(tenantId, actorId, 'oncall.policy.archived', 'oncall_policy', policyId, { name: policy.name });
  }

  // ---- source ----

  async getSource(slug: string, tenantId: string, viewerUserId: string): Promise<SourceView> {
    const settings = await nativeOrgSettings(this.prisma, tenantId);
    let complete = true;
    if (settings.source === 'landfall') {
      const policy = settings.defaultPolicyId ? await this.findPolicy(tenantId, settings.defaultPolicyId) : null;
      complete = Boolean(policy && !policy.archivedAt);
    }
    const derivedProvider = await this.integrations.derivedOnCallProviderId(slug).catch(() => null);
    return { source: settings.source, defaultPolicyId: settings.defaultPolicyId, complete, derivedProvider, viewerUserId };
  }

  /** Admin only, audited (FR-011). `defaultPolicyId` undefined keeps the
   * current one; null clears it. */
  async putSource(slug: string, tenantId: string, actorId: string, body: NativeOnCallSourcePut): Promise<SourceView> {
    const before = await nativeOrgSettings(this.prisma, tenantId);
    const defaultPolicyId = body.defaultPolicyId === undefined ? before.defaultPolicyId : body.defaultPolicyId;
    if (body.defaultPolicyId) {
      const policy = await this.findPolicy(tenantId, body.defaultPolicyId);
      if (!policy || policy.archivedAt) throw new BadRequestException('the default policy must be an existing, non-archived policy');
    }
    await withTenant(this.prisma, tenantId, (tx) =>
      tx.organization.update({ where: { id: tenantId }, data: { oncallSource: body.source, oncallDefaultPolicyId: defaultPolicyId } }),
    );
    await this.record(tenantId, actorId, 'oncall.source.changed', 'organization', tenantId, {
      from: before.source,
      to: body.source,
      defaultPolicyId,
    });
    return this.getSource(slug, tenantId, actorId);
  }

  // ---- helpers ----

  private async load(tenantId: string, ids: string[], now: Date): Promise<Map<string, LoadedSchedule>> {
    return loadSchedules(this.prisma, tenantId, ids, new Date(now.getTime() - 32 * DAY_MS), new Date(now.getTime() + (LIST_HORIZON_DAYS + 1) * DAY_MS));
  }

  private async scheduleSummary(tenantId: string, scheduleId: string, now = new Date()): Promise<ScheduleSummaryView> {
    const s = (await this.load(tenantId, [scheduleId], now)).get(scheduleId);
    if (!s) throw new NotFoundException('schedule not found');
    return this.summary(s, await activeMembers(this.prisma, tenantId), now);
  }

  /** Now and next as a person reads them: merged, so `until` is when this
   * person's run of shifts ends. */
  private summary(s: LoadedSchedule, members: Map<string, ActiveMember>, now: Date): ScheduleSummaryView {
    const isActive = (u: string) => members.has(u);
    const nowIso = now.toISOString();
    const segs = shiftsMerged(s.engine, nowIso, new Date(now.getTime() + LIST_HORIZON_DAYS * DAY_MS).toISOString(), { isActive });
    const person = (seg: Segment | undefined): OnCallPersonView | null =>
      seg?.userId ? { userId: seg.userId, displayName: members.get(seg.userId)?.displayName ?? 'a member', until: seg.end } : null;
    const current = whoIsOnCall(s.engine, nowIso, { isActive });
    const first = segs[0];
    const next = segs.slice(1).find((x) => x.userId);
    return {
      id: s.id,
      name: s.name,
      timeZone: s.timeZone,
      now: current.userId ? person(first) : null,
      next: person(next),
      gapNow: !current.userId,
    };
  }

  private overrideView(
    row: { id: string; userId: string; startsAt: Date; endsAt: Date; createdBy: string },
    who: ActiveMember,
    viewerUserId: string,
  ): OverrideView {
    return {
      id: row.id,
      userId: row.userId,
      displayName: who.displayName,
      startsAt: row.startsAt.toISOString(),
      endsAt: row.endsAt.toISOString(),
      mine: row.createdBy === viewerUserId,
    };
  }

  private async requireSchedule(tenantId: string, scheduleId: string) {
    const row = await withTenant(this.prisma, tenantId, (tx) => tx.onCallSchedule.findFirst({ where: { tenantId, id: scheduleId } }));
    if (!row) throw new NotFoundException('schedule not found');
    return row;
  }

  private findPolicy(tenantId: string, policyId: string) {
    return withTenant(this.prisma, tenantId, (tx) => tx.onCallEscalationPolicy.findFirst({ where: { tenantId, id: policyId } }));
  }

  private async requirePolicy(tenantId: string, policyId: string) {
    const row = await this.findPolicy(tenantId, policyId);
    if (!row) throw new NotFoundException('policy not found');
    return row;
  }

  private async assertScheduleNameFree(tenantId: string, name: string): Promise<void> {
    const clash = await withTenant(this.prisma, tenantId, (tx) =>
      tx.onCallSchedule.findFirst({ where: { tenantId, archivedAt: null, name: { equals: name, mode: 'insensitive' } }, select: { id: true } }),
    );
    if (clash) throw new ConflictException({ reason: 'name-taken', message: 'a schedule with this name already exists' });
  }

  /** Schedule targets must be this org's non-archived schedules; user targets
   * active members. */
  private async assertTargets(tenantId: string, steps: NativePolicyStep[]): Promise<void> {
    const scheduleIds = [...new Set(steps.flatMap((s) => s.targets.filter((t) => t.kind === 'schedule').map((t) => t.id)))];
    const userIds = [...new Set(steps.flatMap((s) => s.targets.filter((t) => t.kind === 'user').map((t) => t.id)))];
    const found = scheduleIds.length
      ? await withTenant(this.prisma, tenantId, (tx) =>
          tx.onCallSchedule.findMany({ where: { tenantId, id: { in: scheduleIds }, archivedAt: null }, select: { id: true } }),
        )
      : [];
    const missingSchedules = scheduleIds.filter((id) => !found.some((f) => f.id === id));
    const members = userIds.length ? await activeMembers(this.prisma, tenantId) : new Map();
    const missingUsers = userIds.filter((id) => !members.has(id));
    if (missingSchedules.length || missingUsers.length) {
      throw new BadRequestException({
        message: 'every target must be a schedule of this organization or one of its active members',
        scheduleIds: missingSchedules,
        userIds: missingUsers,
      });
    }
  }

  private async record(
    tenantId: string,
    actorId: string,
    action: string,
    targetType: string,
    targetId: string,
    metadata: Record<string, unknown>,
  ): Promise<void> {
    try {
      await this.audit.record({ tenantId, actorType: 'human', actorId, action, targetType, targetId, outcome: 'allowed', metadata: metadata as never });
    } catch (e) {
      this.log.warn(`${action} audit write failed: ${(e as Error)?.message ?? e}`);
    }
  }
}

function policyView(row: { id: string; name: string; steps: unknown; repeat: number; archivedAt: Date | null }): PolicyView {
  return { id: row.id, name: row.name, steps: policySteps(row.steps), repeat: row.repeat, archivedAt: row.archivedAt?.toISOString() ?? null };
}
