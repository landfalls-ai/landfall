import { Injectable, Logger } from '@nestjs/common';
import type { IncidentDelivery, TimelineEvent } from '@landfall/contracts';
import type { VoicePartial } from '@landfall/voice';
import type { FrameParticipant } from '@landfall/context-frame';
import { voterKey, type ActorRef } from '@landfall/vetting';
import type { Namespace, Server } from 'socket.io';

/** The room key for an incident: `tenant:<tenantId>:incident:<incidentId>`. */
export function incidentRoom(tenantId: string, incidentId: string): string {
  return `tenant:${tenantId}:incident:${incidentId}`;
}

/**
 * The EDGE room: `tenant:<tenantId>:incident:<incidentId>:edge` (Landfall Edge
 * T033).
 *
 * Derived from {@link incidentRoom} rather than assembled separately, so the
 * tenant prefix that makes the key a tenant boundary is "constructed no other
 * way (GR-004)" for this room too.
 *
 * An edge-scoped socket joins BOTH rooms: this one, for a `incident.event`
 * stream that has passed the vetting filter, and the ordinary incident room for
 * the ephemeral channels (`voice.partial`, `presence.updated`) that carry no
 * timeline content and therefore nothing to filter. The raw `incident.event`
 * broadcast excludes this room — see {@link RealtimePublisher.publishIncidentEvent}.
 */
export function edgeIncidentRoom(tenantId: string, incidentId: string): string {
  return `${incidentRoom(tenantId, incidentId)}:edge`;
}

/**
 * The ADDRESSED room: `tenant:<tid>:incident:<iid>:participant:<voterKey>`
 * (Landfall Edge T090; `contracts/control-plane.md` §5, FR-015/FR-016/FR-018).
 *
 * Until this existed, EVERY `RealtimePublisher` method targeted
 * {@link incidentRoom} — there was no per-participant addressing in this
 * codebase at all, so "address interruptions to specific participants rather
 * than broadcasting them" had nowhere to land.
 *
 * ⚠️ `<voterKey>` IS DERIVED HERE, FROM AN `ActorRef`, AND NEVER TAKEN AS A
 * STRING. That is why this function's parameter is the actor rather than the
 * key: a `participantRoom(tenantId, incidentId, key)` signature is one where a
 * caller can pass a client-supplied value, and the contract's rule ("derived
 * server-side via `voterKey(actor)`, never from anything client-supplied") would
 * then be a convention instead of a property. Same reasoning as this file's
 * existing "constructed no other way (GR-004)" note on the tenant prefix, which
 * is also why this key is DERIVED FROM {@link incidentRoom} rather than
 * assembled separately — the tenant boundary is built once.
 *
 * ⚠️ AND A CLIENT-SIDE FILTER OVER THE BROADCAST IS NOT AN ACCEPTABLE
 * SUBSTITUTE. The interrupt budget must be spent ONCE, server-side, or six
 * laptops become six budgets and a restart silently resets one — the exact Edge
 * Case spec.md:219 names.
 */
export function participantRoom(tenantId: string, incidentId: string, actor: ActorRef): string {
  return `${incidentRoom(tenantId, incidentId)}:participant:${voterKey(actor)}`;
}

/**
 * The port the vetting filter binds itself into (T033).
 *
 * Declared here as an INTERFACE, and implemented in
 * `realtime-vetting.filter.ts`, so this provider stays the dependency-free leaf
 * its own header requires — the filter needs `IncidentsService` and
 * `AdmissionGateService`, and injecting either here would create exactly the
 * cycle the leaf exists to avoid.
 */
export interface EdgeVisibility {
  isVisibleToEdge(
    tenantId: string,
    incidentId: string,
    event: TimelineEvent,
  ): Promise<boolean>;
}

/**
 * The port the RELEVANCE ROUTER binds itself into (Landfall Edge T090/T091).
 *
 * Declared here as an interface and implemented in `edge/edge-routing.service.ts`
 * for the SAME reason {@link EdgeVisibility} is: this provider is a
 * dependency-free leaf shared by the gateway and the incidents service, and
 * injecting the router — which needs `IncidentsService`, `AdmissionGateService`
 * and `JoinedHumansService` — would create exactly the cycle the leaf exists to
 * avoid. One established pattern, not two.
 */
export interface AddressedRouter {
  routeAppended(tenantId: string, incidentId: string, event: TimelineEvent): Promise<void>;
}

/**
 * Bridges the domain layer to the realtime gateway (US8, T076).
 *
 * {@link RealtimeGateway} binds its Socket.IO server here on init; the incidents
 * service calls {@link publishIncidentEvent} after an append has committed. The
 * emit fans out across replicas through the Redis adapter, so subscribers on any
 * instance receive the event (FR-034).
 *
 * This provider has no injected dependencies — it is a leaf in the DI graph —
 * so it can be shared by both the gateway (which binds the server) and the
 * incidents service (which publishes) without creating a circular dependency.
 */
@Injectable()
export class RealtimePublisher {
  private readonly logger = new Logger(RealtimePublisher.name);
  private server?: Server | Namespace;
  private edgeVisibility?: EdgeVisibility;
  private addressedRouter?: AddressedRouter;
  /** Logged once, not per event: a missing filter is a deployment condition,
   * and a per-append warning would bury the incident it is warning about. */
  private warnedNoEdgeVisibility = false;

  /** Called by the gateway once its Socket.IO (namespace) server is ready. */
  bind(server: Server | Namespace): void {
    this.server = server;
  }

  /**
   * Called by {@link RealtimeVettingFilter} on construction — the SAME
   * bind-me-in pattern the gateway uses for the server, and for the same
   * reason: this provider must stay a dependency-free leaf.
   */
  bindEdgeVisibility(visibility: EdgeVisibility): void {
    this.edgeVisibility = visibility;
  }

  /**
   * Called by `EdgeRoutingService` on construction — the same bind-me-in pattern
   * again (T090).
   *
   * WITH NO ROUTER BOUND, NOTHING IS ADDRESSED. That is a degradation and not a
   * silent one: the room broadcast and the filtered edge stream both still run,
   * so every participant's mirror still fills; what is missing is the per-
   * participant TIERING, which means everything arrives at `available-on-read`.
   * Quieter than the truth, never louder — the same direction every other
   * fail-closed branch in this feature takes.
   */
  bindAddressedRouter(router: AddressedRouter): void {
    this.addressedRouter = router;
  }

  /**
   * Best-effort broadcast of a newly appended TimelineEvent to every subscriber
   * of the incident's room, on this and every other replica. A realtime failure
   * (server not yet bound, transport error) is swallowed and logged: it must
   * never fail the HTTP append that triggered it.
   *
   * ⚠️ TWO STREAMS SINCE LANDFALL EDGE T033, and the split is a SECURITY FIX.
   *
   *   • The raw broadcast to `incidentRoom`, byte-identical to before, EXCEPT
   *     that it now excludes the edge room. `apps/web` needs no change
   *     (`contracts/control-plane.md` §5) and keeps receiving quarantined rows
   *     because the war-room UI renders the quarantine badges and needs the
   *     rows to render them on — the same reasoning
   *     `incidents.controller.ts`'s `visibleTo()` already applies.
   *
   *   • A FILTERED stream to `edgeIncidentRoom`. `vetting/context-filter.ts:20`
   *     requires every place that assembles context for an agent to apply
   *     `admittedOnly(excludeQuarantined(...))`, and `realtime/` applied it
   *     nowhere. An Edge local mirror fed by this push IS such a place, so an
   *     unfiltered broadcast would put quarantined and non-admitted content on
   *     responder laptops and into agent context windows.
   *
   * FAILS CLOSED. With no visibility port bound, the edge room receives
   * NOTHING — a withheld push is a delay (the client's own `resync` and
   * `context/delta` reads apply the same filter), while a wrong push is a leak.
   */
  publishIncidentEvent(
    tenantId: string,
    incidentId: string,
    event: TimelineEvent,
  ): void {
    if (!this.server) {
      return;
    }
    try {
      this.server
        .to(incidentRoom(tenantId, incidentId))
        .except(edgeIncidentRoom(tenantId, incidentId))
        .emit('incident.event', event);
    } catch (error) {
      this.logger.warn(
        `Failed to publish incident.event for ${incidentId}: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
    }
    this.publishToEdge(tenantId, incidentId, event);
    this.routeAddressed(tenantId, incidentId, event);
  }

  /**
   * The per-participant half (T090). Asynchronous and fire-and-forget for the
   * same reason {@link publishToEdge} is: the append has already committed,
   * FR-013 forbids delaying the capture path, and an `await` here would put a
   * full timeline read and a routing pass in front of every HTTP append.
   *
   * A routing failure is swallowed and logged. The entry still reaches every
   * participant's mirror through the two broadcasts above; what is lost is its
   * tier, which degrades to `available-on-read` by absence.
   */
  private routeAddressed(tenantId: string, incidentId: string, event: TimelineEvent): void {
    const router = this.addressedRouter;
    if (!router) return;
    void router.routeAppended(tenantId, incidentId, event).catch((error: unknown) => {
      this.logger.warn(
        `Failed to route addressed delivery for ${incidentId} seq ${event.seq ?? -1}: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
    });
  }

  /**
   * The filtered half. Asynchronous and fire-and-forget on purpose: the append
   * has already committed, FR-013 forbids the capture path being delayed, and
   * an `await` here would put a timeline read in front of every HTTP append.
   */
  private publishToEdge(tenantId: string, incidentId: string, event: TimelineEvent): void {
    const visibility = this.edgeVisibility;
    if (!visibility) {
      if (!this.warnedNoEdgeVisibility) {
        this.warnedNoEdgeVisibility = true;
        this.logger.warn(
          'No edge visibility filter is bound; edge-scoped subscribers will receive no pushed ' +
            'timeline events and must reconcile through resync/context-delta. This is the ' +
            'fail-closed branch of the T033 vetting fix, not a silent degradation.',
        );
      }
      return;
    }
    void visibility
      .isVisibleToEdge(tenantId, incidentId, event)
      .then((visible) => {
        if (!visible || !this.server) return;
        this.server
          .to(edgeIncidentRoom(tenantId, incidentId))
          .emit('incident.event', event);
      })
      .catch((error: unknown) => {
        this.logger.warn(
          `Failed to publish filtered incident.event for ${incidentId}: ${
            error instanceof Error ? error.message : String(error)
          }`,
        );
      });
  }

  /**
   * Deliver ONE already-tiered, already-attributed update to ONE participant
   * (Landfall Edge T090; `contracts/control-plane.md` §5).
   *
   * ⚠️ THE EXISTING `incident.event` BROADCAST IS UNTOUCHED. This is an ADDITIVE
   * sibling channel on a narrower room key, which is what lets `apps/web` need
   * no change at all — the same compatibility promise §5 makes.
   *
   * ⚠️ `delivery` IS ALREADY DECIDED BY THE TIME IT ARRIVES HERE. The tier, the
   * fired rule and the attribution were computed by `EdgeRoutingService` against
   * the viewer's already-filtered timeline, and the budget was already spent
   * server-side. This method emits; it does not decide, and a caller assembling
   * this envelope from a raw `TimelineEvent` has skipped both the vetting filter
   * (§4.1) and the router.
   *
   * Best-effort and swallowed on failure, exactly like every other method here:
   * the append that caused it has already committed, and a realtime failure must
   * never fail it.
   */
  publishAddressedDelivery(
    tenantId: string,
    incidentId: string,
    actor: ActorRef,
    delivery: IncidentDelivery,
  ): void {
    if (!this.server) {
      return;
    }
    try {
      this.server
        .to(participantRoom(tenantId, incidentId, actor))
        .emit('incident.delivery', delivery);
    } catch (error) {
      this.logger.warn(
        `Failed to publish incident.delivery for ${incidentId} seq ${delivery.seq}: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
    }
  }

  /**
   * Best-effort broadcast of an EPHEMERAL streaming-transcription partial
   * (feature 048) into the incident's room — the SAME room key `publishIncidentEvent`
   * uses, constructed no other way (GR-004). Persisted NOWHERE: not
   * Postgres, not Redis, not the outbox, not a log line — a broadcast
   * failure is swallowed exactly like `publishIncidentEvent`'s, and must
   * never fail the request that produced the partial (FR-018).
   *
   * The failure log below deliberately logs only `utteranceId`/`revision` —
   * NEVER `partial.text` — because the text is live, unpersisted speech (a
   * PII surface) and a log line would be a durable copy of something this
   * feature promises never to durably record.
   */
  publishVoicePartial(tenantId: string, incidentId: string, partial: VoicePartial & { engine: string }): void {
    if (!this.server) {
      return;
    }
    try {
      this.server
        .to(incidentRoom(tenantId, incidentId))
        .emit('voice.partial', { incidentId, ...partial });
    } catch (error) {
      this.logger.warn(
        `Failed to publish voice.partial for incident ${incidentId} utterance ${partial.utteranceId} rev ${partial.revision}: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
    }
  }

  /**
   * Best-effort broadcast of a LIVE presence change (feature 116, US3,
   * research.md D4) — a structural copy of {@link publishVoicePartial}: same
   * room key, same "not bound yet" no-op, same swallowed-and-logged failure.
   * Persisted NOWHERE — presence is ephemeral by design (Principle IV: it was
   * never durable truth, and treating it as such was the bug this feature
   * fixes). A client that receives this should refetch/invalidate its presence
   * query rather than trust the payload as authoritative (`apps/web`'s
   * `useLiveRoom.ts` does exactly that).
   */
  publishPresenceUpdated(tenantId: string, incidentId: string, participants: FrameParticipant[]): void {
    if (!this.server) {
      return;
    }
    try {
      this.server
        .to(incidentRoom(tenantId, incidentId))
        .emit('presence.updated', { incidentId, participants });
    } catch (error) {
      this.logger.warn(
        `Failed to publish presence.updated for incident ${incidentId}: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
    }
  }
}
