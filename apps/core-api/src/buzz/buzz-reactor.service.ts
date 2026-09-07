// buzz-reactor.service.ts — turns incident facts into Buzz posts (feature
// 20260905-104436-buzz-acp-integration, research.md R4, T049).
//
// Subscribes to the same incident-event subject `ChannelMirrorService` does and
// reacts to a FIXED allow-list of event types — verified against their emitters
// in research.md R4, which is why `incident.status.changed`, `incident.resolved`
// and `incident.closed` are NOT here: nothing appends them. Its own outputs
// (`comms.message.*`, `buzz.post.*`) are absent from the list, so it cannot loop.
//
// SAFETY (Principle V, FR-015, FR-026):
//  • Only ADMITTED claims are posted. `claim.admitted` carries no text, so the
//    statement is joined from the `claim.staged` event at `claimSeq`; raw
//    `agent.finding` / `edge.finding` are pre-admission and never bridged.
//  • Every post is a templated fact (`libs/buzz-bridge/templates.ts`) walked
//    through the comms gate by `BuzzPostPipeline`; there is no free text.
//  • A Buzz-triggered incident's root post replies in the originating thread
//    (FR-021) — resolved server-side with a signed relay read, never taken from
//    the trigger body, which Buzz's workflow variables cannot carry (R6).
import { Inject, Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { AppConfigService } from '@landfall/config';
import { EVENT_BUS, type DomainEvent, type EventBus } from '@landfall/events';
import { orgByTenantId, PrismaService } from '@landfall/persistence';
import { CLAIM_EVENT_TYPES } from '@landfall/vetting';
import { renderAck, renderClaim, renderRetraction, renderRoot, renderSeverity, renderStatus, threadRootOf } from '@landfall/buzz-bridge';
import type { BuzzDeliveryKind } from '@landfall/contracts';
import { IncidentsService } from '../incidents/incidents.service';
import { IntegrationsService } from '../integrations/integrations.service';
import { BuzzConnectionService } from './buzz-connection.service';
import { BuzzPostPipeline, type PostInput } from './buzz-post.pipeline';
import { warRoomUrl } from './war-room-url';

const INCIDENT_SUBJECT = 'landfall.events.*.incident.*';

/** Event type → post kind. The whole reactive surface, nothing else reacts. */
const REACTS_TO: Readonly<Record<string, BuzzDeliveryKind>> = {
  'incident.triggered': 'root',
  'incident.opened': 'root',
  'status.changed': 'status',
  // `severity.changed` is in `INCIDENT_EVENT_TYPES` and is appended by the web
  // app's generic event append (edge-routing.service.ts documents the member-
  // appended shape); there is no server-side emitter today.
  'severity.changed': 'severity',
  'oncall.page.acknowledged': 'ack',
  [CLAIM_EVENT_TYPES.admitted]: 'claim',
  [CLAIM_EVENT_TYPES.demoted]: 'retraction',
  [CLAIM_EVENT_TYPES.withdrawn]: 'retraction',
};

interface TimelineRow {
  seq: number;
  type: string;
  payload: Record<string, unknown>;
}

@Injectable()
export class BuzzReactorService implements OnModuleInit {
  private readonly logger = new Logger(BuzzReactorService.name);
  private readonly inFlight = new Set<string>();

  constructor(
    @Inject(EVENT_BUS) private readonly bus: EventBus,
    private readonly config: AppConfigService,
    private readonly prisma: PrismaService,
    private readonly incidents: IncidentsService,
    private readonly integrations: IntegrationsService,
    private readonly connections: BuzzConnectionService,
    private readonly pipeline: BuzzPostPipeline,
  ) {}

  async onModuleInit(): Promise<void> {
    if (!this.config.runsBackgroundRole('reactors')) {
      this.logger.log('buzz reactor left to the background-worker (BACKGROUND_ROLES)');
      return;
    }
    try {
      await this.bus.subscribe(INCIDENT_SUBJECT, (e) => this.onEvent(e));
      this.logger.log(`buzz reactor listening on ${INCIDENT_SUBJECT}`);
    } catch (err) {
      this.logger.warn(`buzz reactor subscribe failed (continuing without it): ${(err as Error).message}`);
    }
  }

  /** Public for unit tests: one event in, at most one post out. */
  async onEvent(event: DomainEvent): Promise<void> {
    try {
      if (!event?.streamKey?.startsWith('incident:')) return;
      const kind = REACTS_TO[event.type];
      if (!kind) return;
      const tenantId = event.tenantId;
      const connection = await this.connections.channelFor(tenantId);
      if (!connection) return; // the common case: org has no Buzz
      const incidentId = event.streamKey.slice('incident:'.length);
      const slug = await this.slugForTenant(tenantId);
      if (!slug) return;
      const key = `${incidentId}:${event.seq}`;
      if (this.inFlight.has(key)) return;
      this.inFlight.add(key);
      try {
        const input = await this.buildPost(slug, tenantId, incidentId, event, kind);
        if (input) await this.pipeline.post(input);
      } finally {
        this.inFlight.delete(key);
      }
    } catch (err) {
      this.logger.warn(`buzz reactor error: ${(err as Error).message}`);
    }
  }

  private async buildPost(slug: string, tenantId: string, incidentId: string, event: DomainEvent, kind: BuzzDeliveryKind): Promise<PostInput | null> {
    const payload = (event.payload ?? {}) as Record<string, unknown>;
    const url = warRoomUrl(this.config.webBaseUrl, slug, incidentId);
    const base = { slug, tenantId, incidentId, sourceSeq: event.seq, kind };
    const at = new Date(typeof payload.at === 'string' ? payload.at : Date.now());

    switch (kind) {
      case 'root': {
        const state = await this.state(slug, incidentId);
        const title = str(payload.title) ?? state.title ?? 'Incident';
        const severity = str(payload.severity) ?? state.severity ?? 'unknown';
        const body = renderRoot({ title, severity, openedAt: at, warRoomUrl: url });
        if (event.type === 'incident.triggered' && payload.source === 'buzz') {
          const reply = await this.resolveReply(slug, payload);
          return { ...base, body, root: reply?.root ?? null, reply: reply?.reply ?? null, replyResolved: Boolean(reply) };
        }
        return { ...base, body };
      }
      case 'status': {
        const status = str(payload.status);
        if (!status) return null;
        const summary = str(payload.summary) ?? str(payload.resolutionSummary) ?? str(payload.note) ?? null;
        return { ...base, body: renderStatus({ status, at, summary, warRoomUrl: url }) };
      }
      case 'severity': {
        const to = str(payload.severity);
        if (!to) return null;
        const from = await this.previousSeverity(slug, incidentId, event.seq);
        return { ...base, body: renderSeverity({ from: from ?? 'unknown', to, warRoomUrl: url }) };
      }
      case 'ack': {
        const responder = str(payload.responderName) ?? str(payload.responderId) ?? 'a responder';
        return { ...base, body: renderAck({ responder, warRoomUrl: url }) };
      }
      case 'claim':
      case 'retraction': {
        const claimSeq = typeof payload.claimSeq === 'number' ? payload.claimSeq : null;
        if (claimSeq === null) return null;
        const staged = await this.stagedClaim(slug, incidentId, claimSeq);
        if (!staged) return null;
        const statement = str(staged.statement) ?? '';
        if (!statement) return null;
        if (kind === 'retraction') return { ...base, body: renderRetraction({ statement, warRoomUrl: url }) };
        const provenance = Array.isArray(staged.provenance) ? staged.provenance : [];
        return {
          ...base,
          body: renderClaim({
            claimClass: str(staged.claimClass) ?? 'causal',
            statement,
            confidence: typeof staged.confidence === 'number' ? staged.confidence : null,
            provenance: provenance.length ? `${provenance.length} source${provenance.length === 1 ? '' : 's'}` : null,
            warRoomUrl: url,
          }),
        };
      }
      default:
        return null;
    }
  }

  /**
   * FR-021: the Buzz message that opened the incident and its thread root,
   * resolved with a signed relay read. Undefined when the lookup fails — the
   * pipeline then posts a top-level root and records `replyResolved: false`.
   */
  private async resolveReply(slug: string, payload: Record<string, unknown>): Promise<{ root: string; reply: string } | undefined> {
    const buzz = (payload.buzz ?? {}) as Record<string, unknown>;
    const messageId = str(buzz.messageId);
    if (!messageId || !/^[0-9a-f]{64}$/.test(messageId)) return undefined;
    try {
      // pluggable-core US4: the tenant's signed relay port (throws when Buzz is
      // not connected, caught below as "unresolved").
      const client = await this.integrations.relayPort(slug);
      const [message] = await client.query([{ ids: [messageId], limit: 1 }]);
      const root = message ? threadRootOf(message) ?? messageId : messageId;
      return { root, reply: messageId };
    } catch (e) {
      this.logger.debug(`buzz thread root lookup failed: ${(e as Error).message}`);
      return undefined;
    }
  }

  private async stagedClaim(slug: string, incidentId: string, claimSeq: number): Promise<Record<string, unknown> | null> {
    const tl = await this.timeline(slug, incidentId);
    const row = tl.find((e) => e.seq === claimSeq && e.type === CLAIM_EVENT_TYPES.staged);
    return row?.payload ?? null;
  }

  private async previousSeverity(slug: string, incidentId: string, beforeSeq: number): Promise<string | null> {
    const tl = await this.timeline(slug, incidentId);
    let severity: string | null = null;
    for (const e of tl) {
      if (e.seq >= beforeSeq) break;
      if (e.type === 'incident.opened' || e.type === 'severity.changed') severity = str(e.payload.severity) ?? severity;
    }
    return severity;
  }

  private async timeline(slug: string, incidentId: string): Promise<TimelineRow[]> {
    const tl = await this.incidents.getTimeline(slug, incidentId);
    return tl.map((e) => ({ seq: e.seq ?? 0, type: e.type ?? '', payload: (e.payload ?? {}) as Record<string, unknown> }));
  }

  private async state(slug: string, incidentId: string): Promise<{ title: string | null; severity: string | null }> {
    try {
      const res = (await this.incidents.getState(slug, incidentId)) as { state?: { title?: string | null; severity?: string | null } };
      return { title: res.state?.title ?? null, severity: res.state?.severity ?? null };
    } catch {
      return { title: null, severity: null };
    }
  }

  private async slugForTenant(tenantId: string): Promise<string | null> {
    const org = await orgByTenantId(this.prisma, tenantId, { slug: true });
    return org?.slug ?? null;
  }
}

function str(v: unknown): string | null {
  return typeof v === 'string' && v.length > 0 ? v : null;
}
