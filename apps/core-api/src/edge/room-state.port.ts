// room-state.port.ts — the ONE place presence and the war-room context frame
// are read or written (feature 116, FR-011; data-model.md's `RoomStatePort`).
//
// Presence: Redis (`ioredis`, already a core-api dependency), copying
// `apps/core-api/src/slo/slo-burn-rate.cache.ts`'s exact shape — lazy client
// (research.md D1), fail-as-miss on any Redis error, never fail-closed
// (research.md D2). Durable knowledge (the timeline) is unchanged — read via
// the existing `IncidentsService`, never a second storage path.
//
// VERSION == the incident's own `seq`. Presence writes never touch the
// timeline (that is the whole point of this feature), so the last durable
// event's seq already IS "how many durable events has this incident seen" —
// introducing a second counter that must always agree with it would be a
// second, competing source of truth for no benefit.
import { BadRequestException, forwardRef, Inject, Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import { Redis } from 'ioredis';
import {
  assembleFrame,
  buildDelta,
  type ContextFrame,
  type FrameDelta,
  type FrameEvent,
  type FrameParticipant,
  type FrameSearchHit,
  type FrameViewer,
} from '@landfall/context-frame';
import type { ActorRef, ParticipantKind } from '@landfall/edge-consolidation';
import { DEFAULT_STALE_MS } from '@landfall/edge-consolidation';
import { DEFAULT_POLICY, type QuarantinePolicy } from '@landfall/vetting';
import { AppConfigService } from '@landfall/config';
import { IncidentsService } from '../incidents/incidents.service';
import { AdmissionGateService } from '../vetting/admission-gate.service';
import { excludeQuarantined, admittedOnly, type SeqRow, type ViewerRef } from '../vetting/context-filter';
import { projectState } from '../incidents/incident-events';
import { EdgeService } from './edge.service';

/** One participant's live entry, as stored in Redis (JSON value). */
interface PresenceRecord {
  humanActorId: string;
  agentInstanceId: string;
  displayName: string;
  kind: ParticipantKind;
  edgeAgentLabel?: string;
  doing?: string;
  lastActiveMs: number;
}

const presenceKey = (tenantId: string, incidentId: string): string => `presence:${tenantId}:${incidentId}`;
const presenceField = (humanActorId: string, agentInstanceId: string): string => `${humanActorId}::${agentInstanceId}`;

function toFrameEvent(e: { seq?: number; type?: string; actorType?: string; actorId?: string; occurredAt?: string; payload?: unknown }): FrameEvent {
  return {
    seq: e.seq,
    type: e.type ?? '',
    actorType: e.actorType === 'human' || e.actorType === 'system' ? e.actorType : undefined,
    actorId: e.actorId,
    occurredAt: e.occurredAt,
    payload: (e.payload ?? {}) as Record<string, unknown>,
  };
}

@Injectable()
export class RoomStateService implements OnModuleDestroy {
  private readonly logger = new Logger(RoomStateService.name);
  private client?: Redis;

  constructor(
    private readonly config: AppConfigService,
    private readonly incidents: IncidentsService,
    private readonly gate: AdmissionGateService,
    // Circular by construction: EdgeService.heartbeat() writes presence
    // through THIS class, and this class resolves an agent viewer's identity
    // through EdgeService.resolveAgentActor (the one place that grant-check
    // lives — duplicating it here would be a second, divergent copy of a
    // security check). `forwardRef` is NestJS's supported answer for two
    // providers in the SAME module needing each other, distinct from the
    // MODULE-level import cycles documented elsewhere in this codebase
    // (edge.module.ts's own header comment).
    @Inject(forwardRef(() => EdgeService)) private readonly edge: EdgeService,
  ) {}

  /** Lazy connection — see `SloBurnRateCache`'s identical rationale: eagerly
   * connecting in the constructor would open a Redis handle in every
   * integration spec that boots the app, including the many that never touch
   * presence. */
  private get redis(): Redis {
    if (!this.client) {
      this.client = new Redis(this.config.redisUrl, { lazyConnect: true, maxRetriesPerRequest: 2 });
      this.client.on('error', (e) => this.logger.warn(`room-state redis error: ${e.message}`));
    }
    return this.client;
  }

  async onModuleDestroy(): Promise<void> {
    if (!this.client) return;
    try {
      await this.client.quit();
    } catch {
      /* shutting down anyway */
    }
  }

  // ---- presence (research.md D1-D4) ----------------------------------------

  /** Best-effort; never throws. A write failure is logged and swallowed — a
   * dropped presence update costs a stale chip, not a broken heartbeat call. */
  async setPresence(tenantId: string, incidentId: string, actor: ActorRef, nowMs: number, doing?: string): Promise<void> {
    const record: PresenceRecord = {
      humanActorId: actor.humanActorId,
      agentInstanceId: actor.agentInstanceId,
      displayName: actor.displayName ?? 'Participant',
      kind: actor.kind ?? 'agent',
      edgeAgentLabel: actor.edgeAgentLabel,
      doing,
      lastActiveMs: nowMs,
    };
    try {
      await this.redis.hset(presenceKey(tenantId, incidentId), presenceField(actor.humanActorId, actor.agentInstanceId), JSON.stringify(record));
      // A generous absolute expiry on the whole hash — well past DEFAULT_STALE_MS
      // — so an abandoned incident's presence data does not live forever even
      // though staleness is normally decided on read, not by Redis TTL.
      await this.redis.expire(presenceKey(tenantId, incidentId), 24 * 60 * 60);
    } catch (e) {
      this.logger.warn(`presence write failed for ${incidentId}: ${e instanceof Error ? e.message : String(e)}`);
    }
  }

  /** Best-effort; an unreachable store resolves to `[]`, never throws
   * (research.md D2 — "presence unknown", not "nobody active"). */
  async listPresence(tenantId: string, incidentId: string, nowMs: number): Promise<FrameParticipant[]> {
    let raw: Record<string, string>;
    try {
      raw = await this.redis.hgetall(presenceKey(tenantId, incidentId));
    } catch (e) {
      this.logger.warn(`presence read failed for ${incidentId}, treating as unknown: ${e instanceof Error ? e.message : String(e)}`);
      return [];
    }
    const out: FrameParticipant[] = [];
    for (const json of Object.values(raw)) {
      try {
        const r = JSON.parse(json) as PresenceRecord;
        out.push({
          humanActorId: r.humanActorId,
          agentInstanceId: r.agentInstanceId,
          displayName: r.displayName,
          kind: r.kind,
          edgeAgentLabel: r.edgeAgentLabel,
          doing: r.doing,
          active: nowMs - r.lastActiveMs < DEFAULT_STALE_MS,
          lastActiveMs: r.lastActiveMs,
        });
      } catch {
        // a corrupt entry must not fail the read; skip it, it self-heals on
        // the next heartbeat write.
      }
    }
    return out;
  }

  // ---- durable reads (research.md D9) ---------------------------------------

  private async timeline(slug: string, incidentId: string): Promise<FrameEvent[]> {
    const tl = await this.incidents.getTimeline(slug, incidentId);
    return tl.map(toFrameEvent);
  }

  /** Every `humanActorId::agentInstanceId` key with a durable
   * `edge.participant.left` event — used to exclude a departed participant
   * from BOTH the live presence list (whose Redis entry can outlive a leave,
   * since it is not cleared on leave) and the durable-fallback identity list. */
  private leftKeys(tl: FrameEvent[]): Set<string> {
    const left = new Set<string>();
    for (const e of tl) {
      if (e.type !== 'edge.participant.left') continue;
      const p = e.payload;
      const human = typeof p['humanActorId'] === 'string' ? p['humanActorId'] : undefined;
      const instance = typeof p['agentInstanceId'] === 'string' ? p['agentInstanceId'] : undefined;
      if (human && instance) left.add(presenceField(human, instance));
    }
    return left;
  }

  /** Identity for a participant with NO live presence entry — folded from the
   * durable `edge.participant.joined` event (FR-002, Edge Case: the presence
   * store is unreachable or the entry has simply expired). Does not itself
   * exclude a departed participant — `mergePresence` does, against the SAME
   * `leftKeys` set it filters the live list with, so the two can never
   * disagree about who has left. */
  private joinedIdentities(tl: FrameEvent[]): FrameParticipant[] {
    const joined = new Map<string, FrameParticipant>();
    for (const e of tl) {
      if (e.type !== 'edge.participant.joined') continue;
      const p = e.payload;
      const human = typeof p['humanActorId'] === 'string' ? p['humanActorId'] : undefined;
      const instance = typeof p['agentInstanceId'] === 'string' ? p['agentInstanceId'] : undefined;
      if (!human || !instance) continue;
      joined.set(presenceField(human, instance), {
        humanActorId: human,
        agentInstanceId: instance,
        displayName: typeof p['displayName'] === 'string' ? p['displayName'] : 'Participant',
        kind: (p['kind'] as ParticipantKind | undefined) ?? 'agent',
        edgeAgentLabel: typeof p['edgeAgentLabel'] === 'string' ? p['edgeAgentLabel'] : undefined,
      });
    }
    return [...joined.values()];
  }

  private mergePresence(live: FrameParticipant[], tl: FrameEvent[]): FrameParticipant[] {
    const left = this.leftKeys(tl);
    const stillHere = live.filter((p) => !left.has(presenceField(p.humanActorId, p.agentInstanceId)));
    const liveKeys = new Set(stillHere.map((p) => presenceField(p.humanActorId, p.agentInstanceId)));
    const fallback = this.joinedIdentities(tl).filter(
      (p) => !left.has(presenceField(p.humanActorId, p.agentInstanceId)) && !liveKeys.has(presenceField(p.humanActorId, p.agentInstanceId)),
    );
    return [...stillHere, ...fallback];
  }

  private lastOccurredMs(tl: FrameEvent[], nowMs: number): number {
    let latest = 0;
    for (const e of tl) {
      const ms = e.occurredAt ? Date.parse(e.occurredAt) : NaN;
      if (Number.isFinite(ms) && ms > latest) latest = ms;
    }
    return latest > 0 ? Math.max(0, nowMs - latest) : 0;
  }

  private lastSeq(tl: FrameEvent[]): number {
    let max = -1;
    for (const e of tl) if (typeof e.seq === 'number' && e.seq > max) max = e.seq;
    return max;
  }

  /** Live presence, with durable join/left identity as the fallback for a
   * participant the presence store does not currently know about (FR-002;
   * used by `readFrame` and by `EdgeService.getPresence()`/`getSummary()` —
   * T027 — so the two never compute this differently). */
  async presenceWithFallback(slug: string, incidentId: string): Promise<FrameParticipant[]> {
    const nowMs = Date.now();
    const tenantId = await this.incidents.resolveTenantId(slug);
    const tl = await this.timeline(slug, incidentId);
    const live = await this.listPresence(tenantId, incidentId, nowMs);
    return this.mergePresence(live, tl);
  }

  /** `GET context/frame` (contracts/edge-context-api.md). */
  async readFrame(slug: string, incidentId: string): Promise<ContextFrame> {
    const nowMs = Date.now();
    const tenantId = await this.incidents.resolveTenantId(slug);
    const tl = await this.timeline(slug, incidentId);
    const gate = await this.gate.effectiveGate(slug);
    const live = await this.listPresence(tenantId, incidentId, nowMs);
    const participants = this.mergePresence(live, tl);
    const state = projectState(tl as never);

    return assembleFrame(tl, participants, {
      gate: { policy: gate.policy, gateEnabled: gate.gateEnabled, gateEnabledAt: gate.gateEnabledAt },
      incident: { title: state.title, severity: state.severity, status: state.status, alertSource: state.alertSource, alertEntity: state.alertEntity },
      incidentOpen: state.status !== 'resolved' && state.status !== 'closed',
      nowIso: new Date(nowMs).toISOString(),
      freshnessMs: this.lastOccurredMs(tl, nowMs),
      version: this.lastSeq(tl) + 1,
      asOfSeq: this.lastSeq(tl),
    });
  }

  /** The viewer's visible timeline — quarantine, then admission, in that exact
   * order, EXACTLY as `incidents.controller.ts`'s `visibleTo()` already does
   * for an edge viewer (FR-012, SC-005's regression gate). */
  private async visible(slug: string, incidentId: string, gate: Awaited<ReturnType<AdmissionGateService['effectiveGate']>>, viewer: ViewerRef, nowIso: string): Promise<FrameEvent[]> {
    const tl = await this.timeline(slug, incidentId);
    const quarantineFiltered = excludeQuarantined(tl as unknown as SeqRow[]);
    const rows = admittedOnly(quarantineFiltered, viewer, {
      policy: gate.policy,
      gateEnabled: gate.gateEnabled,
      gateEnabledAt: gate.gateEnabledAt,
      now: nowIso,
    });
    return rows as unknown as FrameEvent[];
  }

  /** `GET context/delta` (contracts/edge-context-api.md). */
  async readDelta(slug: string, incidentId: string, humanActorId: string, agentInstanceId: string | undefined, sinceVersion: number): Promise<FrameDelta> {
    const nowIso = new Date().toISOString();
    const viewerActor = await this.viewerActor(slug, incidentId, humanActorId, agentInstanceId);
    const gate = await this.gate.effectiveGate(slug);
    const visible = await this.visible(slug, incidentId, gate, viewerActor, nowIso);
    const events = visible.filter((e) => typeof e.seq === 'number' && e.seq > sinceVersion);
    const toVersion = this.lastSeq(visible);
    const viewerNames = [viewerActor.displayName, viewerActor.edgeAgentLabel].filter((n): n is string => Boolean(n));

    return buildDelta(events, viewerActor, sinceVersion, Math.max(toVersion, sinceVersion), {
      viewerNames,
      // `ProjectAttentionOptions`: a 029 quarantine policy at the top level, a
      // NESTED 034 admission options object — the same tenant's REAL gate this
      // read already resolved, so attention can never disagree with it (#250,
      // mirrored from `incident-reader.ts`'s `managerBrief()`).
      admission: {
        policy: this.quarantinePolicy(),
        admission: { policy: gate.policy, gateEnabled: gate.gateEnabled, gateEnabledAt: gate.gateEnabledAt, now: nowIso },
        now: nowIso,
      },
    });
  }

  /** The SAME threshold/minVoters resolution `vetting.service.ts`'s private
   * `policy()` uses — duplicated (not imported: that method is private) so
   * this read agrees with the room's real quarantine bar rather than a
   * silently different default. */
  private quarantinePolicy(): QuarantinePolicy {
    return {
      threshold: this.config.vetting.threshold ?? DEFAULT_POLICY.threshold,
      minVoters: this.config.vetting.minVoters ?? DEFAULT_POLICY.minVoters,
    };
  }

  /** `GET context/search` (contracts/edge-context-api.md). Structured
   * keyword match over the already-loaded, already-visible content
   * (research.md D10 — no embeddings, no new index). */
  async search(slug: string, incidentId: string, humanActorId: string, agentInstanceId: string | undefined, query: string): Promise<FrameSearchHit[]> {
    const q = query.trim();
    if (!q) throw new BadRequestException('a non-empty search query is required');
    const nowIso = new Date().toISOString();
    const viewerActor = await this.viewerActor(slug, incidentId, humanActorId, agentInstanceId);
    const gate = await this.gate.effectiveGate(slug);
    const visible = await this.visible(slug, incidentId, gate, viewerActor, nowIso);

    const lower = q.toLowerCase();
    const hits: FrameSearchHit[] = [];
    for (const e of visible) {
      const by = [e.payload['displayName'], e.payload['edgeAgentLabel']].filter((v) => typeof v === 'string').join(' · ') || 'Participant';
      const text = [e.type, by, e.payload['text'], e.payload['statement'], e.payload['description']]
        .filter((v): v is string => typeof v === 'string')
        .join(' ');
      if (!text.toLowerCase().includes(lower)) continue;
      const snippet = [e.payload['text'], e.payload['statement'], e.payload['description']].find((v): v is string => typeof v === 'string') ?? e.type;
      hits.push({ seq: e.seq ?? -1, type: e.type, by, snippet: snippet.length > 200 ? `${snippet.slice(0, 199)}…` : snippet, occurredAt: e.occurredAt ?? nowIso });
    }
    return hits.sort((a, b) => b.seq - a.seq);
  }

  /** Resolve the calling viewer's verified ActorRef — an agent instance via
   * `EdgeService.resolveAgentActor` (verified against this incident's join
   * grant, forced `kind: 'agent'`, the SAME discipline `getDivergence` already
   * uses), or a plain member session with no agent instance at all. */
  private async viewerActor(slug: string, incidentId: string, humanActorId: string, agentInstanceId: string | undefined): Promise<ActorRef> {
    const instance = typeof agentInstanceId === 'string' ? agentInstanceId.trim() : '';
    if (instance) return this.edge.resolveAgentActor(slug, incidentId, humanActorId, instance);
    return { humanActorId, agentInstanceId: '', kind: 'member' };
  }
}

// Re-exported for data-model.md/contracts consumers and tests.
export type { FrameViewer };
