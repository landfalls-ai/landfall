// channel-mirror.service.ts — keeps the dedicated Slack incident channel in sync
// with the live investigation status (feature 028, US2). Subscribes to the same
// incident-event subject the chat reactor uses; on a MATERIAL status change while
// the incident is OPEN and a channel is bound, it rebuilds the status text
// (buildChannelStatus, reusing the w-status projection) and — only when the content
// actually changed (shouldRefresh de-dupe) — records a refresh.
//
// SAFETY + loop-safety (Constitution V, feature 026):
//  • Mirroring is driven by incident STATE, from a FIXED allow-list of status-
//    affecting event types — never by agent/system chatter, and never by its own
//    `oncall.channel.mirrored` event (so it cannot loop).
//  • In the DEFAULT simulation posture nothing egresses: a refresh appends a
//    dry-run `oncall.channel.mirrored {egressMode:'simulated'}` event (a recorded
//    preview, no external call).
//  • When real egress is enabled the refresh is DRAFTED through the feature-009
//    approval gate (a human must approve+send); it is never auto-posted to a real
//    Slack workspace.
//  • Freezes once the incident is not OPEN (one final refresh, then quiet).
import { ConflictException, Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { AppConfigService } from '@landfall/config';
import { orgByTenantId, PrismaService } from '@landfall/persistence';
import { NatsEventBus, type DomainEvent } from '@landfall/events';
import {
  buildChannelStatus,
  channelMirroredEvent,
  joinStates,
  projectChannelMirror,
  projectRoster,
  shouldRefresh,
  statusHash,
  type EgressMode,
} from '@landfall/oncall';
import { encodeUpdateTarget } from '@landfall/comms';
import { IncidentsService } from '../incidents/incidents.service';
import { CommsService } from '../comms/comms.service';
import { IntegrationsService } from '../integrations/integrations.service';
import { investigationStatusFromTimeline, presenceFromTimeline } from './oncall-presence';

const MIRROR_ACTOR = 'oncall-channel-mirror';
const INCIDENT_SUBJECT = 'landfall.events.*.incident.*';

/** The fixed allow-list of event types that materially change the mirrored status. */
const MATERIAL_TYPES: ReadonlySet<string> = new Set([
  'agent.finding',
  'edge.finding',
  'agent.hypothesis.raised',
  'agent.remediation.proposed',
  'edge.action.proposed',
  'edge.participant.joined',
  'edge.participant.left',
  'oncall.resolved',
  'oncall.channel.bound',
  'incident.resolved',
  'incident.closed',
  'incident.status.changed',
  'status.changed', // the incident lifecycle event used across the platform
]);

@Injectable()
export class ChannelMirrorService implements OnModuleInit {
  private readonly logger = new Logger(ChannelMirrorService.name);
  private readonly inFlight = new Set<string>();
  private readonly recent = new Map<string, number[]>();

  constructor(
    private readonly bus: NatsEventBus,
    private readonly incidents: IncidentsService,
    private readonly comms: CommsService,
    private readonly integrations: IntegrationsService,
    private readonly prisma: PrismaService,
    private readonly config: AppConfigService,
  ) {}

  async onModuleInit(): Promise<void> {
    // 20260825-service-extraction-roadmap (design-review F14): role-gated like
    // every other NATS live reactor the background worker's module graph
    // duplicates — unset = legacy (run here), 'none' = the worker owns it.
    if (!this.config.runsBackgroundRole('reactors')) {
      this.logger.log('on-call channel mirror left to the background-worker (BACKGROUND_ROLES)');
      return;
    }
    if (!this.config.oncallMirrorEnabled) {
      this.logger.log('on-call channel mirror disabled (ONCALL_MIRROR_ENABLED=false)');
      return;
    }
    try {
      await this.bus.subscribe(INCIDENT_SUBJECT, (e) => this.onEvent(e));
      this.logger.log(`on-call channel mirror listening on ${INCIDENT_SUBJECT}`);
    } catch (err) {
      this.logger.warn(`channel-mirror subscribe failed (continuing without it): ${(err as Error).message}`);
    }
  }

  private async onEvent(event: DomainEvent): Promise<void> {
    try {
      if (!event?.streamKey?.startsWith('incident:')) return;
      if (!MATERIAL_TYPES.has(event.type)) return; // fixed allow-list → loop-safe
      const incidentId = event.streamKey.slice('incident:'.length);
      const slug = await this.slugForTenant(event.tenantId);
      if (!slug) return;
      if (this.inFlight.has(incidentId) || !this.rateOk(incidentId)) return;
      this.inFlight.add(incidentId);
      try {
        await this.refresh(slug, incidentId);
      } finally {
        this.inFlight.delete(incidentId);
      }
    } catch (err) {
      this.logger.warn(`channel-mirror error: ${(err as Error).message}`);
    }
  }

  /** Recompute the channel status and, if it changed, record a (gated) refresh. */
  async refresh(slug: string, incidentId: string): Promise<{ refreshed: boolean; egressMode?: EgressMode }> {
    const tl = await this.timeline(slug, incidentId);
    const open = await this.isOpen(slug, incidentId);
    const mirror = projectChannelMirror(tl, open);
    if (!mirror) return { refreshed: false }; // no dedicated channel bound yet

    // Freeze-on-close (FR-010): once a FINAL mirror has been recorded for a closed
    // incident, never refresh again — the channel retains the final status.
    const alreadyFinal = tl.some((e) => e.type === 'oncall.channel.mirrored' && (e.payload as Record<string, unknown>).final === true);
    if (!open && alreadyFinal) return { refreshed: false };

    const status = investigationStatusFromTimeline(tl, open);
    const joins = joinStates(projectRoster(tl).responders, presenceFromTimeline(tl));
    const text = buildChannelStatus(status, joins);
    // While OPEN, de-dupe unchanged content. When CLOSING, always post exactly one
    // final refresh (guarded above so it happens at most once).
    if (open && !shouldRefresh(mirror.lastStatusHash, text)) return { refreshed: false };

    const hash = statusHash(text);
    const final = !open;
    const real = await this.integrations.isRealEgress(slug).catch(() => false);

    if (!real) {
      // Simulation: a dry-run preview, recorded event-sourced. Nothing egresses.
      this.markRefreshed(incidentId);
      const ev = channelMirroredEvent(mirror.channelRef, hash, '(simulated)', 'simulated', new Date().toISOString());
      await this.appendOcc(slug, incidentId, { type: ev.type, payload: { ...ev.payload, final } });
      return { refreshed: true, egressMode: 'simulated' };
    }

    // Real egress: DRAFT through the 009 approval gate (a human approves+sends);
    // never auto-post to a real workspace. Encode the pinned ts for chat.update.
    const channel = mirror.pinnedMessageRef ? encodeUpdateTarget(mirror.channelRef, mirror.pinnedMessageRef) : mirror.channelRef;
    this.markRefreshed(incidentId);
    await this.comms.draft(slug, incidentId, MIRROR_ACTOR, { channel, body: text, kind: 'channel-mirror' }, { statusHash: hash, channelRef: mirror.channelRef, final });
    return { refreshed: true, egressMode: 'real' };
  }

  // ---- helpers ----

  private async timeline(slug: string, incidentId: string) {
    const tl = await this.incidents.getTimeline(slug, incidentId);
    return tl.map((e) => ({ seq: e.seq, type: e.type ?? '', occurredAt: e.occurredAt ?? undefined, payload: (e.payload ?? {}) as Record<string, unknown> }));
  }

  private async isOpen(slug: string, incidentId: string): Promise<boolean> {
    try {
      const res = (await this.incidents.getState(slug, incidentId)) as { state?: { status?: string | null } };
      const status = (res?.state?.status ?? 'open').toLowerCase();
      return status !== 'resolved' && status !== 'closed';
    } catch {
      return false;
    }
  }

  private async slugForTenant(tenantId: string): Promise<string | null> {
    // #1303 class: bare by-id read matches zero rows under FORCE RLS.
    const org = await orgByTenantId(this.prisma, tenantId, { slug: true });
    return org?.slug ?? null;
  }

  private rateOk(incidentId: string): boolean {
    const now = Date.now();
    const win = (this.recent.get(incidentId) ?? []).filter((t) => now - t < 60_000);
    this.recent.set(incidentId, win);
    return win.length < this.config.oncallMirrorMaxPerMin;
  }
  private markRefreshed(incidentId: string): void {
    const win = this.recent.get(incidentId) ?? [];
    win.push(Date.now());
    this.recent.set(incidentId, win);
  }

  private async appendOcc(slug: string, incidentId: string, ev: { type: string; payload: Record<string, unknown> }): Promise<void> {
    for (let attempt = 0; attempt < 6; attempt++) {
      const tl = await this.incidents.getTimeline(slug, incidentId);
      const expectedSeq = tl.length ? Math.max(...tl.map((e) => e.seq ?? 0)) + 1 : 0;
      try {
        await this.incidents.appendSystemEvent(slug, incidentId, { type: ev.type, expectedSeq, payload: ev.payload }, MIRROR_ACTOR);
        return;
      } catch (e) {
        if (e instanceof ConflictException) continue;
        throw e;
      }
    }
  }
}
