// surface.ts — WHEN an already-decided delivery reaches the investigator
// (Landfall Edge T092; `contracts/acp-extension.md` §2/§3, FR-016/FR-021/FR-022).
//
// ⚠️ EDGE DOES NOT RE-DECIDE RELEVANCE. `contracts/acp-extension.md` §2 states
// the rule: *"Entries are already filtered and tiered by the control plane. Edge
// does not re-decide relevance; it decides only WHEN to surface."* Everything
// this file receives arrived already filtered (quarantine → admission, §4.1),
// already tiered by the pure router, and already attributed. There is
// deliberately no scoring, no ranking and no allow-list here.
//
// That is the same truth/politeness split `libs/vetting/src/divergence.ts:31-42`
// already ships: the SERVER decides what is true and what it is worth; the CLIENT
// decides how to say it without being rude. A client that re-scored would be a
// second answer to "does this deserve an interruption", running on a laptop,
// able to disagree with the budget that was already spent for it.
//
// ── THE THREE TIERS, AS ACTIONS ────────────────────────────────────────────
//
//   available-on-read → NOTHING HAPPENS HERE. The entry is already in the local
//                       mirror; that IS the tier (Appendix A6). Counted, so
//                       "nothing was delivered" and "nothing arrived" stay
//                       distinguishable.
//   next-turn         → QUEUED, and released only at a turn boundary (FR-021).
//   interrupt         → SURFACED NOW, mid-turn, which is what makes it an
//                       interruption rather than a louder notification.
//
// ── FR-021 IS ENFORCED BY THE QUEUE'S SHAPE, NOT BY A TIMER ────────────────
//
// {@link DeliverySurface.drainForNextTurn} returns NOTHING while a turn is
// running. A design where the queue could be drained at any moment and callers
// were merely expected to wait is a design where FR-021 holds until the first
// caller that forgets — and "the update arrived mid-turn" is invisible in
// review, in tests and in production until an agent's turn is derailed by it.
//
// ── ATTRIBUTION IS RE-CHECKED, NOT ASSUMED ────────────────────────────────
//
// FR-022 makes attribution mandatory on every delivered entry, and
// `acp-extension.md` §2's rule is that *"an entry whose attribution cannot be
// resolved is dropped, not sent unattributed."* The control plane enforces that
// too. This checks again anyway — one line, and the failure it prevents is an
// agent presenting a teammate's finding as its own discovery, which no later
// stage can detect or undo.
import type { IncidentDelivery } from '@landfall/contracts';

import {
  downgradeForSession,
  NO_CAPABILITIES,
  type AttachTier,
  type DowngradeRecord,
  type SessionCapabilities,
} from './downgrade';

/** What happened to one delivery. */
export type SurfaceAction =
  /** Left in the mirror. The tier's own definition, not a failure. */
  | 'mirrored'
  /** Held for the next turn boundary (FR-021). */
  | 'queued'
  /** Surfaced immediately, mid-turn. */
  | 'interrupted'
  /** Already seen — a reconnect replay or a server retry. */
  | 'duplicate'
  /** FR-022's only refusal: no attribution, so not surfaced at all. */
  | 'dropped-unattributed';

export interface SurfaceOutcome {
  action: SurfaceAction;
  seq: number;
  /** Present when the session could not execute the decided tier (T093). */
  downgrade?: DowngradeRecord;
}

/** Where a surfaced delivery actually goes. Injected so the ACP proxy, the
 * hook-based Default tier and a test each supply their own, and so this file
 * contains no transport at all. */
export interface SurfaceSinks {
  /** Deliver now, mid-turn (`_session/steering`, or a cancel-and-reprompt). */
  interrupt(delivery: IncidentDelivery): void;
  /** Ride the next `session/prompt` as a `resource` content block. */
  nextTurn(deliveries: readonly IncidentDelivery[]): void;
  /** A panel alert. FR-012: a degradation is TOLD, never assumed. */
  alert?(record: DowngradeRecord): void;
}

export interface DeliverySurfaceOptions {
  sinks: SurfaceSinks;
  /** Read at decision time rather than captured, because an investigator can
   * attach, detach and re-attach mid-incident and the tier must follow. */
  tier: () => AttachTier;
  capabilities?: () => SessionCapabilities;
}

/** What the panel reads through the `deliveries` verb (`protocol.ts`). */
export interface DeliveryStats {
  received: number;
  mirrored: number;
  queued: number;
  interrupted: number;
  duplicates: number;
  droppedUnattributed: number;
  /** T093 — how many interruptions this session could not execute. SC-004's
   * accounting is about what REACHED the investigator, so a downgrade that was
   * not counted is a promise measured against something that never happened. */
  downgraded: number;
  /** True while a turn is running: `next-turn` entries are held (FR-021). */
  turnActive: boolean;
  pending: number;
}

export class DeliverySurface {
  private readonly queue: IncidentDelivery[] = [];
  private readonly seen = new Set<number>();
  private readonly downgrades: DowngradeRecord[] = [];
  private turnActive = false;
  private counters = {
    received: 0,
    mirrored: 0,
    queued: 0,
    interrupted: 0,
    duplicates: 0,
    droppedUnattributed: 0,
  };

  constructor(private readonly options: DeliverySurfaceOptions) {}

  /** The agent began a turn. Everything queued stays queued (FR-021). */
  beginTurn(): void {
    this.turnActive = true;
  }

  /** The agent's turn completed — the boundary FR-021 names. */
  endTurn(): void {
    this.turnActive = false;
  }

  /**
   * Take one delivery off the wire.
   *
   * ⚠️ DEDUPED BY `seq`, WHICH IS THE ONLY ORDERING AUTHORITY (Appendix A7). A
   * reconnect replays, a server retries, and `live-room.ts`'s own header records
   * that replay and live push OVERLAP BY DESIGN. Without this, one reconnect
   * during an incident re-interrupts an investigator for everything they already
   * saw — and it is the client half of `acp-extension.md` §3's rule that a retry
   * must not double-spend.
   */
  receive(delivery: IncidentDelivery): SurfaceOutcome {
    this.counters.received += 1;
    const seq = delivery.seq;

    if (this.seen.has(seq)) {
      this.counters.duplicates += 1;
      return { action: 'duplicate', seq };
    }

    // FR-022, checked here as well as server-side — see the file header.
    if (!delivery.attribution?.displayName) {
      this.seen.add(seq);
      this.counters.droppedUnattributed += 1;
      return { action: 'dropped-unattributed', seq };
    }

    const capabilities = this.options.capabilities?.() ?? NO_CAPABILITIES;
    const result = downgradeForSession(delivery.tier, this.options.tier(), capabilities, seq);
    if (result.downgrade) {
      this.downgrades.push(result.downgrade);
      this.options.sinks.alert?.(result.downgrade);
    }

    this.seen.add(seq);

    if (result.tier === 'interrupt') {
      this.counters.interrupted += 1;
      this.options.sinks.interrupt(delivery);
      return { action: 'interrupted', seq, ...(result.downgrade ? { downgrade: result.downgrade } : {}) };
    }

    if (result.tier === 'next-turn') {
      this.counters.queued += 1;
      this.queue.push(delivery);
      return { action: 'queued', seq, ...(result.downgrade ? { downgrade: result.downgrade } : {}) };
    }

    this.counters.mirrored += 1;
    return { action: 'mirrored', seq, ...(result.downgrade ? { downgrade: result.downgrade } : {}) };
  }

  /**
   * Release everything held for the next turn.
   *
   * ⚠️ RETURNS `[]` WHILE A TURN IS RUNNING, and that refusal IS FR-021. Not a
   * convention a caller is asked to honour: a caller that asks at the wrong
   * moment gets nothing, so "delivered mid-turn" is unreachable rather than
   * merely discouraged.
   *
   * Ordered by `seq`, never by arrival: deliveries for one participant can
   * arrive out of order across a reconnect, and the timeline's order is the only
   * one that means anything (Appendix A7).
   */
  drainForNextTurn(): IncidentDelivery[] {
    if (this.turnActive) return [];
    if (this.queue.length === 0) return [];
    const batch = [...this.queue].sort((a, b) => a.seq - b.seq);
    this.queue.length = 0;
    this.options.sinks.nextTurn(batch);
    return batch;
  }

  /** Recorded downgrades, newest last. Read by the panel and by SC-004's
   * accounting; never published back to the control plane (see `downgrade.ts`). */
  recordedDowngrades(): readonly DowngradeRecord[] {
    return this.downgrades;
  }

  /** Still waiting for a turn boundary. */
  pending(): readonly IncidentDelivery[] {
    return this.queue;
  }

  get stats(): DeliveryStats {
    return {
      ...this.counters,
      downgraded: this.downgrades.length,
      turnActive: this.turnActive,
      pending: this.queue.length,
    };
  }
}
