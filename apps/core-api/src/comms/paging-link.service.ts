// paging-link.service.ts — reverse room↔PD-incident / room↔OG-alert lookups and
// the room-link-note at-most-once check (195-paging-sync, FR-006/S5).
//
// Read-only reuse of the existing linkage (data-model.md §5): this feature does
// not change how a room gets linked to a PD incident or OG alert. It adds the
// REVERSE direction (incident id → external id, needed so the room UI/draft
// path knows what to address a write at) alongside the existing forward one.
//
// THE ROOM-LINK-NOTE AT-MOST-ONCE CHECK (S5, data-model.md §6). An earlier draft
// of this feature checked `payload.roomLinkNote === true` on a `comms.message.
// sent` event — but `sentEvent()`'s payload shape never carries a drafted
// event's extra marker fields forward, so that check could never fire. The fix:
// read the RAW timeline (not through `reduceMessage`/`reduceAll`, which also
// does not thread `extra` fields onto its reduced shape) and join a `drafted`
// event carrying the marker to a `sent` event by `messageId`.
import { Injectable } from '@nestjs/common';
import { PrismaService, withTenant } from '@landfall/persistence';
import { COMMS_EVENT_TYPES } from '@landfall/comms';
import { IncidentsService } from '../incidents/incidents.service';
import { CommsService } from './comms.service';
import type { PagingProviderId } from '../integrations/integrations.service';

@Injectable()
export class PagingLinkService {
  constructor(
    private readonly incidents: IncidentsService,
    private readonly prisma: PrismaService,
    private readonly comms: CommsService,
  ) {}

  /**
   * The PagerDuty incident id this room is linked to, or `null`. Reads the same
   * `incident.triggered` `externalRef` payload `PagerDutyWebhookService.decide()`
   * already writes, in reverse (incident id known, external id wanted).
   */
  async resolvePagerDutyIncidentId(slug: string, incidentId: string): Promise<string | null> {
    const tl = await this.incidents.getTimeline(slug, incidentId);
    for (const e of tl) {
      if (e.type !== 'incident.triggered') continue;
      const ref = (e.payload as Record<string, unknown> | undefined)?.externalRef as Record<string, unknown> | undefined;
      if (ref?.system === 'pagerduty' && typeof ref.id === 'string' && ref.id) return ref.id;
    }
    return null;
  }

  /** The Opsgenie alert id this room is linked to, or `null` — a direct,
   * tenant-scoped read of `OpsgenieAlertLink` (no dependency on
   * `OpsgenieLinkService`/`TriggersModule`, which this module does not import). */
  async resolveOpsgenieAlertId(tenantId: string, incidentId: string): Promise<string | null> {
    const row = await withTenant(this.prisma, tenantId, (tx) =>
      tx.opsgenieAlertLink.findFirst({ where: { tenantId, incidentId }, select: { opsgenieAlertId: true } }),
    );
    return row?.opsgenieAlertId ?? null;
  }

  /** Has a room-link note already been sent for this provider's link on this
   * incident? (FR-006/S5 — the raw-event join, not a `reduceMessage` change.) */
  async roomLinkNoteAlreadySent(slug: string, incidentId: string, provider: PagingProviderId): Promise<boolean> {
    const tl = await this.incidents.getTimeline(slug, incidentId);
    const kind = provider === 'pagerduty' ? 'pd-action' : 'og-action';
    const prefix = `${provider}:note:`;
    const draftedIds = new Set<string>();
    for (const e of tl) {
      if (e.type !== COMMS_EVENT_TYPES.drafted) continue;
      const p = (e.payload ?? {}) as Record<string, unknown>;
      if (p.kind !== kind || p.roomLinkNote !== true) continue;
      if (typeof p.channel !== 'string' || !p.channel.startsWith(prefix)) continue;
      if (typeof p.messageId === 'string') draftedIds.add(p.messageId);
    }
    if (draftedIds.size === 0) return false;
    return tl.some((e) => e.type === COMMS_EVENT_TYPES.sent && draftedIds.has(String((e.payload as Record<string, unknown> | undefined)?.messageId ?? '')));
  }

  /**
   * Draft (never auto-approve — a human still approves via the normal comms
   * route; the `viaStandingApproval` guard in `CommsService.approve()` makes an
   * auto-approve attempt here impossible even if one were tried) a room-link
   * note, unless one has already been sent for this link (at-most-once, S5) or
   * writes are not enabled for this provider.
   */
  async draftRoomLinkNoteIfEligible(
    slug: string,
    incidentId: string,
    provider: PagingProviderId,
    externalId: string,
    roomUrl: string,
    writeEnabled: boolean,
  ): Promise<{ drafted: boolean; reason?: string }> {
    if (!writeEnabled) return { drafted: false, reason: 'writes-disabled' };
    if (await this.roomLinkNoteAlreadySent(slug, incidentId, provider)) {
      return { drafted: false, reason: 'already-sent' };
    }
    const channel = `${provider}:note:${externalId}`;
    const kind = provider === 'pagerduty' ? 'pd-action' : 'og-action';
    await this.comms.draft(slug, incidentId, `${provider}-link`, { channel, body: `Being worked in Landfall: ${roomUrl}`, kind }, { roomLinkNote: true });
    return { drafted: true };
  }
}
