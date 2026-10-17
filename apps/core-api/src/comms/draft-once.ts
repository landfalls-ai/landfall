// draft-once.ts: the at-most-once draft of an outbound message keyed by an
// idempotency key (specs/20261017-120818-jira-follow-ups, senior design review
// finding 12). Extracted from `CatchUpService.draftApproveSend`, which had it
// from `OnCallService.sendEscalationPage`.
//
// The FIRST write of a keyed send is its `comms.message.drafted`, appended in a
// loop that re-reads the timeline and re-checks the key on every attempt, so
// two writers racing on one key cannot both draft: the loser's `expectedSeq`
// append conflicts, it re-reads, finds the winner's draft and reports it
// instead. `CommsService.draft()` alone is not safe for this: its retry loop
// re-checks the seq, never the key.
//
// An existing draft is reported with what its message came to (sent, failed,
// or neither). With `inFlightGraceMs`, a draft that is neither and is younger
// than the grace is another writer in flight; older, it was interrupted, and
// that is RECORDED as an explicit `comms.message.failed {reason: 'interrupted'}`
// (review finding 4), so the message can never be sent late and a caller that
// counts attempts moves on deterministically.
//
// `CommsService.draftOnce` adds the draft-time channel checks (paging, Jira)
// in front of this. The catch-up and escalation paths call this directly: they
// never address a paging or Jira channel, and their unit harnesses stub
// CommsService.
import { ConflictException } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { COMMS_EVENT_TYPES, draftedEvent, failedEvent, reduceMessage, type CommsEvent } from '@landfall/comms';
import type { AppendEvent, TimelineEvent } from '@landfall/contracts';

/** What the helper needs from IncidentsService. */
export interface DraftOnceTimeline {
  getTimeline(slug: string, incidentId: string): Promise<TimelineEvent[]>;
  appendEvent(slug: string, incidentId: string, dto: AppendEvent, actor: string): Promise<unknown>;
  appendSystemEvent(slug: string, incidentId: string, dto: AppendEvent, actorId: string): Promise<unknown>;
}

/** Who writes the draft (and an interruption record): a person, or a named system actor. */
export interface DraftOnceActor {
  type: 'human' | 'system';
  id: string;
}

export interface DraftOnceArgs {
  idempotencyKey: string;
  channel: string;
  body: string;
  kind: string;
  /** Extra payload fields on the drafted event (the feature-028 convention). */
  extra?: Record<string, unknown>;
  actor: DraftOnceActor;
  now?: Date;
  /** Treat an unsettled draft older than this as interrupted. Absent: report it as pending. */
  inFlightGraceMs?: number;
}

export type DraftOnceResult =
  | { status: 'drafted'; messageId: string; version: string }
  | { status: 'existing'; messageId: string; state: 'sent'; simulated: boolean; output?: string }
  | { status: 'existing'; messageId: string; state: 'failed'; reason: string }
  | { status: 'existing'; messageId: string; state: 'in-flight' | 'pending' };

const MAX_ATTEMPTS = 6;

/** The in-flight grace of the handoff brief (specs/20261017-103618-handoff-brief):
 * an unsettled draft younger than this is another writer in flight. */
export const IN_FLIGHT_GRACE_MS = 5 * 60 * 1000;

export function nextSeqOf(tl: readonly TimelineEvent[]): number {
  return tl.length ? Math.max(...tl.map((e) => e.seq ?? 0)) + 1 : 0;
}

export function toCommsEvents(tl: readonly TimelineEvent[]): CommsEvent[] {
  return tl.map((e) => ({
    seq: e.seq,
    type: e.type ?? '',
    actorType: e.actorType === 'system' ? 'system' : e.actorType === 'human' ? 'human' : undefined,
    occurredAt: e.occurredAt ?? undefined,
    payload: (e.payload ?? {}) as Record<string, unknown>,
  }));
}

export function findDraftByKey(tl: readonly TimelineEvent[], idempotencyKey: string): TimelineEvent | undefined {
  return tl.find(
    (e) => e.type === COMMS_EVENT_TYPES.drafted && ((e.payload ?? {}) as Record<string, unknown>)['idempotencyKey'] === idempotencyKey,
  );
}

function appendAs(incidents: DraftOnceTimeline, slug: string, incidentId: string, actor: DraftOnceActor, dto: AppendEvent): Promise<unknown> {
  return actor.type === 'human' ? incidents.appendEvent(slug, incidentId, dto, actor.id) : incidents.appendSystemEvent(slug, incidentId, dto, actor.id);
}

export async function draftMessageOnce(
  incidents: DraftOnceTimeline,
  slug: string,
  incidentId: string,
  args: DraftOnceArgs,
): Promise<DraftOnceResult> {
  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
    const tl = await incidents.getTimeline(slug, incidentId);
    const existing = findDraftByKey(tl, args.idempotencyKey);
    if (existing) return settleExisting(incidents, slug, incidentId, tl, existing, args);
    const candidateId = `msg-${randomUUID()}`;
    const ev = draftedEvent(candidateId, args.channel, args.body, args.kind, new Date().toISOString());
    const payload = { ...ev.payload, idempotencyKey: args.idempotencyKey, ...(args.extra ?? {}) };
    try {
      await appendAs(incidents, slug, incidentId, args.actor, { type: ev.type, expectedSeq: nextSeqOf(tl), payload });
      return { status: 'drafted', messageId: candidateId, version: String(ev.payload.version) };
    } catch (e) {
      if (e instanceof ConflictException) continue; // concurrent writer: re-read + re-check
      throw e;
    }
  }
  throw new ConflictException(`could not draft ${args.kind} after retries`);
}

async function settleExisting(
  incidents: DraftOnceTimeline,
  slug: string,
  incidentId: string,
  firstRead: readonly TimelineEvent[],
  draft: TimelineEvent,
  args: DraftOnceArgs,
): Promise<DraftOnceResult> {
  const messageId = String(((draft.payload ?? {}) as Record<string, unknown>)['messageId'] ?? '');
  const now = args.now ?? new Date();
  let tl = firstRead;
  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
    if (attempt > 0) tl = await incidents.getTimeline(slug, incidentId);
    const m = reduceMessage(messageId, toCommsEvents(tl));
    if (m?.status === 'sent') return { status: 'existing', messageId, state: 'sent', simulated: Boolean(m.simulated), ...(m.result?.output ? { output: m.result.output } : {}) };
    if (m?.status === 'failed') return { status: 'existing', messageId, state: 'failed', reason: m.result?.error ?? 'failed' };
    if (args.inFlightGraceMs === undefined) return { status: 'existing', messageId, state: 'pending' };
    const draftedAt = Date.parse(draft.occurredAt ?? '');
    if (Number.isFinite(draftedAt) && now.getTime() - draftedAt < args.inFlightGraceMs) return { status: 'existing', messageId, state: 'in-flight' };
    // Interrupted: say so on the timeline, so it is never sent late. The
    // append is OCC-checked against the read the status came from.
    const fe = failedEvent(messageId, m?.version ?? '', 'interrupted', args.actor.id, now.toISOString());
    try {
      await appendAs(incidents, slug, incidentId, args.actor, { type: fe.type, expectedSeq: nextSeqOf(tl), payload: fe.payload });
      return { status: 'existing', messageId, state: 'failed', reason: 'interrupted' };
    } catch (e) {
      if (e instanceof ConflictException) continue;
      throw e;
    }
  }
  throw new ConflictException('could not settle an existing draft after retries');
}
