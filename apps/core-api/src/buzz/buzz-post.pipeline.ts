// buzz-post.pipeline.ts — ONE outbound Buzz post, end to end (feature
// 20260905-104436-buzz-acp-integration, research.md D10–D12).
//
// ⚠️ THERE IS NO SENDER HERE. The senior design review rejected a parallel
// relay client for Buzz; this pipeline walks the SAME comms gate every other
// outbound message walks — `CommsService.draft → approve → send` — under the
// org's STANDING APPROVAL (the human who approved the templates in Settings is
// the approver of record, exactly as `ChannelMirrorService.bridgeEntry` does),
// and `CommsService` dispatches to `BuzzCommsAdapter` or, with real egress off,
// to the dry-run `SimulationCommsAdapter`. Whatever happened is then written to
// the ledger row AND to the timeline as `buzz.post.recorded|failed` (Principle
// IV): the row is for the sweep to find retries; the events are the truth.
//
// Shared by the reactor (first attempt), the sweep (retries) and the canvas
// service, so the three can never disagree about what a post is.
import { ConflictException, Injectable, Logger } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { BUZZ_EVENT_TYPES, type BuzzDeliveryKind } from '@landfall/contracts';
import { encodeBuzzTarget, TEMPLATE_VERSION } from '@landfall/buzz-bridge';
import { IncidentsService } from '../incidents/incidents.service';
import { CommsService } from '../comms/comms.service';
import { BuzzConnectionService } from './buzz-connection.service';
import { BuzzDeliveryRepository, type BuzzDeliveryRow } from './buzz-delivery.repository';
import { BUZZ_ACTOR } from './buzz.audit';

export interface PostInput {
  slug: string;
  tenantId: string;
  incidentId: string;
  /** Timeline seq of the event that caused this post — the idempotency key with `kind`. */
  sourceSeq: number;
  kind: BuzzDeliveryKind;
  /** Rendered markdown body (a template output, never agent prose). */
  body: string;
  /** Thread root for every post after the first; the pipeline fills it from the ledger when absent. */
  root?: string | null;
  /** A specific message to reply to (a Buzz-triggered incident's originating message). */
  reply?: string | null;
  /** Whether that reply target's thread was resolved (FR-021 bookkeeping). */
  replyResolved?: boolean;
}

export type PostOutcome = 'sent' | 'simulated' | 'failed' | 'abandoned' | 'skipped' | 'unapproved';

export function payloadHashOf(body: string, target: string): string {
  return createHash('sha256').update(`${target}\n${body}`).digest('hex');
}

@Injectable()
export class BuzzPostPipeline {
  private readonly logger = new Logger(BuzzPostPipeline.name);

  constructor(
    private readonly incidents: IncidentsService,
    private readonly comms: CommsService,
    private readonly connections: BuzzConnectionService,
    private readonly deliveries: BuzzDeliveryRepository,
  ) {}

  /** First attempt for a new post. Idempotent on `(incident, sourceSeq, kind)`. */
  async post(input: PostInput): Promise<PostOutcome> {
    const channel = await this.connections.channelFor(input.tenantId);
    if (!channel) return 'skipped';
    const approval = await this.connections.approvalFor(input.tenantId);
    if (!approval.valid || !approval.approvedByUserId) {
      // No standing approval → nothing is drafted (research.md D10: posting is
      // PAUSED, and the Settings page says so). Not an error.
      this.logger.debug(`buzz post skipped for ${input.incidentId}: ${approval.reason}`);
      return 'unapproved';
    }
    const root = input.root ?? (input.kind === 'canvas' ? null : await this.deliveries.rootFor(input.tenantId, input.incidentId));
    const target =
      input.kind === 'canvas'
        ? encodeBuzzTarget({ channelId: channel.channelId, canvas: true })
        : encodeBuzzTarget({ channelId: channel.channelId, root: root ?? undefined, reply: input.reply && root ? input.reply : undefined });
    const row = await this.deliveries.upsertPending({
      tenantId: input.tenantId,
      incidentId: input.incidentId,
      sourceSeq: input.sourceSeq,
      kind: input.kind,
      payloadHash: payloadHashOf(input.body, target),
      rootEventId: root ?? null,
      replyToEventId: input.reply ?? null,
    });
    if (row.status !== 'pending') return 'skipped'; // a redelivery of an event already handled
    const claimed = await this.deliveries.claim(input.tenantId, row.id);
    if (!claimed) return 'skipped'; // another replica is on it
    return this.attempt(input.slug, claimed, { channel: target, body: input.body, approvedBy: approval.approvedByUserId, replyResolved: input.replyResolved });
  }

  /** A retry driven by the sweep: re-drafts the SAME content as a fresh comms message. */
  async retry(slug: string, row: BuzzDeliveryRow): Promise<PostOutcome> {
    const approval = await this.connections.approvalFor(row.tenantId);
    if (!approval.valid || !approval.approvedByUserId) return 'unapproved';
    const original = await this.originalMessage(slug, row);
    if (!original) {
      await this.deliveries.markAbandoned(row.tenantId, row.id, 'original comms draft not found', row.leaseToken);
      return 'abandoned';
    }
    return this.attempt(slug, row, { channel: original.channel, body: original.body, approvedBy: approval.approvedByUserId });
  }

  // ---- the gate walk ----

  private async attempt(
    slug: string,
    row: BuzzDeliveryRow,
    msg: { channel: string; body: string; approvedBy: string; replyResolved?: boolean },
  ): Promise<PostOutcome> {
    const { tenantId, incidentId } = row;
    let messageId: string | null = null;
    try {
      const draft = await this.comms.draft(
        slug,
        incidentId,
        BUZZ_ACTOR,
        { channel: msg.channel, body: msg.body, kind: `buzz-${row.kind}` },
        { buzzDeliveryId: row.id, sourceSeq: row.sourceSeq, templateVersion: TEMPLATE_VERSION },
      );
      messageId = draft.messageId;
      const approved = await this.comms.approve(slug, incidentId, msg.approvedBy, draft.messageId, draft.version);
      if (approved.status !== 'approved') throw new Error('standing approval could not be applied');
      const sent = await this.comms.send(slug, incidentId, msg.approvedBy, draft.messageId);
      if (sent.status === 'sent') {
        if (sent.simulated) {
          await this.deliveries.markSimulated(tenantId, row.id, draft.messageId, row.leaseToken);
          await this.appendRecorded(slug, row, { simulated: true, externalEventId: null, messageId: draft.messageId, replyResolved: msg.replyResolved });
          return 'simulated';
        }
        const externalEventId = typeof sent.output === 'string' && /^[0-9a-f]{64}$/.test(sent.output) ? sent.output : null;
        await this.deliveries.markSent(
          tenantId,
          row.id,
          {
            externalEventId,
            rootEventId: row.rootEventId ?? externalEventId,
            commsMessageId: draft.messageId,
          },
          row.leaseToken,
        );
        await this.appendRecorded(slug, row, { simulated: false, externalEventId, messageId: draft.messageId, replyResolved: msg.replyResolved });
        return 'sent';
      }
      const reason = 'reason' in sent && sent.reason ? String(sent.reason) : sent.status;
      return this.failed(slug, row, reason, messageId);
    } catch (e) {
      return this.failed(slug, row, (e as Error).message, messageId);
    }
  }

  private async failed(slug: string, row: BuzzDeliveryRow, error: string, messageId: string | null): Promise<PostOutcome> {
    const state = await this.deliveries.markFailed(row.tenantId, row.id, error, row.createdAt, messageId, row.leaseToken);
    const abandoned = state === 'abandoned';
    await this.appendSystem(slug, row.incidentId, BUZZ_EVENT_TYPES.postFailed, {
      deliveryId: row.id,
      kind: row.kind,
      attempt: row.attempts,
      ...(abandoned ? {} : { nextAttemptAt: row.nextAttemptAt.toISOString() }),
      abandoned,
      error: error.slice(0, 500),
    });
    this.logger.warn(`buzz post ${row.kind} for ${row.incidentId} failed (attempt ${row.attempts}${abandoned ? ', abandoned' : ''}): ${error}`);
    return abandoned ? 'abandoned' : 'failed';
  }

  private async appendRecorded(
    slug: string,
    row: BuzzDeliveryRow,
    r: { simulated: boolean; externalEventId: string | null; messageId: string; replyResolved?: boolean },
  ): Promise<void> {
    const channel = await this.connections.channelFor(row.tenantId);
    await this.appendSystem(slug, row.incidentId, BUZZ_EVENT_TYPES.postRecorded, {
      deliveryId: row.id,
      kind: row.kind,
      ...(r.externalEventId ? { externalEventId: r.externalEventId } : {}),
      ...(row.rootEventId ?? r.externalEventId ? { rootEventId: row.rootEventId ?? r.externalEventId } : {}),
      simulated: r.simulated,
      channelId: channel?.channelId ?? 'unknown',
      templateVersion: TEMPLATE_VERSION,
      commsMessageId: r.messageId,
      ...(r.replyResolved !== undefined ? { replyResolved: r.replyResolved } : {}),
    });
  }

  private async originalMessage(slug: string, row: BuzzDeliveryRow): Promise<{ channel: string; body: string } | null> {
    if (!row.commsMessageId) return null;
    const { items } = await this.comms.list(slug, row.incidentId);
    const m = items.find((x) => x.messageId === row.commsMessageId);
    return m ? { channel: m.channel, body: m.body } : null;
  }

  /** Optimistic-concurrency append, the `ChannelMirrorService.appendOcc` shape. */
  private async appendSystem(slug: string, incidentId: string, type: string, payload: Record<string, unknown>): Promise<void> {
    for (let attempt = 0; attempt < 6; attempt++) {
      const tl = await this.incidents.getTimeline(slug, incidentId);
      const expectedSeq = tl.length ? Math.max(...tl.map((e) => e.seq ?? 0)) + 1 : 0;
      try {
        await this.incidents.appendSystemEvent(slug, incidentId, { type, expectedSeq, payload }, BUZZ_ACTOR);
        return;
      } catch (e) {
        if (e instanceof ConflictException) continue;
        throw e;
      }
    }
    this.logger.warn(`could not append ${type} for ${incidentId} after retries`);
  }
}
