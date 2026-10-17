// catch-up.service.ts: the handoff brief (specs/20261017-103618-handoff-brief).
// One bounded "known / tried / pending" projection of the room, read three ways:
//   - the late-join card (`readCatchUp`, room audience, unacknowledged pages);
//   - the shift-handoff brief to the incoming responder (`deliverPendingHandoffBriefs`,
//     driven by the handoff sweep, research R4);
//   - the resolve summary (`postResolveSummary`, driven by CatchUpResolveListener, R5).
//
// Every outcome is a server-only `catchup.sent` timeline event written by
// `oncall-service`, at most one per (triggerKey, destination.kind).
//
// AT-MOST-ONCE, for a send: the FIRST write is the `comms.message.drafted`
// keyed `<triggerKey>:<destination.kind>`, appended in the same re-read /
// re-check / `expectedSeq` loop `OnCallService.sendEscalationPage` uses. A
// writer that finds that draft already on the timeline never sends: it
// reconciles the outcome from the message's comms state instead. Each message
// gets exactly one send attempt, because a failed message is terminal in
// `reduceMessage` and can never be sent again.
//
// SAFETY: the external copy is the `external` audience, which carries no working
// theory, and it links the plain room URL (no share ticket is minted). The send
// is authorized by an honest SYSTEM approval under one named rule
// (`CommsService.approveByRule`, research R3), never a human approval stamped by
// a service, and it goes through the same `CommsService.send` gate, so a demo
// room and an organization without real egress stay simulated.
import { ConflictException, Injectable, Logger } from '@nestjs/common';
import { AppConfigService } from '@landfall/config';
import { buildCatchUp, type CatchUpView } from '@landfall/context-frame';
import { CATCH_UP_BRIEF_RULE, COMMS_EVENT_TYPES, reduceMessage, type CommsEvent } from '@landfall/comms';
import {
  ONCALL_EVENT_TYPES,
  projectChannelMirror,
  projectHandoffRecords,
  projectScheduleResolution,
  renderCatchUpText,
  responderChannel,
  type HandoffRecord,
  type OnCallEvent,
  type OnCallResponder,
} from '@landfall/oncall';
import { DEFAULT_RESOLVED_STATUSES } from '@landfall/org-metrics';
import type { TimelineEvent } from '@landfall/contracts';
import { IncidentsService } from '../incidents/incidents.service';
import { isSyntheticTimeline } from '../incidents/incident-events';
import { CommsService } from '../comms/comms.service';
import { draftMessageOnce, IN_FLIGHT_GRACE_MS } from '../comms/draft-once';
import { EdgeService } from '../edge/edge.service';
import { OnCallService } from './oncall.service';

export const CATCHUP_SENT = 'catchup.sent';

const ONCALL_ACTOR = 'oncall-service';

/** Handoffs older than this are not briefed: a brief a day late is noise. */
export const HANDOFF_BACKLOG_WINDOW_MS = 24 * 60 * 60 * 1000;

/** A draft younger than this with no send or failure on it is taken to be in
 * flight on another writer (a second reactor replica received the same
 * resolve), so nothing is recorded yet. Older, it was interrupted. Defined
 * beside the extracted draft loop since the follow-ups push uses it too. */
export { IN_FLIGHT_GRACE_MS };

const RESOLVED = new Set(DEFAULT_RESOLVED_STATUSES);

export type CatchUpDestination =
  | { kind: 'responder'; displayName: string; responderRef: string }
  | { kind: 'room' }
  | { kind: 'channel'; channelLabel: string };

export type CatchUpOutcome = 'delivered' | 'simulated' | 'unreachable' | 'skipped' | 'skipped-synthetic' | 'failed';

/** The `catchup.sent` payload (data-model.md). `channel` is absent on a record
 * written before a channel was chosen (a skip). */
export interface CatchUpSentPayload {
  moment: 'handoff' | 'resolve';
  triggerKey: string;
  destination: CatchUpDestination;
  channel?: 'slack' | 'email' | 'room' | 'channel-mirror';
  outcome?: CatchUpOutcome;
  messageId?: string;
  reason?: string;
  view?: CatchUpView;
  reResolution?: boolean;
}

/** What one draft → approve → send attempt came to, or that another writer
 * holds it right now. */
type SendResult =
  | { outcome: 'delivered' | 'simulated' | 'failed'; messageId: string; reason?: string }
  | { inFlight: true };

/** Whether `seq` is a status change INTO a resolved status from a non-resolved
 * one, and whether an earlier such transition exists (a re-resolution). */
export function resolveTransitionAt(
  events: readonly TimelineEvent[],
  seq: number,
): { transition: boolean; reResolution: boolean; by?: string; note?: string } {
  let resolved = false;
  let earlier = false;
  for (const e of [...events].sort((a, b) => (a.seq ?? 0) - (b.seq ?? 0))) {
    if (e.type !== 'status.changed') continue;
    const p = (e.payload ?? {}) as Record<string, unknown>;
    const next = RESOLVED.has(String(p['status'] ?? '').toLowerCase());
    if (e.seq === seq) {
      const transition = !resolved && next;
      return {
        transition,
        reResolution: earlier,
        ...(typeof p['displayName'] === 'string' && p['displayName'] ? { by: p['displayName'] } : {}),
        ...(typeof p['note'] === 'string' && p['note'].trim() ? { note: p['note'] } : {}),
      };
    }
    if (!resolved && next) earlier = true;
    resolved = next;
  }
  return { transition: false, reResolution: false };
}

/** The timeline seq of the `status.changed` a bus event describes: the one
 * with that status written at that instant, or, for an event that carries no
 * time, the newest with that status. */
export function locateStatusChange(
  events: readonly TimelineEvent[],
  at: { status: string; occurredAt?: string },
): number | undefined {
  const status = at.status.toLowerCase();
  const wanted = at.occurredAt ? Date.parse(at.occurredAt) : NaN;
  const matches = events.filter(
    (e) =>
      e.type === 'status.changed' &&
      typeof e.seq === 'number' &&
      String(((e.payload ?? {}) as Record<string, unknown>)['status'] ?? '').toLowerCase() === status,
  );
  const found = Number.isFinite(wanted)
    ? matches.filter((e) => Date.parse(e.occurredAt ?? '') === wanted).pop()
    : matches.pop();
  return found?.seq;
}

@Injectable()
export class CatchUpService {
  private readonly logger = new Logger(CatchUpService.name);

  constructor(
    private readonly incidents: IncidentsService,
    private readonly oncall: OnCallService,
    private readonly comms: CommsService,
    private readonly edge: EdgeService,
    private readonly config: AppConfigService,
  ) {}

  /**
   * The catch-up view for one audience. Built from the room's context frame as
   * a human read sees it (no viewer: unnarrowed, records nothing), so the card,
   * the brief and the agent copy fold the same sections. The room audience also
   * lists responders who were paged (a page was actually SENT) and have not
   * joined. Labelled "{organization} {number}", never a raw id.
   */
  async readCatchUp(slug: string, incidentId: string, audience: 'room' | 'external'): Promise<CatchUpView> {
    const [frame, incidentLabel, pages] = await Promise.all([
      this.edge.readRoomFrame(slug, incidentId),
      this.incidents.getDisplayId(slug, incidentId),
      audience === 'room' ? this.unacknowledgedPages(slug, incidentId) : Promise.resolve(undefined),
    ]);
    return buildCatchUp(frame.brief, {
      audience,
      incidentLabel,
      title: frame.incident.title,
      // The frame's own catch-up carries the newest event time it reflects.
      asOf: frame.brief.catchUp?.asOf ?? new Date().toISOString(),
      asOfSeq: frame.asOfSeq,
      ...(pages ? { pages } : {}),
    });
  }

  /** Not-joined responders whose current page was actually sent (research R2,
   * review finding 5): a responder never paged is not an unanswered page. */
  private async unacknowledgedPages(slug: string, incidentId: string): Promise<Array<{ displayName: string; pagedAt?: string }>> {
    const { joinStates, sentAtByResponder } = await this.oncall.assembleJoinState(slug, incidentId);
    return joinStates
      .filter((j) => j.join === 'not-joined' && sentAtByResponder.has(j.responderId))
      .map((j) => ({ displayName: j.displayName, pagedAt: sentAtByResponder.get(j.responderId) }));
  }

  // ---- US1: the shift-handoff brief (research R4) ----

  /**
   * Brief the incoming responder of every handoff in the last 24 hours that has
   * no `catchup.sent` yet. Run on every handoff-sweep tick for every open
   * incident it enumerates, so a crash between recording a handoff and briefing
   * it is recovered on the next tick rather than lost.
   */
  async deliverPendingHandoffBriefs(slug: string, incidentId: string, now: Date = new Date()): Promise<void> {
    const tl = await this.incidents.getTimeline(slug, incidentId);
    const events = toOnCallEvents(tl);
    const occurredAt = new Map(events.map((e) => [e.seq, e.occurredAt] as const));
    const pending = projectHandoffRecords(events).filter((h) => {
      const at = Date.parse(occurredAt.get(h.seq) ?? h.handoffAt);
      if (!Number.isFinite(at) || now.getTime() - at > HANDOFF_BACKLOG_WINDOW_MS) return false;
      return !hasCatchUpSent(tl, `handoff:${h.idempotencyKey}`, 'responder');
    });
    for (const handoff of pending) {
      try {
        await this.deliverHandoffBrief(slug, incidentId, handoff, now);
      } catch (err) {
        // One handoff's failure must not stop the others'; it is retried on
        // the next tick because nothing was recorded for it.
        this.logger.warn(`handoff brief failed for incident ${incidentId} in ${slug}: ${(err as Error).message}`);
      }
    }
  }

  private async deliverHandoffBrief(slug: string, incidentId: string, h: HandoffRecord, now: Date): Promise<void> {
    const triggerKey = `handoff:${h.idempotencyKey}`;
    const draftKey = `${triggerKey}:responder`;
    const destination: CatchUpDestination = { kind: 'responder', displayName: h.incomingDisplayName, responderRef: h.incomingResponderId };
    const record = (fields: Partial<CatchUpSentPayload>) =>
      this.recordSent(slug, incidentId, { moment: 'handoff', triggerKey, destination, ...fields });

    const tl = await this.incidents.getTimeline(slug, incidentId);

    // A draft already exists: a previous attempt got as far as drafting.
    // Never send again; record what that attempt came to.
    const existing = findDraft(tl, draftKey);
    if (existing) {
      const reconciled = reconcile(tl, existing, now);
      if ('inFlight' in reconciled) return;
      await record({ channel: channelKindOf(existing), ...reconciled });
      return;
    }

    if (h.incomingResponderId === h.outgoingResponderId) {
      await record({ outcome: 'skipped', reason: 'same-person' });
      return;
    }
    if (!(await this.oncall.isOpen(slug, incidentId))) {
      await record({ outcome: 'skipped', reason: 'resolved' });
      return;
    }
    if (isSyntheticTimeline(tl)) {
      await record({ outcome: 'skipped-synthetic' });
      return;
    }
    if (!this.config.catchUpAutoSend) {
      await record({ outcome: 'skipped', reason: 'auto-send-off' });
      return;
    }
    const responder = incomingResponder(toOnCallEvents(tl), h.incomingResponderId);
    if (!responder) {
      await record({ outcome: 'skipped', reason: 'responder-not-found' });
      return;
    }
    // Decided BEFORE any draft (review finding 10): an unreachable responder
    // leaves no undeliverable message on the timeline.
    // specs/20261017-oncall-contact-details (M3): the incoming responder's
    // saved contact order picks the channel, exactly as a page would.
    const target = responderChannel(responder, await this.oncall.contactFor(slug, responder));
    if ('unreachable' in target) {
      await record({ outcome: 'unreachable', reason: 'no-channel' });
      return;
    }

    const view = await this.readCatchUp(slug, incidentId, 'external');
    const body = renderCatchUpText(view, this.roomLink(slug, incidentId), { heading: 'handoff' });
    const result = await this.draftApproveSend(slug, incidentId, {
      idempotencyKey: draftKey,
      channel: target.channel,
      body,
      kind: 'catch-up-handoff',
      extra: { responderId: responder.responderId, ...(target.contactChoice ? { contactChoice: target.contactChoice } : {}) },
      now,
    });
    if ('inFlight' in result) return;
    await record({ channel: target.kind, ...result });
  }

  // ---- US3: the resolve summary (research R5) ----

  /**
   * Post the catch-up for a resolve at `seq`, once. Confirms from the timeline
   * that `seq` really is a transition into a resolved status (a duplicate bus
   * delivery or a resolved-to-closed change posts nothing).
   *
   * The ROOM post is always written, demo rooms included (review finding 9),
   * as a `catchup.sent{destination: room}` carrying the view itself. The
   * CHANNEL post follows the draft-keyed sequence, only when a mirrored channel
   * is bound, the incident is not synthetic and automatic sending is on.
   */
  async postResolveSummary(slug: string, incidentId: string, seq: number, now: Date = new Date()): Promise<void> {
    const tl = await this.incidents.getTimeline(slug, incidentId);
    const t = resolveTransitionAt(tl, seq);
    if (!t.transition) return;
    const triggerKey = `resolve:${seq}`;
    const reResolution = t.reResolution;

    if (!hasCatchUpSent(tl, triggerKey, 'room')) {
      const view = await this.readCatchUp(slug, incidentId, 'room');
      await this.recordSent(slug, incidentId, { moment: 'resolve', triggerKey, destination: { kind: 'room' }, channel: 'room', view, reResolution });
    }

    const mirror = projectChannelMirror(toOnCallEvents(tl), false);
    if (!mirror || isSyntheticTimeline(tl) || !this.config.catchUpAutoSend) return;
    if (hasCatchUpSent(tl, triggerKey, 'channel')) return;

    const destination: CatchUpDestination = { kind: 'channel', channelLabel: channelLabelOf(mirror.channelRef) };
    const record = (fields: Partial<CatchUpSentPayload>) =>
      this.recordSent(slug, incidentId, { moment: 'resolve', triggerKey, destination, channel: 'channel-mirror', reResolution, ...fields });

    const draftKey = `${triggerKey}:channel`;
    const existing = findDraft(tl, draftKey);
    if (existing) {
      const reconciled = reconcile(tl, existing, now);
      if (!('inFlight' in reconciled)) await record(reconciled);
      return;
    }

    const view = await this.readCatchUp(slug, incidentId, 'external');
    const body = renderCatchUpText(view, this.roomLink(slug, incidentId), {
      heading: 'resolve',
      resolution: { ...(t.by ? { by: t.by } : {}), ...(t.note ? { note: t.note } : {}) },
    });
    const result = await this.draftApproveSend(slug, incidentId, {
      idempotencyKey: draftKey,
      channel: mirror.channelRef,
      body,
      kind: 'catch-up-resolve',
      extra: { channelRef: mirror.channelRef },
      now,
    });
    if ('inFlight' in result) return;
    await record(result);
  }

  /**
   * The listener's entry point. A bus event's `seq` is the outbox's own
   * per-stream counter (`OutboxService.enqueue` assigns MAX+1, 1-based), not
   * the timeline seq, so the status change is located on the timeline by the
   * time and status the event carries. Nothing found means nothing is posted.
   */
  async postResolveSummaryForEvent(
    slug: string,
    incidentId: string,
    at: { status: string; occurredAt?: string },
    now: Date = new Date(),
  ): Promise<void> {
    const seq = locateStatusChange(await this.incidents.getTimeline(slug, incidentId), at);
    if (seq === undefined) return;
    await this.postResolveSummary(slug, incidentId, seq, now);
  }

  // ---- the shared send and record paths ----

  /**
   * Draft (first write, at most once per key), approve under the catch-up rule,
   * and send ONCE. The draft is `draftMessageOnce` (comms/draft-once.ts, the
   * loop extracted from here): the timeline is re-read and the key re-checked
   * on every attempt, so two writers racing on one key cannot both draft; the
   * loser finds the winner's draft and reconciles instead of sending.
   */
  private async draftApproveSend(
    slug: string,
    incidentId: string,
    args: { idempotencyKey: string; channel: string; body: string; kind: string; extra: Record<string, unknown>; now: Date },
  ): Promise<SendResult> {
    const drafted = await draftMessageOnce(this.incidents, slug, incidentId, {
      idempotencyKey: args.idempotencyKey,
      channel: args.channel,
      body: args.body,
      kind: args.kind,
      extra: args.extra,
      actor: { type: 'system', id: ONCALL_ACTOR },
      now: args.now,
      inFlightGraceMs: IN_FLIGHT_GRACE_MS,
    });
    if (drafted.status === 'existing') {
      if (drafted.state === 'sent') return { outcome: drafted.simulated ? 'simulated' : 'delivered', messageId: drafted.messageId };
      if (drafted.state === 'failed') return { outcome: 'failed', messageId: drafted.messageId, reason: drafted.reason };
      return { inFlight: true };
    }
    const { messageId, version } = drafted;

    try {
      await this.comms.approveByRule(slug, incidentId, messageId, version, CATCH_UP_BRIEF_RULE);
    } catch (e) {
      // The draft exists and will never be sent; record that rather than leave
      // the next tick to call it interrupted.
      return { outcome: 'failed', messageId, reason: (e as Error).message || 'approve-failed' };
    }
    const sent = await this.comms.send(slug, incidentId, ONCALL_ACTOR, messageId);
    if (sent.status === 'sent') return { outcome: sent.simulated ? 'simulated' : 'delivered', messageId };
    return { outcome: 'failed', messageId, reason: sent.reason ?? sent.status };
  }

  /**
   * Append `catchup.sent` unless one with the same (triggerKey, destination
   * kind) is already there, re-checking inside the conflict loop so racing
   * writers append exactly one. Returns whether this call wrote it.
   */
  private async recordSent(slug: string, incidentId: string, payload: CatchUpSentPayload): Promise<boolean> {
    for (let attempt = 0; attempt < 6; attempt++) {
      const tl = await this.incidents.getTimeline(slug, incidentId);
      if (hasCatchUpSent(tl, payload.triggerKey, payload.destination.kind)) return false;
      try {
        await this.incidents.appendSystemEvent(
          slug,
          incidentId,
          { type: CATCHUP_SENT, expectedSeq: nextSeq(tl), payload: payload as unknown as Record<string, unknown> },
          ONCALL_ACTOR,
        );
        return true;
      } catch (e) {
        if (e instanceof ConflictException) continue;
        throw e;
      }
    }
    throw new ConflictException('could not record catchup.sent after retries');
  }

  private roomLink(slug: string, incidentId: string): string {
    return `${this.config.webBaseUrl.replace(/\/$/, '')}/o/${slug}/incidents/${incidentId}`;
  }
}

// ---- pure helpers over the timeline ----

function nextSeq(tl: readonly TimelineEvent[]): number {
  return tl.length ? Math.max(...tl.map((e) => e.seq ?? 0)) + 1 : 0;
}

function toOnCallEvents(tl: readonly TimelineEvent[]): OnCallEvent[] {
  return tl.map((e) => ({ seq: e.seq, type: e.type ?? '', occurredAt: e.occurredAt ?? undefined, payload: (e.payload ?? {}) as Record<string, unknown> }));
}

function toCommsEvents(tl: readonly TimelineEvent[]): CommsEvent[] {
  return tl.map((e) => ({
    seq: e.seq,
    type: e.type ?? '',
    actorType: e.actorType === 'system' ? 'system' : e.actorType === 'human' ? 'human' : undefined,
    occurredAt: e.occurredAt ?? undefined,
    payload: (e.payload ?? {}) as Record<string, unknown>,
  }));
}

export function hasCatchUpSent(tl: readonly TimelineEvent[], triggerKey: string, destinationKind: CatchUpDestination['kind']): boolean {
  return tl.some((e) => {
    if (e.type !== CATCHUP_SENT) return false;
    const p = (e.payload ?? {}) as Record<string, unknown>;
    const d = p['destination'] as Record<string, unknown> | undefined;
    return p['triggerKey'] === triggerKey && d?.['kind'] === destinationKind;
  });
}

function findDraft(tl: readonly TimelineEvent[], idempotencyKey: string): TimelineEvent | undefined {
  return tl.find(
    (e) => e.type === COMMS_EVENT_TYPES.drafted && ((e.payload ?? {}) as Record<string, unknown>)['idempotencyKey'] === idempotencyKey,
  );
}

/** What an existing draft came to, from its comms state: sent (real or
 * simulated), failed, or neither. Neither and young is a writer still in
 * flight; neither and old was interrupted, and is never sent now. */
function reconcile(tl: readonly TimelineEvent[], draft: TimelineEvent, now: Date): SendResult {
  const messageId = String(((draft.payload ?? {}) as Record<string, unknown>)['messageId'] ?? '');
  const m = reduceMessage(messageId, toCommsEvents(tl));
  if (m?.status === 'sent') return { outcome: m.simulated ? 'simulated' : 'delivered', messageId };
  if (m?.status === 'failed') return { outcome: 'failed', messageId, reason: m.result?.error ?? 'failed' };
  const draftedAt = Date.parse(draft.occurredAt ?? '');
  if (Number.isFinite(draftedAt) && now.getTime() - draftedAt < IN_FLIGHT_GRACE_MS) return { inFlight: true };
  return { outcome: 'failed', messageId, reason: 'interrupted' };
}

function channelKindOf(draft: TimelineEvent): 'slack' | 'email' {
  return String(((draft.payload ?? {}) as Record<string, unknown>)['channel'] ?? '').startsWith('email:') ? 'email' : 'slack';
}

/** The incoming responder as the newest schedule resolution records them (the
 * sweep re-resolves live before recording a handoff, so they are on it). */
function incomingResponder(events: OnCallEvent[], responderId: string): OnCallResponder | undefined {
  if (!events.some((e) => e.type === ONCALL_EVENT_TYPES.scheduleResolved)) return undefined;
  const latest = projectScheduleResolution(events);
  return [...(latest.current?.responders ?? []), ...(latest.next?.responders ?? [])].find((r) => r.responderId === responderId);
}

/** A readable channel name, never a ref that embeds an id: a simulated ref is
 * `sim-inc-<incident uuid>`, and a Slack ref is an opaque `C…` id. */
function channelLabelOf(channelRef: string): string {
  return channelRef.startsWith('#') ? channelRef : 'the incident channel';
}
