// attachments.ts — the room-scope projections (feature 20260921-101054,
// research.md R8/R14, data-model.md "Projections"). Pure and total folds over
// the library's own `FrameEvent[]` row shape: no lookups, no clock, no
// transport. Every function tolerates a malformed payload by skipping the row,
// never by throwing — a bad append must not take the brief down with it.
//
// `context.attached` rows are what a human pinned to the room (a repo, a
// component, a source, a time window, an artifact, a past incident);
// `context.detached { attachedSeq }` unpins one by naming its seq. A room has at
// most one live WINDOW: attaching a new one implicitly detaches the previous.
import { FRAME_ATTACHMENT_KINDS, type FrameActorRef, type FrameAttachment, type FrameAttachmentKind, type FrameEvent } from './types';

export const CONTEXT_ATTACHED = 'context.attached';
export const CONTEXT_DETACHED = 'context.detached';
export const STEER_RECORDED = 'steer.recorded';
export const BEACON_LISTENING_CHANGED = 'beacon.listening.changed';

const KINDS: ReadonlySet<string> = new Set(FRAME_ATTACHMENT_KINDS);

/** Defence in depth (PR review, `get_brief` prompt-injection/bloat finding):
 * `ContextAttachedPayloadSchema`'s ref fields are now bounded at the schema
 * boundary (≤ 200 chars for every id, ≤ 100 for a provider/connection/account
 * name), but a row APPENDED BEFORE that change predates the bound and is
 * still on the timeline forever (Constitution IV, append-only). This fold
 * runs over every such row for the room's lifetime, so it truncates on the
 * way into the frame too — the single longest bound any ref field carries, so
 * truncating here never clips a value the schema itself would have accepted. */
const REF_VALUE_MAX = 200;

function boundedRefValue(v: string): string {
  return v.length > REF_VALUE_MAX ? v.slice(0, REF_VALUE_MAX) : v;
}

function seqOf(e: FrameEvent): number | undefined {
  return typeof e.seq === 'number' && Number.isFinite(e.seq) ? e.seq : undefined;
}

/** Who appended the row: the row's actor first (`appendEvent` stamps it from
 * the session), the payload's `humanActorId` as the fallback the edge paths
 * use. `displayName` is the server stamp for human-only types. */
function actorOf(e: FrameEvent): FrameActorRef | undefined {
  const p = e.payload ?? {};
  const fromPayload = typeof p['humanActorId'] === 'string' ? p['humanActorId'] : undefined;
  const humanActorId = (typeof e.actorId === 'string' && e.actorId) || fromPayload;
  if (!humanActorId) return undefined;
  const displayName = typeof p['displayName'] === 'string' && p['displayName'] ? p['displayName'] : undefined;
  return displayName ? { humanActorId, displayName } : { humanActorId };
}

function refOf(raw: unknown): Record<string, string> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (typeof v === 'string') out[k] = boundedRefValue(v);
    else if (typeof v === 'number' && Number.isFinite(v)) out[k] = boundedRefValue(String(v));
  }
  return out;
}

function attachmentOf(e: FrameEvent): FrameAttachment | undefined {
  const seq = seqOf(e);
  if (seq === undefined) return undefined;
  const p = e.payload ?? {};
  const kind = p['kind'];
  if (typeof kind !== 'string' || !KINDS.has(kind)) return undefined;
  const by = actorOf(e);
  if (!by) return undefined;
  const label = typeof p['label'] === 'string' ? p['label'] : '';
  const out: FrameAttachment = { seq, kind: kind as FrameAttachmentKind, ref: refOf(p['ref']), label, by };
  if (p['stale'] === true) out.stale = true;
  return out;
}

/**
 * The room's live attachments, oldest first: every `context.attached` minus
 * every `context.detached` that names it, minus any earlier window once a
 * newer window is attached. Order of `events` is honoured as the fold order;
 * rows are also tie-broken by seq so an unsorted page folds the same way.
 */
export function projectAttachments(events: readonly FrameEvent[]): FrameAttachment[] {
  const live = new Map<number, FrameAttachment>();
  const rows = [...events]
    .filter((e) => e.type === CONTEXT_ATTACHED || e.type === CONTEXT_DETACHED)
    .sort((a, b) => (seqOf(a) ?? 0) - (seqOf(b) ?? 0));
  for (const e of rows) {
    if (e.type === CONTEXT_ATTACHED) {
      const att = attachmentOf(e);
      if (!att) continue;
      if (att.kind === 'window') {
        for (const [seq, prior] of live) if (prior.kind === 'window') live.delete(seq);
      }
      live.set(att.seq, att);
    } else {
      const target = Number(e.payload?.['attachedSeq']);
      if (Number.isFinite(target)) live.delete(target);
    }
  }
  return [...live.values()].sort((a, b) => a.seq - b.seq);
}

/**
 * Whether Beacon is listening to chat in this room: the newest
 * `beacon.listening.changed` wins; with none recorded the answer is `true`
 * (data-model.md: default true). A row whose `listening` is not a boolean is
 * ignored rather than read as either value.
 */
export function projectListening(events: readonly FrameEvent[]): boolean {
  let best: { seq: number; listening: boolean } | undefined;
  let order = 0;
  for (const e of events) {
    order += 1;
    if (e.type !== BEACON_LISTENING_CHANGED) continue;
    const v = e.payload?.['listening'];
    if (typeof v !== 'boolean') continue;
    // Prefer seq; fall back to array position when a row carries no seq.
    const seq = seqOf(e) ?? order - 0.5;
    if (!best || seq >= best.seq) best = { seq, listening: v };
  }
  return best ? best.listening : true;
}

export interface SteerRecord {
  focus: string;
  by: FrameActorRef;
  seq: number;
}

/**
 * The newest `steer.recorded` whose seq is strictly greater than `sinceSeq`
 * (typically the last `agent.run.started` seq, so a steer the run already
 * consumed is not re-applied). `undefined` when there is none.
 */
export function latestSteer(events: readonly FrameEvent[], sinceSeq = -1): SteerRecord | undefined {
  let best: SteerRecord | undefined;
  for (const e of events) {
    if (e.type !== STEER_RECORDED) continue;
    const seq = seqOf(e);
    if (seq === undefined || seq <= sinceSeq) continue;
    const focus = e.payload?.['focus'];
    if (typeof focus !== 'string' || !focus.trim()) continue;
    const by = actorOf(e);
    if (!by) continue;
    if (!best || seq > best.seq) best = { focus: focus.trim(), by, seq };
  }
  return best;
}

/** The seq of the newest `agent.run.started`, or -1 when no run has started —
 * the natural `sinceSeq` for `latestSteer`. */
export function lastRunStartedSeq(events: readonly FrameEvent[]): number {
  let last = -1;
  for (const e of events) {
    if (e.type !== 'agent.run.started') continue;
    const seq = seqOf(e);
    if (seq !== undefined && seq > last) last = seq;
  }
  return last;
}
