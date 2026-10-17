// member-contact.service.ts — how a member wants to be reached when on call
// (specs/20261017-oncall-contact-details, plan.md M1-M6, S7).
//
// One row per membership in `member_contact_details` (migration 0081, FORCE
// RLS). Every read goes through `withTenant` with an explicit tenant filter AND
// an active membership, so a row left behind by a membership that ended is
// never shown or used (M1).
//
// PRIVACY (FR-005/FR-006, S7): phone, time zone and contact order are returned
// only to the member themself and, audited, to an organization admin. Nothing
// here logs a value, writes one to the incident timeline, or puts one in audit
// metadata: audit rows name the fields that changed, never what they hold.
import { ForbiddenException, HttpException, Injectable, InternalServerErrorException, Logger, NotFoundException } from '@nestjs/common';
import { AuditService } from '@landfall/observability';
import { Prisma, PrismaService, withTenant } from '@landfall/persistence';
import {
  CONTACT_METHODS,
  type ContactMethod,
  type MemberContactPut,
  type MemberContactStatusResponse,
  type MemberContactView,
} from '@landfall/contracts';
import type { PagingContact } from '@landfall/oncall';
import { isUuid } from '../common/is-uuid';

type ContactRow = {
  phoneE164: string | null;
  timeZone: string | null;
  contactOrder: string[];
  secondEmail: string | null;
  configuredAt: Date | null;
  skippedAt: Date | null;
  updatedAt: Date;
};

const ROW_SELECT = {
  phoneE164: true,
  timeZone: true,
  contactOrder: true,
  secondEmail: true,
  configuredAt: true,
  skippedAt: true,
  updatedAt: true,
} as const;

const EMPTY_VIEW: MemberContactView = {
  configured: false,
  skipped: false,
  phone: null,
  timeZone: null,
  order: [],
  secondEmail: null,
  updatedAt: null,
};

/** The saved order, keeping only known methods (a defensive read of a TEXT[]). */
function orderOf(raw: string[]): ContactMethod[] {
  return raw.filter((m): m is ContactMethod => (CONTACT_METHODS as readonly string[]).includes(m));
}

function viewOf(row: ContactRow | null): MemberContactView {
  if (!row) return { ...EMPTY_VIEW };
  const configured = row.configuredAt != null;
  return {
    configured,
    skipped: !configured && row.skippedAt != null,
    phone: row.phoneE164,
    timeZone: row.timeZone,
    order: orderOf(row.contactOrder),
    secondEmail: row.secondEmail,
    updatedAt: configured ? row.updatedAt.toISOString() : null,
  };
}

@Injectable()
export class MemberContactService {
  private readonly log = new Logger(MemberContactService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  /** The caller's ACTIVE membership in this tenant, or null. */
  private async activeMembershipId(tx: Prisma.TransactionClient, tenantId: string, userId: string): Promise<string | null> {
    if (!isUuid(userId)) return null;
    const m = await tx.membership.findFirst({ where: { tenantId, userId, status: 'active' }, select: { id: true } });
    return m?.id ?? null;
  }

  // ---- self ----

  /** The member's own details. A caller without an active membership here is
   * refused (the route guard normally stops them first). */
  async getSelf(tenantId: string, userId: string): Promise<MemberContactView> {
    return withTenant(this.prisma, tenantId, async (tx) => {
      const membershipId = await this.activeMembershipId(tx, tenantId, userId);
      if (!membershipId) throw new ForbiddenException('not a member of this organization');
      const row = await tx.memberContactDetails.findFirst({ where: { tenantId, membershipId }, select: ROW_SELECT });
      return viewOf(row);
    });
  }

  /** Save the member's own details. Prompting ends here (FR-002). Audited as
   * `member.contact.updated` with the names of the fields that changed. */
  async putSelf(tenantId: string, userId: string, body: MemberContactPut): Promise<MemberContactView> {
    const next = {
      phoneE164: body.phone ?? null,
      timeZone: body.timeZone,
      contactOrder: [...body.order],
      secondEmail: body.secondEmail ?? null,
    };
    const { view, changed } = await this.withoutValuesInErrors(() => withTenant(this.prisma, tenantId, async (tx) => {
      const membershipId = await this.activeMembershipId(tx, tenantId, userId);
      if (!membershipId) throw new ForbiddenException('not a member of this organization');
      const prev = await tx.memberContactDetails.findFirst({ where: { tenantId, membershipId }, select: ROW_SELECT });
      const changed: string[] = [];
      if ((prev?.phoneE164 ?? null) !== next.phoneE164) changed.push('phone');
      if ((prev?.timeZone ?? null) !== next.timeZone) changed.push('timeZone');
      if ((prev?.contactOrder ?? []).join(',') !== next.contactOrder.join(',')) changed.push('order');
      if ((prev?.secondEmail ?? null) !== next.secondEmail) changed.push('secondEmail');
      const now = new Date();
      const row = await tx.memberContactDetails.upsert({
        where: { membershipId },
        create: { tenantId, membershipId, userId, ...next, configuredAt: now, skippedAt: null },
        update: { ...next, configuredAt: prev?.configuredAt ?? now, skippedAt: null },
        select: ROW_SELECT,
      });
      return { view: viewOf(row), changed };
    }));
    await this.recordAudit(tenantId, userId, 'member.contact.updated', userId, { changed });
    return view;
  }

  /** "Not now": remember the skip so the reminder stays a banner, never a step
   * again. A member who already saved details is left as they are. */
  async skipSelf(tenantId: string, userId: string): Promise<MemberContactView> {
    return withTenant(this.prisma, tenantId, async (tx) => {
      const membershipId = await this.activeMembershipId(tx, tenantId, userId);
      if (!membershipId) throw new ForbiddenException('not a member of this organization');
      const prev = await tx.memberContactDetails.findFirst({ where: { tenantId, membershipId }, select: ROW_SELECT });
      if (prev?.configuredAt) return viewOf(prev);
      const row = await tx.memberContactDetails.upsert({
        where: { membershipId },
        create: { tenantId, membershipId, userId, skippedAt: new Date() },
        update: { skippedAt: new Date() },
        select: ROW_SELECT,
      });
      return viewOf(row);
    });
  }

  // ---- admin ----

  /** Every active member's state, for the on-call editors' warnings (M5).
   * States and one flag only, never a value (FR-008). */
  async contactStatus(tenantId: string): Promise<MemberContactStatusResponse> {
    const { members, rows } = await withTenant(this.prisma, tenantId, async (tx) => {
      const members = await tx.membership.findMany({ where: { tenantId, status: 'active' }, select: { id: true, userId: true } });
      const rows = await tx.memberContactDetails.findMany({
        where: { tenantId, membershipId: { in: members.map((m) => m.id) } },
        select: { membershipId: true, phoneE164: true, contactOrder: true, configuredAt: true, skippedAt: true },
      });
      return { members, rows };
    });
    const byMembership = new Map(rows.map((r) => [r.membershipId, r]));
    const items = members
      .map((m) => {
        const r = byMembership.get(m.id);
        const state = r?.configuredAt ? 'configured' : r?.skippedAt ? 'skipped' : 'none';
        const phoneFirstNoPhone = state === 'configured' && orderOf(r!.contactOrder)[0] === 'phone' && !r!.phoneE164;
        return { userId: m.userId, state, phoneFirstNoPhone } as const;
      })
      .sort((a, b) => a.userId.localeCompare(b.userId));
    return { items };
  }

  /** One member's details for an admin who needs to reach them (S5). Every
   * read is audited as `member.contact.viewed`; if that audit cannot be
   * written the details are not returned (FR-005). Not an active member of
   * this organization: 404. */
  async getForAdmin(tenantId: string, actorUserId: string, targetUserId: string): Promise<MemberContactView> {
    const view = await withTenant(this.prisma, tenantId, async (tx) => {
      const membershipId = await this.activeMembershipId(tx, tenantId, targetUserId);
      if (!membershipId) return null;
      const row = await tx.memberContactDetails.findFirst({ where: { tenantId, membershipId }, select: ROW_SELECT });
      return viewOf(row);
    });
    if (!view) throw new NotFoundException('Member not found');
    await this.audit.record({
      tenantId,
      actorType: 'human',
      actorId: actorUserId,
      action: 'member.contact.viewed',
      targetType: 'user',
      targetId: targetUserId,
      outcome: 'allowed',
    });
    return view;
  }

  // ---- lifecycle ----

  /**
   * Erase a member's details for this organization (FR-007, plan.md M1/R6).
   * Called INSIDE the transaction that ends the membership (today: SCIM
   * deprovision), so the details and the membership end together. Any future
   * removal path must call this too. Deleting the row is the erasure.
   */
  async eraseForMembership(tx: Prisma.TransactionClient, tenantId: string, userId: string): Promise<number> {
    const res = await tx.memberContactDetails.deleteMany({ where: { tenantId, userId } });
    return res.count;
  }

  // ---- paging ----

  /**
   * The paging-relevant part of a responder's saved details (plan.md M3), or
   * `undefined` so paging keeps today's order. Only an ACTIVE member of this
   * tenant, matched by user id (a native or schedule-resolved responder),
   * ever has one: a responder id that is not a user id here (a PagerDuty
   * user, a typed fallback) gets `undefined`, and nothing is ever matched by
   * email. A read failure also gets `undefined`: a page must still go out.
   */
  async resolveContactForResponder(tenantId: string, responder: { responderId: string }): Promise<PagingContact | undefined> {
    const userId = responder.responderId;
    if (!isUuid(userId)) return undefined;
    try {
      return await withTenant(this.prisma, tenantId, async (tx) => {
        const membershipId = await this.activeMembershipId(tx, tenantId, userId);
        if (!membershipId) return undefined;
        const row = await tx.memberContactDetails.findFirst({
          where: { tenantId, membershipId },
          select: { phoneE164: true, contactOrder: true, secondEmail: true, configuredAt: true },
        });
        if (!row?.configuredAt) return undefined;
        const order = orderOf(row.contactOrder);
        if (order.length === 0) return undefined;
        return { order, hasPhone: row.phoneE164 != null, ...(row.secondEmail ? { secondEmail: row.secondEmail } : {}) };
      });
    } catch (e) {
      // The message is Prisma's or Postgres's, never a contact value.
      this.log.warn(`contact lookup failed, paging in the default order: ${(e as Error)?.message ?? e}`);
      return undefined;
    }
  }

  /**
   * A Prisma error can quote the arguments of the call that failed, and an
   * unhandled error is logged by Nest. A write that carries contact values
   * therefore fails with a fixed message (FR-006: never in logs).
   */
  private async withoutValuesInErrors<T>(fn: () => Promise<T>): Promise<T> {
    try {
      return await fn();
    } catch (e) {
      if (e instanceof HttpException) throw e;
      this.log.warn(`contact write failed (${(e as { code?: string })?.code ?? 'unknown'})`);
      throw new InternalServerErrorException('Could not save contact details');
    }
  }

  private async recordAudit(tenantId: string, actorId: string, action: string, targetId: string, metadata: { changed: string[] }): Promise<void> {
    try {
      await this.audit.record({ tenantId, actorType: 'human', actorId, action, targetType: 'user', targetId, outcome: 'allowed', metadata });
    } catch (e) {
      this.log.warn(`${action} audit write failed: ${(e as Error)?.message ?? e}`);
    }
  }
}
