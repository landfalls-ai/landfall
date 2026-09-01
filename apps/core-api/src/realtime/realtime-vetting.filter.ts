// realtime-vetting.filter.ts — THE FIX for the gap `context-filter.ts:20`
// names (Landfall Edge T033; `contracts/control-plane.md` §4.1; Principle II).
//
// `apps/core-api/src/vetting/context-filter.ts:20` states the rule for this
// codebase in one line:
//
//     const rows = admittedOnly(excludeQuarantined(timeline), viewer, opts);
//
// "any new place that assembles context for an agent MUST call it", quarantine
// FIRST so admission can never weaken it. Exactly four production call sites
// honour it — `incidents.controller.ts:170`, `edge/room-state.port.ts:251`,
// `diagnosis/diagnosis.service.ts:181`, `diagnosis/chat-reaction.service.ts:250`
// — and `realtime/` honoured it NOWHERE: the gateway replayed a bare
// `getTimeline` on resync and the publisher broadcast the raw `TimelineEvent`.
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
  admittedOnly,
  excludeQuarantined,
  type SeqRow,
  type ViewerRef,
} from '../vetting/context-filter';
import { RealtimePublisher, type EdgeVisibility } from './realtime.publisher';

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
   * always an earlier one. And `admittedOnly` only ever withholds a row that IS
   * a claim (`projection.claims` is its whole working set; every other row is
   * pushed through untouched). So an event outside both of `libs/vetting`'s
   * event vocabularies cannot be withheld by either filter at publish time, and
   * loading the timeline to discover that would put a full-timeline read on
   * every append.
   *
   * Anything inside those vocabularies takes the real path: load, filter,
   * decide.
   */
  async isVisibleToEdge(
    tenantId: string,
    incidentId: string,
    event: TimelineEvent,
  ): Promise<boolean> {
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
          `(${error instanceof Error ? error.message : String(error)})`,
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
   */
  async filterReplayForViewer<T extends SeqRow>(
    slug: string,
    events: T[],
    viewer: ViewerRef,
  ): Promise<T[]> {
    const gate = await this.gate
      .effectiveGate(slug)
      .catch(() => ({ gateEnabled: false }) as { gateEnabled: boolean });
    // The SAME one-expression composition, in the SAME order, as the four call
    // sites that already honour the rule. Quarantine first.
    const quarantineFiltered = excludeQuarantined(events);
    return admittedOnly(quarantineFiltered, viewer, {
      ...('policy' in gate ? { policy: gate.policy } : {}),
      gateEnabled: gate.gateEnabled,
      ...('gateEnabledAt' in gate && gate.gateEnabledAt
        ? { gateEnabledAt: gate.gateEnabledAt }
        : {}),
      now: new Date().toISOString(),
    }) as unknown as T[];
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
    const quarantineFiltered = excludeQuarantined(timeline as unknown as SeqRow[]);
    const rows = admittedOnly(quarantineFiltered, undefined, {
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
