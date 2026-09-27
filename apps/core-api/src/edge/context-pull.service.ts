// context-pull.service.ts — records that an AGENT received a changed main
// context (Main-Context Governance, FR-014; research.md R4; data-model.md §3).
//
// Nothing recorded a read of context before this existed, by design: every
// read path appended nothing, the global audit interceptor skips GETs, and the
// only read record anywhere was the hosted connector's audit row. FR-014 needs
// a durable, replayable answer to "does this member have the current picture",
// and both the live governance view and the post-incident record are folds
// over the timeline — so the pull is a timeline event, `governance.pulled`,
// never an audit row and never a counter.
//
// ── What a pull IS, and what it is not ──────────────────────────────────────
//
//   • A pull is appended ONLY when the main context has CHANGED since this
//     agent's last recorded pull. Agents poll the delta every turn; a row per
//     poll would be a metronome, not a record. The dedupe folds the last
//     `governance.pulled` for the (humanActorId, agentInstanceId) pair and
//     `lastMainContextChangeSeq` — the cheap fold `@landfall/vetting` exports
//     for exactly this — over the timeline the read already loaded.
//   • The idempotency key `pull:<agentInstanceId>:<lastTransitionSeq>` makes it
//     exactly-once per transition even under concurrent reads: two deltas
//     racing after one admission produce one row, and the driver's replay path
//     hands the second caller the first's seq.
//   • The row actor is the HUMAN (`actorType: 'human'`, `actorId:
//     humanActorId`) — the only shape the context driver writes — and the
//     agent identity lives in the payload (`kind: 'agent'`, `agentInstanceId`),
//     exactly like every `edge.*` contribution. `foldRoster` skips
//     `payload.kind === 'agent'`, so a pull never refreshes its owner's
//     presence lease (joined-humans.spec.ts asserts it).
//   • A read without a verified agent grant is a HUMAN read and records
//     nothing. This service refuses a non-agent actor outright rather than
//     guessing: `resolveAgentActor` forces `kind: 'agent'` on a verified grant,
//     so anything else reaching here is a caller bug, not a human to attribute.
//   • Recording is best-effort FROM THE READ'S POINT OF VIEW. A failure here
//     costs a missing roster row; failing the read would cost the agent its
//     context. Every failure is caught, logged at warn, and returned as
//     `{ recorded: false }`.
//
// `CONTEXT_DRIVER` is injected directly because `EdgeService.append` is
// private (edge.service.ts) — same driver, same idempotency table, same
// transaction discipline (postgres-context-driver.ts).
import { Inject, Injectable, Logger } from '@nestjs/common';
import {
  EDGE_COMPANION_CLIENT,
  GOVERNANCE_EVENT_TYPES,
  LANDFALL_CLIENT_HEADER,
  type ContextPulledPayload,
  type PullChannel,
  type PullRoute,
} from '@landfall/contracts';
import type { ActorRef } from '@landfall/edge-consolidation';
import type { ContextDriver, ContextScope } from '@landfall/cxi';
import { setActiveSpanAttribute, withSpan } from '@landfall/observability';
import { lastMainContextChangeSeq, type VettingEvent } from '@landfall/vetting';
import { CONTEXT_DRIVER } from './context-driver.token';
import { errorMessage } from '../common/error-message';

/** The span every pull-recording attempt runs under (T014b). */
export const PULL_RECORD_SPAN = 'governance.pull.record';

/** A timeline row as every read path already has it in hand — the minimal
 * shape the dedupe fold needs. Structural on purpose: `FrameEvent`,
 * `TimelineEvent` and `DriverEvent` all satisfy it without a cast. */
export interface PullTimelineRow {
  seq?: number;
  type?: string;
  payload?: Record<string, unknown>;
}

export interface RecordPullInput {
  tenantId: string;
  incidentId: string;
  /** MUST be a verified agent grant (`EdgeService.resolveAgentActor`). */
  actor: ActorRef;
  route: PullRoute;
  /** The head seq the read served — what the agent now HAS. */
  headSeq: number;
  channel: PullChannel;
  /** The RAW timeline the read loaded — not the agent-visible projection,
   * which drops `governance.pulled` rows (FR-018) and so cannot carry the
   * pair's last pull. */
  timeline: readonly PullTimelineRow[];
  /** The tenant's ENFORCING gate (`EffectiveGate.gateEnabled`), resolved by
   * the caller — every read path already has it, so this service does not
   * re-resolve the slug. Gate off means a staged claim is itself a change. */
  gateEnabled: boolean;
  /** Injected clock for tests; defaults to now. */
  nowIso?: string;
}

export interface RecordPullResult {
  recorded: boolean;
  /** The seq the row landed at (or was replayed to) when `recorded`. */
  seq?: number;
  /** `true` when the fold found nothing changed since the pair's last pull. */
  deduped?: true;
  /** Why nothing was recorded, when nothing was. */
  reason?: 'deduped' | 'not-an-agent' | 'no-head' | 'append-failed';
}

/** The channel a request declares — LABELING ONLY (contracts/governance-view.md).
 * The header grants nothing, changes no tally and feeds no guard, which is why
 * a client-asserted value is acceptable here and not for a vote's `castVia`. */
export function channelFromHeaders(headers: Record<string, string | string[] | undefined> | undefined): PullChannel {
  const raw = headers?.[LANDFALL_CLIENT_HEADER];
  const value = Array.isArray(raw) ? raw[0] : raw;
  return typeof value === 'string' && value.trim().toLowerCase() === EDGE_COMPANION_CLIENT ? 'edge-companion' : 'agent-session';
}

interface LastPull {
  seq: number;
  throughSeq: number;
}

/** The pair's most recent recorded pull, by seq — exported for the unit spec. */
export function lastPullFor(timeline: readonly PullTimelineRow[], humanActorId: string, agentInstanceId: string): LastPull | undefined {
  let best: LastPull | undefined;
  for (const row of timeline) {
    if (row.type !== GOVERNANCE_EVENT_TYPES.pulled) continue;
    const p = row.payload ?? {};
    if (p['humanActorId'] !== humanActorId || p['agentInstanceId'] !== agentInstanceId) continue;
    const seq = typeof row.seq === 'number' ? row.seq : -1;
    const throughSeq = typeof p['throughSeq'] === 'number' && Number.isFinite(p['throughSeq']) ? (p['throughSeq'] as number) : 0;
    if (!best || seq > best.seq) best = { seq, throughSeq };
  }
  return best;
}

@Injectable()
export class ContextPullService {
  private readonly logger = new Logger(ContextPullService.name);

  constructor(@Inject(CONTEXT_DRIVER) private readonly contextDriver: ContextDriver) {}

  /**
   * Record a pull if — and only if — the main context has changed since this
   * agent's last recorded pull. Never throws: a read must never fail because
   * its bookkeeping did.
   */
  async record(input: RecordPullInput): Promise<RecordPullResult> {
    try {
      return await withSpan(
        PULL_RECORD_SPAN,
        () => this.recordImpl(input),
        { 'incident.id': input.incidentId, 'tenant.id': input.tenantId, 'governance.pull.route': input.route },
      );
    } catch (e) {
      // `withSpan` has already recorded the exception on the span; here we
      // only make sure it stays out of the read's response.
      this.logger.warn(
        `governance.pull.record failed incident=${input.incidentId} route=${input.route}: ${errorMessage(e)}`,
      );
      return { recorded: false, reason: 'append-failed' };
    }
  }

  private async recordImpl(input: RecordPullInput): Promise<RecordPullResult> {
    const { actor } = input;
    if (actor.kind !== 'agent' || !actor.agentInstanceId || !actor.humanActorId) {
      // Not a hole to paper over with a guess: FR-014 forbids counting a web
      // view as a pull, and a non-agent actor here IS a human read.
      setActiveSpanAttribute('governance.pull.outcome', 'refused');
      return { recorded: false, reason: 'not-an-agent' };
    }
    if (!Number.isFinite(input.headSeq) || input.headSeq < 0) {
      // An empty timeline has no head to have "received". Nothing to record.
      setActiveSpanAttribute('governance.pull.outcome', 'no-head');
      return { recorded: false, reason: 'no-head' };
    }

    const lastTransitionSeq = lastMainContextChangeSeq(input.timeline as unknown as readonly VettingEvent[], {
      gateEnabled: input.gateEnabled,
    });
    const last = lastPullFor(input.timeline, actor.humanActorId, actor.agentInstanceId);
    if (last && lastTransitionSeq <= last.throughSeq) {
      setActiveSpanAttribute('governance.pull.outcome', 'deduped');
      return { recorded: false, deduped: true, reason: 'deduped' };
    }

    const payload: ContextPulledPayload = {
      humanActorId: actor.humanActorId,
      agentInstanceId: actor.agentInstanceId,
      ...(actor.displayName ? { displayName: actor.displayName } : {}),
      ...(actor.edgeAgentLabel ? { edgeAgentLabel: actor.edgeAgentLabel } : {}),
      kind: 'agent',
      channel: input.channel,
      route: input.route,
      throughSeq: input.headSeq,
      at: input.nowIso ?? new Date().toISOString(),
    };
    const scope: ContextScope = { tenantId: input.tenantId, incidentId: input.incidentId };
    // Exactly-once per transition: two reads racing after the same change
    // build the same key, and the driver replays the first row's seq to the
    // second caller instead of writing a second row.
    const idempotencyKey = `pull:${actor.agentInstanceId}:${lastTransitionSeq}`;
    const result = await this.contextDriver.append(
      scope,
      { type: GOVERNANCE_EVENT_TYPES.pulled, payload: payload as unknown as Record<string, unknown>, actorId: actor.humanActorId },
      idempotencyKey,
    );
    setActiveSpanAttribute('governance.pull.outcome', 'appended');
    setActiveSpanAttribute('governance.pull.seq', String(result.seq));
    return { recorded: true, seq: result.seq };
  }
}
