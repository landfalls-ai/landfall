// chat-bridge-binding.service.ts — the chat-channel → incident index behind the
// bridge, and the standing approval that authorizes it (Landfall Edge US8,
// T196/T200; `research.md` R10, `data-model.md`).
//
// ⚠️ SHAPED ON `opsgenie-link.service.ts`, DELIBERATELY AND ALMOST LINE FOR
// LINE, because that file's failure modes were already reasoned through once
// and this is the same class of index:
//
//   • `@@unique([tenantId, externalId])` so an unknown ref and ANOTHER
//     TENANT'S ref are the same miss — the tenant predicate is part of the
//     lookup rather than a filter over a wider result.
//   • compare-and-swap re-pointing with a NAMED conflict error, never a plain
//     `update`: two overlapping re-binds under READ COMMITTED both read the old
//     row, both write unconditionally, and the second silently overwrites the
//     first with no error at all.
//   • `withTenant` scoping WITH an explicit `tenant_id` predicate on top of
//     RLS, for the reason `OpsgenieLinkService`'s header spells out.
//
// ⚠️ AND IT IS A DERIVED INDEX, NOT A SOURCE OF TRUTH. `oncall.channel.bound`
// on the incident's own timeline remains the binding of record (Principle IV);
// this table is droppable and rebuildable from it. What it buys is the
// direction the event cannot serve: an inbound interactivity payload carries a
// channel id and nothing else, and answering "which incident is this channel
// bridged to?" from events alone would mean scanning every open incident's
// timeline per delivery, on a public route.
//
// ── THE STANDING APPROVAL LIVES ON THE ROW, AND THAT IS PRINCIPLE V ────────
//
// With real egress ON, `ChannelMirrorService` DRAFTS through the feature-009
// approval gate. US8 scenario 1's "entries appear" implies auto-posting, which
// as currently structured would be the ONLY path in this codebase that writes
// to a customer workspace with no human decision behind it. The sanctioned way
// through is feature 056's standing approval, and the load-bearing half of it
// is the CONTENT HASH: `chatBridgeVersionOf` binds the grant to the exact
// configuration it approved, so any edit to that configuration invalidates it
// structurally, with no counter for a write path to forget to bump.
//
// See `chatBridgeVersionOf`'s own header for why the bridge hashes ITS OWN
// config rather than literally reusing `escalationPolicyVersionOf`'s.

import { Injectable } from '@nestjs/common';
import { Prisma, PrismaService, withTenant } from '@landfall/persistence';
import { chatBridgeVersionOf, type ChatBridgeConfig } from '@landfall/oncall';

/**
 * A re-bind lost its race (or addressed no row of this tenant's).
 *
 * A named class rather than a bare `Error` so a caller cannot mistake it for a
 * generic failure, and so the refusal is traceable to a cause in the log.
 */
export class ChatBridgeBindingConflictError extends Error {
  constructor(externalId: string) {
    super(
      `chat bridge binding ${externalId} was re-pointed concurrently; ` +
        'this write must be retried rather than silently overwrite the winner.',
    );
    this.name = 'ChatBridgeBindingConflictError';
  }
}

/** The row shape callers need; a subset of the Prisma model, by design. */
export interface ChatBridgeBinding {
  id: string;
  tenantId: string;
  externalId: string;
  incidentId: string;
  channelRef: string;
  inboundVotesEnabled: boolean;
  approvedVersion?: string;
  approvedByUserId?: string;
  approvedByName?: string;
  approvedAt?: string;
}

/** Why a standing approval is not usable right now. Mirrors
 * `StandingApprovalStatus`'s vocabulary (feature 056) rather than inventing a
 * second one, so an operator reads one set of reasons across both features. */
export type BridgeApprovalStatus =
  | { valid: true; version: string; approvedByUserId: string; approvedByName: string; approvedAt: string }
  | { valid: false; reason: 'no-approval' | 'approval-version-mismatch' };

type Tx = Prisma.TransactionClient;

/**
 * `<provider>:<workspaceRef>:<channelRef>`.
 *
 * ⚠️ THE WORKSPACE IS IN THE KEY ON PURPOSE. Slack channel ids are issued per
 * workspace, so two customers can legitimately hold the same one; keying on the
 * bare channel id would let whichever tenant bound it first shadow the other.
 * The tenant is ALSO in the unique constraint — belt and braces, because this
 * key is built from values that ultimately arrive in an untrusted payload.
 */
export function chatBridgeExternalId(
  provider: string,
  workspaceRef: string | undefined,
  channelRef: string,
): string {
  return `${provider}:${workspaceRef ?? 'unknown'}:${channelRef}`;
}

@Injectable()
export class ChatBridgeBindingService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * The binding this external id resolves to within this tenant, or `null`.
   *
   * An unknown channel and another tenant's channel are the SAME miss — see the
   * unique key's own comment. Callers turn a miss into "this delivery addresses
   * nothing here", never into an error that would tell the caller which of the
   * two it was.
   */
  async findByExternalId(tenantId: string, externalId: string, tx?: Tx): Promise<ChatBridgeBinding | null> {
    return this.run(tenantId, tx, async (db) => {
      const row = await db.chatBridgeBinding.findUnique({
        where: { tenantId_externalId: { tenantId, externalId } },
      });
      return row ? toBinding(row) : null;
    });
  }

  /** The binding for one incident, or `null` when nothing is bridged to it. */
  async findForIncident(tenantId: string, incidentId: string, tx?: Tx): Promise<ChatBridgeBinding | null> {
    return this.run(tenantId, tx, async (db) => {
      const row = await db.chatBridgeBinding.findFirst({
        where: { tenantId, incidentId },
        orderBy: { createdAt: 'desc' },
      });
      return row ? toBinding(row) : null;
    });
  }

  /**
   * Create or re-point the binding for this channel.
   *
   * ⚠️ ANY CHANGE TO THE CONFIGURATION CLEARS THE STANDING APPROVAL, and it is
   * cleared HERE rather than left to a caller to remember. `approvedVersion` is
   * a content hash of exactly the fields this method writes, so a re-pointed
   * channel or a flipped `inboundVotesEnabled` produces a version that no longer
   * matches the grant — and {@link approvalStatus} then reports
   * `approval-version-mismatch`, which the outbound path treats as "draft, do
   * not auto-send". A binding that kept its approval across a re-point would be
   * an approval for a channel nobody approved.
   *
   * @param expectedIncidentId when the caller has already read a row and is
   *   re-pointing it, the incident it pointed at THEN. The swap applies only
   *   while that is still true; a loser throws
   *   {@link ChatBridgeBindingConflictError} rather than overwriting.
   */
  async bind(
    tenantId: string,
    incidentId: string,
    config: ChatBridgeConfig & { provider?: string },
    options: { expectedIncidentId?: string } = {},
    tx?: Tx,
  ): Promise<ChatBridgeBinding> {
    const externalId = chatBridgeExternalId(
      config.provider ?? 'slack',
      config.workspaceRef,
      config.channelRef,
    );
    return this.run(tenantId, tx, async (db) => {
      const existing = await db.chatBridgeBinding.findUnique({
        where: { tenantId_externalId: { tenantId, externalId } },
      });
      if (!existing) {
        const row = await db.chatBridgeBinding.create({
          data: {
            tenantId,
            externalId,
            incidentId,
            channelRef: config.channelRef,
            inboundVotesEnabled: config.inboundVotesEnabled,
          },
        });
        return toBinding(row);
      }
      // Compare-and-swap. `updateMany` rather than `update` because only
      // `updateMany` accepts a predicate beyond the unique key — and the unique
      // constraint still bounds it to at most one row, so "many" is a Prisma
      // spelling and not a wider blast radius.
      const { count } = await db.chatBridgeBinding.updateMany({
        where: {
          tenantId,
          externalId,
          ...(options.expectedIncidentId ? { incidentId: options.expectedIncidentId } : { incidentId: existing.incidentId }),
        },
        data: {
          incidentId,
          channelRef: config.channelRef,
          inboundVotesEnabled: config.inboundVotesEnabled,
          // The configuration moved, so whatever was approved no longer
          // describes it. Cleared unconditionally rather than re-hashed: an
          // approval is a human's act, and re-deriving one for a configuration
          // they never saw is the failure the content hash exists to prevent.
          approvedVersion: null,
          approvedByUserId: null,
          approvedByName: null,
          approvedAt: null,
        },
      });
      if (count === 0) throw new ChatBridgeBindingConflictError(externalId);
      const row = await db.chatBridgeBinding.findUnique({
        where: { tenantId_externalId: { tenantId, externalId } },
      });
      // Unreachable in practice (the swap above just matched a row); narrowed
      // rather than asserted so a concurrent delete surfaces as the same named
      // conflict the swap does, not as a null dereference.
      if (!row) throw new ChatBridgeBindingConflictError(externalId);
      return toBinding(row);
    });
  }

  /**
   * Grant the standing approval for a binding AS IT IS RIGHT NOW.
   *
   * The version is computed SERVER-SIDE from the stored row at request time,
   * never taken from the caller — the same stale-body TOCTOU
   * `EscalationApprovalService.grant` refuses, for the same reason: a client
   * that supplied the version could approve a configuration that is no longer
   * the one on disk.
   */
  async grantApproval(
    tenantId: string,
    externalId: string,
    approver: { userId: string; displayName: string },
    tx?: Tx,
  ): Promise<ChatBridgeBinding> {
    return this.run(tenantId, tx, async (db) => {
      const row = await db.chatBridgeBinding.findUnique({
        where: { tenantId_externalId: { tenantId, externalId } },
      });
      if (!row) throw new ChatBridgeBindingConflictError(externalId);
      const version = chatBridgeVersionOf(configOf(row));
      const updated = await db.chatBridgeBinding.update({
        where: { tenantId_externalId: { tenantId, externalId } },
        data: {
          approvedVersion: version,
          approvedByUserId: approver.userId,
          approvedByName: approver.displayName,
          approvedAt: new Date(),
        },
      });
      return toBinding(updated);
    });
  }

  /**
   * Revoke the standing approval, leaving the binding itself in place.
   *
   * Idempotent — revoking twice is a no-op rather than an error, matching
   * `EscalationApprovalService.revoke`'s posture. The binding SURVIVES: an
   * organization that wants entries to stop appearing at all removes the
   * binding; one that wants a human back in the loop revokes the approval, and
   * entries go back to being drafted.
   */
  async revokeApproval(tenantId: string, externalId: string, tx?: Tx): Promise<ChatBridgeBinding | null> {
    return this.run(tenantId, tx, async (db) => {
      const { count } = await db.chatBridgeBinding.updateMany({
        where: { tenantId, externalId },
        data: { approvedVersion: null, approvedByUserId: null, approvedByName: null, approvedAt: null },
      });
      if (count === 0) return null;
      const row = await db.chatBridgeBinding.findUnique({
        where: { tenantId_externalId: { tenantId, externalId } },
      });
      return row ? toBinding(row) : null;
    });
  }

  /**
   * The pure validity fold, over a row the caller already read.
   *
   * Pure and synchronous on purpose: the outbound path calls it per bridged
   * entry, and a rule that needed a database read per entry would be a rule
   * somebody eventually caches wrongly.
   */
  approvalStatus(binding: ChatBridgeBinding): BridgeApprovalStatus {
    if (!binding.approvedVersion) return { valid: false, reason: 'no-approval' };
    if (binding.approvedVersion !== chatBridgeVersionOf(configOf(binding))) {
      return { valid: false, reason: 'approval-version-mismatch' };
    }
    return {
      valid: true,
      version: binding.approvedVersion,
      approvedByUserId: binding.approvedByUserId ?? '',
      approvedByName: binding.approvedByName ?? '',
      approvedAt: binding.approvedAt ?? '',
    };
  }

  /** Runs `fn` against the caller's transaction when there is one, and against
   * a `withTenant` transaction of its own when there is not. There is no path
   * through this service that touches the database outside a tenant-set one. */
  private run<T>(tenantId: string, tx: Tx | undefined, fn: (db: Tx) => Promise<T>): Promise<T> {
    return tx ? fn(tx) : withTenant(this.prisma, tenantId, fn);
  }
}

/** The hashed configuration — the ONLY fields the standing approval covers. */
function configOf(row: { channelRef: string; externalId: string; inboundVotesEnabled: boolean }): ChatBridgeConfig {
  return {
    channelRef: row.channelRef,
    workspaceRef: row.externalId.split(':')[1],
    inboundVotesEnabled: row.inboundVotesEnabled,
  };
}

/** Narrows a Prisma row to the shape this service publishes. */
function toBinding(row: {
  id: string;
  tenantId: string;
  externalId: string;
  incidentId: string;
  channelRef: string;
  inboundVotesEnabled: boolean;
  approvedVersion: string | null;
  approvedByUserId: string | null;
  approvedByName: string | null;
  approvedAt: Date | null;
}): ChatBridgeBinding {
  return {
    id: row.id,
    tenantId: row.tenantId,
    externalId: row.externalId,
    incidentId: row.incidentId,
    channelRef: row.channelRef,
    inboundVotesEnabled: row.inboundVotesEnabled,
    ...(row.approvedVersion ? { approvedVersion: row.approvedVersion } : {}),
    ...(row.approvedByUserId ? { approvedByUserId: row.approvedByUserId } : {}),
    ...(row.approvedByName ? { approvedByName: row.approvedByName } : {}),
    ...(row.approvedAt ? { approvedAt: row.approvedAt.toISOString() } : {}),
  };
}
