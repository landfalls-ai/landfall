import { Injectable, Logger } from '@nestjs/common';
import type { TimelineEvent } from '@landfall/contracts';
import type { Namespace, Server } from 'socket.io';

/** The room key for an incident: `tenant:<tenantId>:incident:<incidentId>`. */
export function incidentRoom(tenantId: string, incidentId: string): string {
  return `tenant:${tenantId}:incident:${incidentId}`;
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

  /** Called by the gateway once its Socket.IO (namespace) server is ready. */
  bind(server: Server | Namespace): void {
    this.server = server;
  }

  /**
   * Best-effort broadcast of a newly appended TimelineEvent to every subscriber
   * of the incident's room, on this and every other replica. A realtime failure
   * (server not yet bound, transport error) is swallowed and logged: it must
   * never fail the HTTP append that triggered it.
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
        .emit('incident.event', event);
    } catch (error) {
      this.logger.warn(
        `Failed to publish incident.event for ${incidentId}: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
    }
  }
}
