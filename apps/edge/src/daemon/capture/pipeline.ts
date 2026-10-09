// pipeline.ts — classify → redact → gate → spool (Landfall Edge T065; FR-008,
// FR-009, FR-011, FR-013).
//
// THE WHOLE PATH IN ONE PLACE, because the ORDER is the design and a path
// spread across four call sites is an order nobody can check:
//
//   1. CLASSIFY (`classify.ts`) — data minimization, the primary FR-009 control.
//      A raw tool payload never becomes a transmittable string.
//   2. RETAIN RAW, LOCALLY (`mirror/store.ts`) — encrypted, on this machine, for
//      FR-014's 7-day window, never transmitted by default. This is the ONE
//      place raw content is allowed to exist.
//   3. SUMMARIZE (`summarize.ts`) — redact at full length, then cap on a
//      marker-safe boundary (T075).
//   4. REDACT + ASSERT (`libs/edge-redaction`'s `serializeCapture`) — THE
//      chokepoint. Redact → serialize → assert → throw.
//   5. THE MEANINGFULNESS GATE (`meaningfulness.ts`) — FR-009's settled drop
//      rule, immediately after redaction and BEFORE the spool enqueue.
//   6. SPOOL (`spool/spool.ts`) — durable, append-only, fsync'd, bounded, and
//      it REFUSES rather than drops.
//
// ⚠️ CAPTURE NEVER BLOCKS THE INVESTIGATOR (FR-013). {@link CapturePipeline.offer}
// returns immediately after putting the event on a BOUNDED in-memory channel;
// every step above runs on a later tick. When the channel is full the CAPTURE is
// dropped — never the turn — and the drop is COUNTED and surfaced, because a
// capture pipeline silently falling behind and a capture pipeline that is not
// running look identical from the outside.
//
// ⚠️ AND IT NEVER THROWS AT THE TAP. A hook adapter calls `offer()` from inside
// the investigator's harness event loop. An exception escaping there is FR-013's
// failure in its purest form: Landfall breaking the tool the investigator is
// using to fix the outage. Every failure below is caught, counted and reported.
import { randomUUID } from 'node:crypto';

import { CapturedActivitySchema, entityHintPattern, type CapturedActivity } from '@landfall/contracts';
import { EdgeRedactionViolation, serializeCapture } from '@landfall/edge-redaction';

import { classifyActivity, type HarnessEvent } from './classify';
import { judgeMeaningfulness, MEANINGFULNESS_RULE } from './meaningfulness';
import { summarizeActivity } from './summarize';
import { SpoolFullError, type Spool } from '../spool/spool';
import type { MirrorStore } from '../mirror/store';

/**
 * The bounded in-memory channel's depth.
 *
 * Small on purpose. This is a BACKPRESSURE valve, not a queue: durability lives
 * in the spool one step later, and anything sitting here has not been fsync'd,
 * so a deep channel is just a larger window in which a crash loses work while
 * *feeling* safer. 256 absorbs a burst of tool calls inside one agent turn and
 * refuses to absorb a pathological loop.
 */
export const CAPTURE_CHANNEL_DEPTH = 256;

/** What the daemon's `status` verb reports, and what the panel renders. Every
 * number here exists because something it counts must not be able to happen
 * silently. */
export interface CaptureCounters {
  /** Events accepted at the tap. */
  offered: number;
  /** Entries that reached the outbound spool. */
  spooled: number;
  /** FR-009's settled drop rule fired: redaction left nothing meaningful. */
  droppedOverRedacted: number;
  /** FR-013: the channel was full and capture was dropped rather than the turn. */
  droppedForBackpressure: number;
  /** The spool refused at one of its bounds (SC-011's honest limit). */
  refusedSpoolFull: number;
  /** `serializeCapture()` refused a payload outright — a detector missed and the
   * chokepoint's assertion caught it. Never zero-by-assumption: if this moves,
   * something is producing payloads the redactors cannot clean. */
  refusedRedactionViolation: number;
  /** Anything else that went wrong on the capture path. Counted rather than
   * thrown, per this file's header. */
  errors: number;
  /** The rule id the drop gate is currently running, so a reader can tell WHICH
   * threshold produced `droppedOverRedacted`. */
  meaningfulnessRuleId: string;
}

/** What one drop looked like, for the panel's "N entries were dropped" detail.
 * Deliberately carries no text — a drop record that quoted the entry would
 * re-publish the thing the gate just refused to publish. */
export interface CaptureDropRecord {
  captureId: string;
  at: string;
  ruleId: string;
  condition: string;
  survivingChars: number;
  redactedFraction: number;
}

export interface CapturePipelineOptions {
  store: MirrorStore;
  spool: Spool;
  /** Which incident this capture belongs to. A function rather than a value:
   * the daemon starts before any incident exists (FR-042), so capture must be
   * able to run and honestly drop until a room is joined. */
  incidentId: () => string | undefined;
  now?: () => Date;
  log?: (message: string, error?: unknown) => void;
  channelDepth?: number;
  /** Called after each drain, so the publisher can wake without polling. */
  onSpooled?: (incidentId: string) => void;
}

export class CapturePipeline {
  private readonly queue: HarnessEvent[] = [];
  private draining = false;
  private readonly depth: number;
  private readonly now: () => Date;
  private readonly drops: CaptureDropRecord[] = [];

  private counters: CaptureCounters = {
    offered: 0,
    spooled: 0,
    droppedOverRedacted: 0,
    droppedForBackpressure: 0,
    refusedSpoolFull: 0,
    refusedRedactionViolation: 0,
    errors: 0,
    meaningfulnessRuleId: MEANINGFULNESS_RULE.id,
  };

  constructor(private readonly options: CapturePipelineOptions) {
    this.depth = options.channelDepth ?? CAPTURE_CHANNEL_DEPTH;
    this.now = options.now ?? (() => new Date());
  }

  get stats(): CaptureCounters {
    return { ...this.counters };
  }

  /** The most recent over-redaction drops, newest last. Bounded so a pathological
   * run cannot grow the daemon's heap through its own diagnostics. */
  get recentDrops(): readonly CaptureDropRecord[] {
    return this.drops;
  }

  /**
   * THE TAP. Synchronous, non-throwing, bounded.
   *
   * Returns whether the event was accepted onto the channel — `false` means it
   * was dropped for backpressure and counted, which is FR-013's required
   * behaviour and not an error the caller should retry.
   */
  offer(event: HarnessEvent): boolean {
    this.counters.offered += 1;
    if (this.queue.length >= this.depth) {
      this.counters.droppedForBackpressure += 1;
      return false;
    }
    this.queue.push(event);
    // Scheduled, never awaited: the caller is inside the investigator's harness
    // event loop and gets its thread back on this line.
    queueMicrotask(() => {
      void this.drain();
    });
    return true;
  }

  /**
   * Process everything currently queued.
   *
   * Exposed (rather than private) so a test can drive it deterministically
   * instead of racing a microtask, and so the daemon can flush before shutdown.
   */
  async drain(): Promise<void> {
    if (this.draining) return;
    this.draining = true;
    try {
      while (this.queue.length > 0) {
        const event = this.queue.shift()!;
        try {
          this.process(event);
        } catch (error) {
          // Nothing on this path may escape. See the header.
          this.counters.errors += 1;
          this.options.log?.('capture: entry failed', error);
        }
        // Yield between entries so a long burst cannot starve the daemon's
        // socket server — the panel must stay answerable while capture runs.
        await Promise.resolve();
      }
    } finally {
      this.draining = false;
    }
  }

  /** One event, all six steps. */
  private process(event: HarnessEvent): void {
    const incidentId = this.options.incidentId();
    if (!incidentId) {
      // Not attached to a room. Not an error and not a drop worth alarming
      // about: the daemon runs before any incident exists, which is FR-042's
      // entire point.
      return;
    }

    const captureId = randomUUID();
    const at = this.now().toISOString();

    // (1) classify + minimize.
    const classified = classifyActivity(event, this.now);

    // (2) retain the RAW event locally, encrypted, for FR-014's window. Before
    // the outbound path, so a crash between here and the spool loses the
    // publication and not the evidence.
    this.options.store.putCapture({
      id: captureId,
      incidentId,
      kind: classified.kind,
      createdAt: at,
      redactionCount: 0,
      payload: event as unknown as Record<string, unknown>,
    });

    // (3) summarize — redact at full length, then cap safely (T075).
    const summary = summarizeActivity({
      classified,
      ...(event.output !== undefined ? { outputBytes: Buffer.byteLength(event.output) } : {}),
    });

    const draft: CapturedActivity = {
      captureId,
      kind: classified.kind,
      summary,
      entityHints: classified.entityHints,
      observedAt: classified.observedAt,
      redactionCount: 0,
      redacted: false,
      idempotencyKey: captureId,
    };

    // (4) THE chokepoint. Redact → serialize → assert → throw.
    let serialized: string;
    let redactionCount: number;
    let redacted: boolean;
    try {
      const result = serializeCapture(draft);
      serialized = result.serialized;
      redactionCount = result.redaction.redactionCount;
      redacted = result.redaction.redacted;
    } catch (error) {
      if (error instanceof EdgeRedactionViolation) {
        // A detector missed and the assertion caught it. The entry does NOT
        // publish, and the message carries the CLASS of the violation and never
        // a sample — see `EdgeRedactionViolation`'s own header.
        this.counters.refusedRedactionViolation += 1;
        this.options.log?.(`capture: refused an entry — ${error.message}`);
        return;
      }
      throw error;
    }

    const body = JSON.parse(serialized) as CapturedActivity;
    body.redactionCount = redactionCount;
    body.redacted = redacted;

    // ⚠️ A REDACTED ENTITY HINT IS NO LONGER AN ENTITY HINT, AND KEEPING ONE
    // FAILS THE SCHEMA. Found by T058's corpus rather than reasoned about: a
    // `resource` of `postgres://user:pw@host/db` matches `entityHintPattern`
    // exactly (every character in it is allowed), so it becomes a hint — and
    // then redaction rewrites it to `postgres://user:[redacted]@host/db`, whose
    // brackets the pattern does NOT admit. The entry then failed
    // `CapturedActivitySchema` and was dropped as an "error", which is the worst
    // available outcome: a correct redaction silently costing the investigator
    // the whole entry, counted under a name that suggests a bug elsewhere.
    //
    // Dropping the HINT rather than the ENTRY is the right trade. A hint whose
    // value was removed points at nothing — it cannot be searched for, grouped
    // by, or clicked — while the summary still says what was investigated. The
    // hints are an index, not the content.
    body.entityHints = body.entityHints.filter((hint) => entityHintPattern.test(hint));

    // (5) THE MEANINGFULNESS GATE — after redaction, before the enqueue.
    const verdict = judgeMeaningfulness(body.summary);
    if (!verdict.meaningful) {
      this.counters.droppedOverRedacted += 1;
      this.recordDrop({
        captureId,
        at,
        ruleId: verdict.ruleId,
        condition: verdict.condition,
        survivingChars: verdict.survivingChars,
        redactedFraction: verdict.redactedFraction,
      });
      this.options.log?.(
        `capture: dropped an over-redacted entry (${verdict.condition}, rule ${verdict.ruleId}); ` +
          'the raw entry is retained locally for its FR-014 window',
      );
      // ⚠️ NO STUB IS EMITTED. That is the decision, not an omission.
      return;
    }

    // Validate against the SAME schema the server validates with, here rather
    // than at the wire boundary: an entry that would be a 400 should never have
    // been durably queued, and finding out at drain time means finding out
    // during the partition it was queued for.
    const parsed = CapturedActivitySchema.safeParse(body);
    if (!parsed.success) {
      this.counters.errors += 1;
      // The ISSUE PATHS only. `zod`'s formatted error echoes the offending
      // VALUE, which on this path is a payload we have just decided not to
      // publish.
      this.options.log?.(
        `capture: entry failed its own schema at ${parsed.error.issues
          .map((i) => i.path.join('.'))
          .join(', ')}`,
      );
      return;
    }

    // Record what redaction actually did, on the retained raw row too, so the
    // local store can answer "how much was removed from this entry" without the
    // outbound copy.
    if (redactionCount > 0) {
      this.options.store.putCapture({
        id: captureId,
        incidentId,
        kind: classified.kind,
        createdAt: at,
        redactionCount,
        payload: event as unknown as Record<string, unknown>,
      });
    }

    // (6) spool. Refuses rather than drops.
    //
    // ⚠️ WHAT IS SPOOLED IS THE WIRE BODY, NOT THE `CapturedActivity`, and the
    // one difference is load-bearing: the schema's `kind` (what sort of
    // investigation step this was) is renamed to `captureKind`, because
    // `EdgeController.contribute` destructures `kind` out of the body as the
    // CONTRIBUTION kind. Leaving both spelled `kind` would have meant the
    // controller ate one of them and every capture landed on the timeline
    // claiming its investigation kind was "capture".
    try {
      this.options.spool.accept({
        incidentId,
        kind: 'capture',
        id: captureId,
        idempotencyKey: parsed.data.idempotencyKey,
        body: {
          kind: 'capture',
          captureId: parsed.data.captureId,
          captureKind: parsed.data.kind,
          summary: parsed.data.summary,
          entityHints: parsed.data.entityHints,
          observedAt: parsed.data.observedAt,
          redacted: parsed.data.redacted,
          redactionCount: parsed.data.redactionCount,
        },
      });
      this.counters.spooled += 1;
      this.options.onSpooled?.(incidentId);
    } catch (error) {
      if (error instanceof SpoolFullError) {
        this.counters.refusedSpoolFull += 1;
        this.options.log?.(`capture: ${error.message}`);
        return;
      }
      throw error;
    }
  }

  /** Bounded diagnostics: the newest 100 drops. Older ones are still counted;
   * only their detail is forgotten. */
  private recordDrop(record: CaptureDropRecord): void {
    this.drops.push(record);
    if (this.drops.length > 100) this.drops.shift();
  }
}
