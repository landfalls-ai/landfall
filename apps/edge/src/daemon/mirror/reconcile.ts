// reconcile.ts — bringing the local mirror to current state (Landfall Edge
// T048, T056, T057; FR-003, FR-004, US1 AS3/AS4/AS5).
//
// ⚠️ RECONCILIATION READS RAW, NOT THE DELTA. This is the load-bearing decision
// in the file and it is not a preference. `external/landfall-cli`'s
// `internal/mirror/mirror.go` records the failure verbatim: a delta-based mirror
// DROPS THE VIEWER'S OWN EVENTS — exactly what crash reconciliation exists to
// find — and such a mirror *"would pass every test that does not kill the
// process at the wrong moment, and then republish duplicates in production."*
// The delta is a per-viewer, classified, routine-collapsed projection built for
// a human to read; the mirror needs the stream, not the reading.
//
// The delta is still used, but only for what it is for: polling for CHANGE
// while the socket is down (`live-room.ts`). It never feeds the mirror.
//
// ⚠️ `seq` IS THE SOLE ORDERING AUTHORITY. LOCAL TIMESTAMPS ARE ADVISORY (T057,
// Appendix A7, spec.md's clock-skew and same-second edge cases). Two
// contradicting updates that land in the same second resolve by `seq`, never by
// wall clock, and nothing in this file sorts, compares, or breaks a tie on
// `occurredAt`. The reasons are concrete rather than stylistic:
//
//   • The control plane and six laptops do not agree on the time, and an
//     investigator's machine can be minutes off with no symptom.
//   • `occurredAt` is stamped where the event was AUTHORED, so a slow publisher
//     produces an event whose timestamp precedes one already mirrored while its
//     `seq` correctly follows it. Sorting by time would reorder a settled
//     timeline underneath a reader.
//   • `mirror_entry`'s PRIMARY KEY is `seq`, so idempotency is structural: a
//     replayed event after a reconnect OVERWRITES rather than duplicating. That
//     is FR-003's "no missing and no duplicated entries" made a property of the
//     schema instead of a defensive check that can be forgotten.
//
// ⚠️ A STALE CURSOR MUST NEVER WIN OVER A FRESH FRAME (T056, spec.md:217 —
// "an investigator joins with a stale local mirror after being offline for a
// full incident cycle"). Replaying from a cursor the server has moved past — or
// worse, from a cursor left over from a DIFFERENT incident cycle — produces a
// mirror that is silently missing its middle. {@link MirrorReconciler.hydrate}
// re-hydrates from the frame in every case where the cursor cannot be trusted,
// and states each of those cases below rather than collapsing them into a
// single "if in doubt, refetch".
import type { ContextFrame } from '@landfall/context-frame';
import type { TimelineEvent } from '@landfall/contracts';

import type { ControlPlaneClient } from '../control-plane/client';
import type { MirrorEntry, MirrorStore } from './store';

/** Why a hydration read everything instead of resuming from the cursor. Carried
 * out of {@link MirrorReconciler.hydrate} so the reason is observable — a
 * re-hydration that happened for the wrong reason is invisible otherwise. */
export type HydrationMode =
  /** Nothing mirrored for this incident yet. */
  | 'first-join'
  /** Resumed from the durable cursor. The normal path. */
  | 'resumed'
  /** T056: the cursor was ahead of the server's head — a mirror from another
   * cycle, a restored backup, or a server that was rebuilt. */
  | 'cursor-ahead-of-server'
  /** T056: the server's first replayable event was past the cursor, so
   * resuming would have left a hole in the middle of the timeline. */
  | 'cursor-behind-replay-window';

export interface HydrationResult {
  mode: HydrationMode;
  /** The server-computed frame, cached locally for the offline read. */
  frame: ContextFrame;
  /** The mirror's head after this hydration. */
  asOfSeq: number;
  /** How many entries this hydration wrote. */
  applied: number;
  /** Set when a re-hydration discarded a stale local mirror, with what its head
   * had been. Surfaced rather than silent: an investigator whose mirror was
   * thrown away should be able to find out that it was. */
  discardedHeadSeq?: number;
}

export interface ReconcilerOptions {
  store: MirrorStore;
  client: ControlPlaneClient;
  slug: string;
  incidentId: string;
  now?: () => Date;
  log?: (message: string) => void;
}

/**
 * Normalize one wire event into a mirror row.
 *
 * Returns `undefined` for an event with no usable `seq`. `TimelineEventSchema`
 * makes `seq` optional (it is optional on the way IN, before the server assigns
 * one), so a row without one can appear on the wire — and a mirror keyed on
 * `seq` has nowhere to put it. Dropping it is correct and is not data loss: an
 * event with no sequence has no position on the authoritative timeline, so
 * inventing one here would fabricate ordering rather than preserve it.
 */
export function toMirrorEntry(
  event: TimelineEvent,
  incidentId: string,
  fallbackCreatedAt: string,
): MirrorEntry | undefined {
  if (typeof event.seq !== 'number' || !Number.isFinite(event.seq)) return undefined;
  return {
    seq: event.seq,
    incidentId: event.incidentId ?? incidentId,
    type: event.type ?? 'unknown',
    // FR-005: provenance travels with the entry. `actorType`/`actorId` are
    // stamped by `IncidentsService.appendEventInTx` on every append, so this
    // carries the server's attribution rather than re-deriving one.
    actor: {
      ...(event.actorType ? { actorType: event.actorType } : {}),
      ...(event.actorId ? { actorId: event.actorId } : {}),
    },
    payload: (event.payload ?? {}) as Record<string, unknown>,
    // ADVISORY ONLY. Stored so a reader can display it; never used to order.
    createdAt: event.occurredAt ?? fallbackCreatedAt,
  };
}

export class MirrorReconciler {
  private readonly store: MirrorStore;
  private readonly client: ControlPlaneClient;
  private readonly now: () => Date;

  constructor(private readonly options: ReconcilerOptions) {
    this.store = options.store;
    this.client = options.client;
    this.now = options.now ?? (() => new Date());
  }

  get incidentId(): string {
    return this.options.incidentId;
  }

  /** The mirror's head. `-1` when nothing is mirrored — never `0`, which is a
   * real seq. */
  head(): number {
    return this.store.headSeq(this.options.incidentId);
  }

  /**
   * Join / rejoin: hydrate from the frame, then fill the timeline from the raw
   * read, then persist the cursor.
   *
   * ORDER MATTERS. The frame is fetched FIRST and its `asOfSeq` is what decides
   * whether the local cursor is usable, because the frame is the only read that
   * tells us where the server's head actually is. Fetching the timeline first
   * and inferring the head from it would give the same answer only when the
   * cursor was already valid — i.e. in exactly the case that does not need
   * checking.
   */
  async hydrate(): Promise<HydrationResult> {
    const { slug, incidentId } = this.options;
    const frame = await this.client.readFrame(slug, incidentId);
    const fetchedAt = this.now().toISOString();

    const cursor = this.store.getCursor(incidentId);
    const localHead = this.head();
    let mode: HydrationMode = cursor ? 'resumed' : 'first-join';
    let discardedHeadSeq: number | undefined;

    // ── T056, case 1: the cursor points PAST the server's head ──────────────
    // A mirror from a previous cycle of this incident id, a restored laptop
    // backup, or a control plane rebuilt from a snapshot. Resuming would ask
    // for events after a seq the server has never issued and quietly return
    // nothing, leaving a stale mirror looking current forever.
    let sinceSeq = cursor?.asOfSeq ?? -1;
    if (cursor && cursor.asOfSeq > frame.asOfSeq) {
      discardedHeadSeq = this.store.clearEntries(incidentId);
      sinceSeq = -1;
      mode = 'cursor-ahead-of-server';
    }

    let events = await this.client.readRawTimeline(slug, incidentId, sinceSeq);

    // ── T056, case 2: the server cannot replay from here ────────────────────
    // The first event it CAN give us starts after `cursor + 1`, so resuming
    // would leave a hole in the middle of the timeline — the failure mode that
    // is worst precisely because everything downstream still works: the panel
    // renders, the seqs are monotonic, and an entire stretch of the
    // investigation is simply missing with nothing marking the gap.
    if (mode === 'resumed' && sinceSeq >= 0 && hasLeadingGap(events, sinceSeq)) {
      discardedHeadSeq = this.store.clearEntries(incidentId);
      mode = 'cursor-behind-replay-window';
      events = await this.client.readRawTimeline(slug, incidentId, -1);
    }

    const applied = this.applyAll(events);

    this.store.putFrame({
      incidentId,
      frame: frame as unknown as Record<string, unknown>,
      asOfSeq: frame.asOfSeq,
      fetchedAt,
    });
    // The cursor is the MIRROR's head, not the frame's. They are normally the
    // same; when they differ (an event landed between the two reads) the mirror
    // knows more than the frame does, and recording the frame's lower number
    // would replay entries we already hold. Idempotent, but pointlessly.
    this.store.setCursor({
      incidentId,
      asOfSeq: Math.max(this.head(), frame.asOfSeq),
      fetchedAt,
    });

    if (mode !== 'resumed' && mode !== 'first-join') {
      this.options.log?.(
        `mirror: re-hydrated from the frame (${mode}); discarded a local mirror at seq ${
          discardedHeadSeq ?? localHead
        }`,
      );
    }

    return {
      mode,
      frame,
      asOfSeq: this.head(),
      applied,
      ...(discardedHeadSeq !== undefined && discardedHeadSeq >= 0 ? { discardedHeadSeq } : {}),
    };
  }

  /**
   * Fill in whatever landed while the socket was down, from the RAW read.
   *
   * Called on every reconnect, and by the offline poll loop when it notices the
   * control plane answering again. Idempotent by construction: `putEntry`
   * upserts on `seq`, so replaying an overlapping window is free and asking for
   * one entry too many is always safer than one too few.
   */
  async catchUp(): Promise<number> {
    const { slug, incidentId } = this.options;
    const events = await this.client.readRawTimeline(slug, incidentId, this.head());
    const applied = this.applyAll(events);
    if (applied > 0) {
      this.store.setCursor({
        incidentId,
        asOfSeq: this.head(),
        fetchedAt: this.now().toISOString(),
      });
    }
    return applied;
  }

  /**
   * Apply one pushed event.
   *
   * Returns `false` for an event this mirror already holds at that `seq` — the
   * dedupe US1 AS3 and FR-003 require, and the reason a `resync` replay
   * overlapping live push produces no duplicates. Note that it returns `false`
   * for a KNOWN seq rather than upserting silently: the push path and the
   * replay path deliver the same event, and an "already have it" answer is
   * information the caller uses to avoid re-notifying a human.
   */
  applyEvent(event: TimelineEvent): boolean {
    const entry = toMirrorEntry(event, this.options.incidentId, this.now().toISOString());
    if (!entry) return false;
    // Guard on the incident, not on trust: an edge-scoped socket is hard-pinned
    // to one incident server-side, so a foreign event here is a bug rather than
    // an attack — but mirroring it would put another incident's content into
    // this workspace's database, which is exactly the kind of bug that is found
    // months later by someone reading a war room that is not theirs.
    if (entry.incidentId !== this.options.incidentId) return false;
    if (this.store.hasEntry(this.options.incidentId, entry.seq)) return false;
    this.store.putEntry(entry);
    this.store.setCursor({
      incidentId: this.options.incidentId,
      asOfSeq: this.head(),
      fetchedAt: this.now().toISOString(),
    });
    return true;
  }

  /** Every mirrored entry after `sinceSeq`, in `seq` order. Never time order —
   * see the header. */
  entriesSince(sinceSeq: number): MirrorEntry[] {
    return this.store.entriesSince(this.options.incidentId, sinceSeq);
  }

  /** The cached frame, or `undefined` if this incident has never hydrated. */
  cachedFrame(): { frame: Record<string, unknown>; fetchedAtMs: number } | undefined {
    const row = this.store.getFrame(this.options.incidentId);
    if (!row) return undefined;
    const fetchedAtMs = Date.parse(row.fetchedAt);
    return {
      frame: row.frame,
      fetchedAtMs: Number.isFinite(fetchedAtMs) ? fetchedAtMs : 0,
    };
  }

  private applyAll(events: readonly TimelineEvent[]): number {
    const fallback = this.now().toISOString();
    let applied = 0;
    // Sorted by `seq` before writing. The server already returns them ordered,
    // but the mirror's correctness must not depend on a remote party's sort —
    // and `seq` is the only key that can produce this ordering (T057).
    const entries = events
      .map((e) => toMirrorEntry(e, this.options.incidentId, fallback))
      .filter((e): e is MirrorEntry => e !== undefined && e.incidentId === this.options.incidentId)
      .sort((a, b) => a.seq - b.seq);
    for (const entry of entries) {
      this.store.putEntry(entry);
      applied += 1;
    }
    return applied;
  }
}

/**
 * Does this replay start after the cursor's next expected position?
 *
 * `events` is what the server returned for `sinceSeq`, so its first entry
 * should be `sinceSeq + 1`. Anything higher means the server cannot give us the
 * entries in between. An EMPTY result is explicitly NOT a gap: it is the normal
 * "you are already current" answer.
 */
function hasLeadingGap(events: readonly TimelineEvent[], sinceSeq: number): boolean {
  const first = events.find((e) => typeof e.seq === 'number');
  if (!first || typeof first.seq !== 'number') return false;
  return first.seq > sinceSeq + 1;
}
