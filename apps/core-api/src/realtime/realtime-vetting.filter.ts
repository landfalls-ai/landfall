// realtime-vetting.filter.ts — THE FIX for the gap `context-filter.ts:20`
// names (Landfall Edge T033; `contracts/control-plane.md` §4.1; Principle II).
//
// `apps/core-api/src/vetting/context-filter.ts` states the rule for this
// codebase in one line:
//
//     const rows = agentVisible(timeline, viewer, opts);
//
// "any new place that assembles context for an agent MUST call it": bookkeeping
// dropped first, then quarantine, then admission, so admission can never weaken
// quarantine. The production call sites honour it — `incidents.controller.ts`,
// `edge/room-state.port.ts`, `diagnosis/diagnosis.service.ts`,
// `diagnosis/chat-reaction.service.ts`, `edge/edge-routing.service.ts` — and
// `realtime/` honoured it NOWHERE: the gateway replayed a bare `getTimeline` on
// resync and the publisher broadcast the raw `TimelineEvent`.
//
// ⚠️ THAT WAS BENIGN ONLY BECAUSE THE SOLE WS CONSUMER WAS A BROWSER. `apps/web`
// filters client-side (`ChatStream.tsx:192`), so nothing rendered what the
// server over-sent. An Edge local mirror fed by push has no such backstop: it is
// precisely "a new place that assembles context for an agent", and the content
// lands on a responder's laptop and in an agent's context window. Shipping Edge
// on the unfixed gateway would have been the leak.
//
// THE FILTER IS APPLIED TO EDGE-SCOPED SOCKETS ONLY, and that is a REUSED
// decision rather than a new one. `incidents.controller.ts`'s `visibleTo()`
// filters `if (!user?.edge) return events;` for a stated reason: the war-room UI
// renders the quarantine badges and needs the rows to render them on. Filtering
// a browser's stream would break that, and `contracts/control-plane.md` §5
// separately requires `apps/web` need no change at all. So the raw broadcast
// stays exactly as it was, and edge sockets get a filtered stream on their own
// room.
import { Injectable, Logger } from '@nestjs/common';
import type { TimelineEvent } from '@landfall/contracts';
import { CLAIM_EVENT_TYPES, VETTING_EVENT_TYPES } from '@landfall/vetting';

import { IncidentsService } from '../incidents/incidents.service';
import { AdmissionGateService } from '../vetting/admission-gate.service';
import {
  BOOKKEEPING_TYPES,
  agentVisible,
  type SeqRow,
  type ViewerRef,
} from '../vetting/context-filter';
import { RealtimePublisher, type EdgeVisibility } from './realtime.publisher';
import { errorMessage } from '../common/error-message';

/**
 * Event types that either filter could act on.
 *
 * Derived from `libs/vetting`'s own exported vocabularies, never transcribed —
 * a hand-copied list is a list that goes stale the first time a claim event is
 * added, and going stale here means silently pushing an unadmitted claim.
 */
const FILTERABLE_TYPES: ReadonlySet<string> = new Set<string>([
  ...Object.values(CLAIM_EVENT_TYPES),
  ...Object.values(VETTING_EVENT_TYPES),
  // Feature 20260904-095747 (D1): an edge agent's finding / hypothesis can be
  // a gated source of a staged claim; it is pushed only once `agentVisible`
  // lets it through (an admitted claim cites it), never on its own append.
  'edge.finding',
  // …and the codeFinding widget pair a finding's snippet produces is gated
  // WITH it (`gatedSourceSeq`, edge.service.ts): the snippet must not reach
  // another agent's socket before the finding itself does.
  'agent.widget.requested',
  'agent.widget.executed',
  'edge.hypothesis',
]);

@Injectable()
export class RealtimeVettingFilter implements EdgeVisibility {
  private readonly logger = new Logger(RealtimeVettingFilter.name);

  constructor(
    private readonly incidents: IncidentsService,
    private readonly gate: AdmissionGateService,
    publisher: RealtimePublisher,
  ) {
    // The publisher stays a DEPENDENCY-FREE LEAF (its own header explains why:
    // it is shared by the gateway and the incidents service and must not create
    // a cycle). So the filter binds itself INTO the publisher, exactly as the
    // gateway already binds the Socket.IO server in — one established pattern,
    // not two.
    publisher.bindEdgeVisibility(this);
  }

  /**
   * Is this just-committed event visible to an edge-scoped subscriber?
   *
   * FAST PATH, AND IT IS SOUND RATHER THAN CONVENIENT. An event that has just
   * been appended cannot already be quarantined — `projectVetting` quarantines
   * the seq a `context.flagged`/`context.quarantined` event POINTS AT, which is
   * always an earlier one, and the claim rows it drops with a quarantined claim
   * are claim events. `admittedOnly` withholds a claim, a gated source row,
   * and a claim or vetting row ABOUT a withheld one (2026-09-29: a contest's
   * reason on a teammate's staged claim is exactly as private as the claim),
   * and every one of those types is in `FILTERABLE_TYPES`. So an event outside
   * both of `libs/vetting`'s event vocabularies and the gated types cannot be
   * withheld by either filter at publish time, and loading the timeline to
   * discover that would put a full-timeline read on every append.
   *
   * Anything inside those vocabularies takes the real path: load, filter,
   * decide.
   *
   * BOOKKEEPING IS DENIED BEFORE EITHER (shared-context governance, FR-018).
   * `governance.pulled` sits outside both vocabularies, so without this check
   * the fast path above would push every pull record straight to the
   * companion's live socket. Membership is decided by `type` alone, so the
   * deny-list keeps the cheap path cheap: no timeline load.
   */
  async isVisibleToEdge(
    tenantId: string,
    incidentId: string,
    event: TimelineEvent,
  ): Promise<boolean> {
    if (BOOKKEEPING_TYPES.has(String(event.type))) return false;
    if (!FILTERABLE_TYPES.has(String(event.type))) return true;
    try {
      const visible = await this.visibleSeqs(tenantId, incidentId);
      return visible.has(event.seq ?? -1);
    } catch (error) {
      // ⚠️ FAIL CLOSED. If the projection cannot be computed we do not know
      // whether this row is quarantined, and "we do not know" must mean "do not
      // push it to a responder's laptop". The row is not lost: the edge client's
      // own `resync` and its `context/delta` reads both apply the same filter,
      // so a withheld push is a delay, while a wrong push is a leak.
      this.logger.warn(
        `withholding ${String(event.type)} seq ${String(event.seq)} from edge subscribers of ` +
          `incident ${incidentId}: could not evaluate the vetting filter ` +
          `(${errorMessage(error)})`,
      );
      return false;
    }
  }

  /**
   * Filter a REPLAY for one viewer — the resync path (`realtime.gateway.ts`'s
   * `onResync`, which replayed a bare `getTimeline`).
   *
   * Per-viewer here, unlike the push path, because the gateway HAS the viewer:
   * an author's own staged claim survives for their own agent instance
   * (`admittedOnly`'s FR-015 ownership rule), and dropping it on replay would
   * hide someone's own work from their own agent.
   *
   * ⚠️ JUDGED OVER THE WHOLE TIMELINE, NOT THE SLICE (2026-09-29). `missed` is
   * only the rows after the client's `sinceSeq` (T037 pushed that bound into
   * SQL), and admission is a fold over the whole stream: a claim that
   * contradicts one admitted BEFORE `sinceSeq` must clear a raised bar, and a
   * fold over the slice alone never sees the earlier admission, so it read such
   * a claim as admitted and replayed its statement to every edge socket. The
   * decision is now made over the full timeline, exactly as
   * `incidents.controller.ts`'s `visibleTo()` does "before any sinceSeq
   * slice", and only rows of `missed` that pass it are returned. That costs an
   * edge resync one full-timeline read, the same read the push path already
   * makes per filterable append; members keep the SQL-bounded replay.
   */
  async filterReplayForViewer<T extends SeqRow>(
    slug: string,
    incidentId: string,
    missed: T[],
    viewer: ViewerRef,
  ): Promise<T[]> {
    if (missed.length === 0) return missed;
    const gate = await this.gate
      .effectiveGate(slug)
      .catch(() => ({ gateEnabled: false }) as { gateEnabled: boolean });
    const timeline = (await this.incidents.getTimeline(slug, incidentId)) as unknown as SeqRow[];
    // The SAME chokepoint, in the SAME order, as every call site that honours
    // the rule: bookkeeping, quarantine, admission.
    const visible = agentVisible(timeline, viewer, {
      ...('policy' in gate ? { policy: gate.policy } : {}),
      gateEnabled: gate.gateEnabled,
      ...('gateEnabledAt' in gate && gate.gateEnabledAt
        ? { gateEnabledAt: gate.gateEnabledAt }
        : {}),
      now: new Date().toISOString(),
    });
    // Keep the neutral `staged` marker the filter adds for the author's own
    // agent (FR-015), and nothing else from the second read.
    const stagedSeqs = new Set(visible.filter((row) => row.staged === true).map((row) => row.seq ?? -1));
    const visibleSeqs = new Set(visible.map((row) => row.seq ?? -1));
    return missed
      .filter((row) => visibleSeqs.has(row.seq ?? -1))
      .map((row) => (stagedSeqs.has(row.seq ?? -1) ? ({ ...row, staged: true as const } as T) : row));
  }

  /**
   * The seqs an OWNERLESS edge viewer may see.
   *
   * Ownerless deliberately: the push path has no per-socket viewer (it is a
   * room broadcast), so the safe reading is the one `admittedOnly` itself gives
   * an ownerless viewer — "admitted context only". The consequence is stated
   * rather than hidden: an author's own STAGED claim is not pushed to their own
   * agent, and arrives on the next `resync` or `context/delta` read, both of
   * which are per-viewer. Withholding slightly more on the broadcast is the
   * direction this filter is allowed to err in.
   */
  private async visibleSeqs(tenantId: string, incidentId: string): Promise<Set<number>> {
    const timeline = await this.incidents.getTimelineByTenant(tenantId, incidentId);
    const slug = await this.incidents.resolveSlugByTenantId(tenantId);
    const gate = await this.gate
      .effectiveGate(slug)
      .catch(() => ({ gateEnabled: false }) as { gateEnabled: boolean });
    const rows = agentVisible(timeline as unknown as SeqRow[], undefined, {
      ...('policy' in gate ? { policy: gate.policy } : {}),
      gateEnabled: gate.gateEnabled,
      ...('gateEnabledAt' in gate && gate.gateEnabledAt
        ? { gateEnabledAt: gate.gateEnabledAt }
        : {}),
      now: new Date().toISOString(),
    });
    return new Set(rows.map((row) => row.seq ?? -1));
  }
}
