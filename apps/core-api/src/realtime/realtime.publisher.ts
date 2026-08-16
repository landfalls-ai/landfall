import { Injectable, Logger } from '@nestjs/common';
import type { TimelineEvent } from '@landfall/contracts';
import type { VoicePartial } from '@landfall/voice';
import type { FrameParticipant } from '@landfall/context-frame';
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
