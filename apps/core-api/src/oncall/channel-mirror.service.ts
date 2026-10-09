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
//
// ── LANDFALL EDGE US8: THE SECOND OUTPUT SHAPE (T195/T196) ─────────────────
//
// This service now produces TWO things from one subscription, and the split is
// the whole design: the MIRROR answers "what is true now" in one message
// refreshed in place; the BRIDGE answers "what just happened" as one attributed
// post per entry (FR-052). Same reactor, same loop-safety discipline, same
// in-flight lock, same rate cap, same freeze-on-close, same egress gate.
//
// ⚠️ `BRIDGEABLE_TYPES` IS A PARALLEL SET, NOT A WIDENED `MATERIAL_TYPES`, and
// that is deliberate: widening the material list would make every bridged entry
// ALSO force a status refresh — two posts per event, and the per-minute cap
// consumed twice as fast. The two sets overlap only where an event genuinely
// does both.
//
// ⚠️ THE BRIDGE DOES NOT BYPASS THE APPROVAL GATE (Principle V). US8 scenario
// 1's "entries appear" is served by feature 056's STANDING APPROVAL mechanism,
// content-hash-bound to the binding's own configuration: with a valid grant the
// entry walks the full draft → approve → send path automatically; without one it
// is DRAFTED and waits for a human, which is what an org that never opted in
// gets. There is no branch here that sends without one of those two.
import { ConflictException, Inject, Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { AppConfigService } from '@landfall/config';
import { orgByTenantId, PrismaService } from '@landfall/persistence';
import { EVENT_BUS, type DomainEvent, type EventBus } from '@landfall/events';
import {
  BRIDGEABLE_TYPES,
  buildBridgeEntry,
  buildChannelStatus,
  channelMirroredEvent,
  joinStates,
  projectChannelMirror,
  projectRoster,
  shouldRefresh,
  statusHash,
  type BridgeEntry,
  type EgressMode,
} from '@landfall/oncall';
import { encodeUpdateTarget, type OutboundAction } from '@landfall/comms';
import { SLACK_VOTE_ACTION_PREFIX } from '@landfall/triggers';
import { IncidentsService } from '../incidents/incidents.service';
import { CommsService } from '../comms/comms.service';
import { IntegrationsService } from '../integrations/integrations.service';
import {
  ChatBridgeBindingService,
  type ChatBridgeBinding,
} from '../triggers/chat-bridge-binding.service';
import { investigationStatusFromTimeline, presenceFromTimeline } from './oncall-presence';

const MIRROR_ACTOR = 'oncall-channel-mirror';
const INCIDENT_SUBJECT = 'landfall.events.*.incident.*';

/** The event type recording that ONE bridged entry was handled. Its own type,
 * never `oncall.channel.mirrored`: the mirror's freeze-on-close check keys off
 * that type's `final` flag, and reusing it would let a bridged entry
 * permanently freeze the status mirror. */
const BRIDGE_ENTRY_TYPE = 'chat.bridge.entry';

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
    @Inject(EVENT_BUS) private readonly bus: EventBus,
    private readonly incidents: IncidentsService,
    private readonly comms: CommsService,
    private readonly integrations: IntegrationsService,
    private readonly prisma: PrismaService,
    private readonly config: AppConfigService,
    private readonly bindings: ChatBridgeBindingService,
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
      // Two fixed allow-lists → loop-safe in both directions. Neither set
      // contains this service's own output types, so nothing it writes can wake
      // it up again.
      const material = MATERIAL_TYPES.has(event.type);
      const bridgeable = BRIDGEABLE_TYPES.has(event.type);
      if (!material && !bridgeable) return;
      const incidentId = event.streamKey.slice('incident:'.length);
      const slug = await this.slugForTenant(event.tenantId);
      if (!slug) return;
      if (this.inFlight.has(incidentId) || !this.rateOk(incidentId)) return;
      this.inFlight.add(incidentId);
      try {
        // The bridge runs FIRST and its failure is contained (US8 scenario 3 /
        // FR-054: no core path may fail because of the bridge). Ordered this
        // way so a bridged entry about an event reaches the channel before the
        // status line that summarizes it — the reverse reads as a summary of
        // something the channel has not been told about yet.
        if (bridgeable) {
          await this.bridgeEntry(slug, event.tenantId, incidentId, event).catch((err) => {
            this.logger.warn(`chat-bridge entry skipped: ${(err as Error).message}`);
          });
        }
        if (material) await this.refresh(slug, incidentId);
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

  // ---- the bridge (Landfall Edge US8) ----

  /**
   * Post ONE attributed entry into the bridged chat channel (FR-052), or record
   * why it was not posted.
   *
   * ⚠️ EVERY EARLY RETURN HERE IS US8 SCENARIO 3 (FR-054) IN PRACTICE: no
   * binding, no credentials, no standing approval, a rate cap, a closed
   * incident — each one stops the BRIDGE and touches nothing else. Nothing on
   * the incident's own path awaits this method's result: the caller `.catch()`es
   * it, exactly as the mirror's own egress check already does.
   *
   * ⚠️ AT-MOST-ONCE IS KEYED ON THE SOURCE EVENT'S `seq`, NOT ON THE RENDERED
   * TEXT. Two genuinely different findings can render to the same words, and a
   * content hash would silently swallow the second — which is a lost entry, not
   * a saved duplicate. The hash is still recorded, because it is what a human
   * reads when comparing what the channel got against what the timeline says.
   */
  private async bridgeEntry(
    slug: string,
    tenantId: string,
    incidentId: string,
    event: DomainEvent,
  ): Promise<{ posted: boolean; reason?: string }> {
    const entry = buildBridgeEntry({
      seq: event.seq,
      type: event.type,
      payload: (event.payload ?? {}) as Record<string, unknown>,
    });
    if (!entry) return { posted: false, reason: 'not-bridgeable' };

    const binding = await this.bindings.findForIncident(tenantId, incidentId);
    if (!binding) return { posted: false, reason: 'no-binding' };

    const tl = await this.timeline(slug, incidentId);
    // At-most-once. Re-read inside this method rather than trusting the caller,
    // so a redelivery landing on a second replica sees the first one's record.
    if (tl.some((e) => e.type === BRIDGE_ENTRY_TYPE && Number(e.payload.sourceSeq) === event.seq)) {
      return { posted: false, reason: 'already-bridged' };
    }

    // Freeze-on-close, with the ONE exception that makes the channel honest: the
    // closing event itself is bridged. A bridge that froze BEFORE posting
    // "incident resolved" would leave a channel whose last word is an open
    // investigation, which is the failure freeze-on-close exists to prevent
    // pointed the wrong way.
    const closing = event.type === 'incident.resolved' || event.type === 'incident.closed';
    if (!closing && !(await this.isOpen(slug, incidentId))) {
      return { posted: false, reason: 'frozen' };
    }

    const actions = this.voteActions(entry, binding);
    const real = await this.integrations.isRealEgress(slug).catch(() => false);
    if (!real) {
      // Simulation: a recorded dry-run preview, byte-for-byte the posture the
      // mirror's own default takes. Nothing egresses.
      this.markRefreshed(incidentId);
      await this.appendOcc(slug, incidentId, {
        type: BRIDGE_ENTRY_TYPE,
        payload: {
          sourceSeq: event.seq,
          sourceType: event.type,
          channelRef: binding.channelRef,
          hash: entry.hash,
          attribution: entry.attribution,
          egressMode: 'simulated',
          preview: entry.text,
        },
      });
      return { posted: true, reason: 'simulated' };
    }

    // Real egress. DRAFT first, always — the draft is the record of what was
    // going to be posted, and it exists whether or not anything authorizes
    // sending it.
    this.markRefreshed(incidentId);
    const draft = await this.comms.draft(
      slug,
      incidentId,
      MIRROR_ACTOR,
      {
        channel: binding.channelRef,
        body: entry.text,
        // Inside the SAME comms.message.* family and the SAME gate as every
        // other outbound message (T196) — never a parallel path.
        kind: 'bridge-entry',
        ...(actions.length ? { actions } : {}),
      },
      { bridgeHash: entry.hash, sourceSeq: event.seq, channelRef: binding.channelRef },
    );

    const approval = this.bindings.approvalStatus(binding);
    if (!approval.valid) {
      // No standing approval → the entry waits for a human, exactly as a
      // channel-mirror refresh and a first page already do. This is the
      // default for every org that has not opted in, and it is NOT an error.
      await this.appendOcc(slug, incidentId, {
        type: BRIDGE_ENTRY_TYPE,
        payload: {
          sourceSeq: event.seq,
          sourceType: event.type,
          channelRef: binding.channelRef,
          hash: entry.hash,
          attribution: entry.attribution,
          egressMode: 'real',
          messageId: draft.messageId,
          outcome: 'drafted-awaiting-approval',
          reason: approval.reason,
        },
      });
      return { posted: false, reason: approval.reason };
    }

    // Standing approval valid → walk the rest of the gate, attributed to the
    // HUMAN who granted it. `sendEscalationPage` does exactly this and for
    // exactly this reason: the standing approval is what authorizes skipping
    // the per-message click for this narrow class of message, and the record
    // must still name the person who authorized it.
    // 195-paging-sync (senior design review finding M4): this is the ONE
    // programmatic, standing-approval-authorized `approve()` call in the
    // codebase — flagged explicitly so `CommsService.approve()`'s guard can
    // refuse it outright if this entry's channel were ever a paging channel
    // (it never is today; bridge bindings are chat-channel-scoped). A future
    // change that widened this bridge to paging channels would need to change
    // that guard deliberately, not inherit standing-approval authority by
    // accident.
    const approved = await this.comms.approve(slug, incidentId, approval.approvedByUserId, draft.messageId, draft.version, { viaStandingApproval: true });
    const sent =
      approved.status === 'approved'
        ? await this.comms.send(slug, incidentId, approval.approvedByUserId, draft.messageId)
        : { status: 'rejected' as const, reason: 'approve-failed' };

    await this.appendOcc(slug, incidentId, {
      type: BRIDGE_ENTRY_TYPE,
      payload: {
        sourceSeq: event.seq,
        sourceType: event.type,
        channelRef: binding.channelRef,
        hash: entry.hash,
        attribution: entry.attribution,
        egressMode: 'real',
        messageId: draft.messageId,
        outcome: sent.status,
        standingApprovalVersion: approval.version,
      },
    });
    return { posted: sent.status === 'sent', reason: sent.status };
  }

  /**
   * The vote affordance on a bridged `proposal.opened`, or none.
   *
   * ⚠️ GATED ON THE BINDING'S OWN `inboundVotesEnabled`, which is part of the
   * hashed configuration. An org that bridged a channel for VISIBILITY has not
   * thereby agreed to accept votes from it, and putting buttons on a message
   * whose inbound route would refuse the click is worse than putting none: the
   * voter believes they voted.
   */
  private voteActions(entry: BridgeEntry, binding: ChatBridgeBinding): OutboundAction[] {
    if (!entry.proposalId || !binding.inboundVotesEnabled) return [];
    return [
      { id: `${SLACK_VOTE_ACTION_PREFIX}support`, label: 'Support', value: entry.proposalId, style: 'primary' },
      { id: `${SLACK_VOTE_ACTION_PREFIX}oppose`, label: 'Oppose', value: entry.proposalId, style: 'danger' },
    ];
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
