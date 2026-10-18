// room-state.port.ts — the ONE place presence and the war-room context frame
// are read or written from (feature 116, FR-011; data-model.md's
// `RoomStatePort`). Feature 117 (CXI-1) moved the ACTUAL storage — presence
// Redis calls and durable timeline reads — behind the injected `ContextDriver`
// (`@landfall/cxi`); this class now owns tenancy resolution (resolved ONCE
// per public method, research.md R9), the version/asOfSeq mapping
// (research.md R10), and the app-level projection (frame/delta/search), never
// storage mechanics directly. `PostgresContextDriver` is the one production
// implementation — see edge.module.ts.
import {
  BadRequestException,
  forwardRef,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  assembleFrame,
  authorNameOf,
  buildDelta,
  newlyVisibleSince,
  projectAttachments,
  type ContextFrame,
  type FrameDelta,
  type FrameEvent,
  type FrameInstructions,
  type FrameParticipant,
  type FrameSearchHit,
  type FrameViewer,
} from '@landfall/context-frame';
import type { ActorRef, ParticipantKind } from '@landfall/edge-consolidation';
import { DEFAULT_STALE_MS } from '@landfall/edge-consolidation';
import type { PullChannel } from '@landfall/contracts';
import { catalogForAgents } from '@landfall/widget-catalog';
import { excerptWindow } from '@landfall/artifacts';
import { DEFAULT_POLICY, type QuarantinePolicy } from '@landfall/vetting';
import { AppConfigService } from '@landfall/config';
import {
  ContextDriverNotFoundError,
  type ContextDriver,
  type ContextScope,
  type DriverEvent,
  type PresenceRecord,
} from '@landfall/cxi';
import { IncidentsService } from '../incidents/incidents.service';
import { AdmissionGateService } from '../vetting/admission-gate.service';
import { agentVisible, type SeqRow, type ViewerRef } from '../vetting/context-filter';
import { projectState } from '../incidents/incident-events';
import { EdgeService } from './edge.service';
import { CONTEXT_DRIVER } from './context-driver.token';
import { ContextPullService } from './context-pull.service';
import { JoinedHumansService } from './joined-humans.service';
import { InstructionsService } from '../instructions/instructions.service';

const presenceField = (humanActorId: string, agentInstanceId: string): string =>
  `${humanActorId}::${agentInstanceId}`;

/** The whole presence record's lifetime in the store — generous, well past
 * `DEFAULT_STALE_MS` — so an abandoned incident's presence data does not live
 * forever, even though staleness ("active" vs "away") is decided on READ, not
 * by the store expiring it (unchanged from feature 116's own design; the
 * value itself is unchanged too — was a 24h Redis hash-level EXPIRE, now the
 * same 24h handed to the driver as `ttlMs` explicitly). */
const PRESENCE_RECORD_TTL_MS = 24 * 60 * 60 * 1000;

/**
 * The fields of an event `search` reads as prose, in snippet priority. `label` is what a person
 * named a pinned attachment (`context.attached`), so a room holding only a pinned runbook or link
 * is searchable by that name (specs/20261018-ui-overhaul: the room shows its search control once
 * the room has anything search can find).
 */
const SEARCH_TEXT_FIELDS = ['text', 'statement', 'description', 'label'] as const;

/**
 * Does `e` match the lower-cased query, and if so what does the hit show?
 * `null` means no match. Exported for its unit test.
 *
 * Matches the event type, the author, the prose fields, and — since
 * 2026-09-13 — a shared artifact's filename and the bounded `textExcerpt` of
 * a text-like file. A hit inside the file shows a window around the words
 * with the filename in front, so an agent can tell a file hit from a note.
 */
export function searchSnippet(e: FrameEvent, lower: string): string | null {
  const strings = (keys: readonly string[]) =>
    keys.map((k) => e.payload[k]).filter((v): v is string => typeof v === 'string');
  const prose = strings(SEARCH_TEXT_FIELDS);
  const by = authorNameOf(e);
  if ([e.type, by, ...prose].join(' ').toLowerCase().includes(lower)) {
    const first = prose[0] ?? e.type;
    return first.length > 200 ? `${first.slice(0, 199)}…` : first;
  }
  if (e.type !== 'artifact.shared') return null;
  const [filename, excerpt] = [e.payload['filename'], e.payload['textExcerpt']].map((v) =>
    typeof v === 'string' ? v : '',
  );
  const inName = filename.toLowerCase().includes(lower);
  const inBody = excerpt.toLowerCase().includes(lower);
  if (!inName && !inBody) return null;
  const label = filename || 'shared file';
  return excerpt ? `${label}: ${excerptWindow(excerpt, inBody ? lower : '')}` : label;
}

function toFrameEvent(e: DriverEvent): FrameEvent {
  return {
    seq: e.seq,
    type: e.type,
    actorType: e.actorType,
    actorId: e.actorId,
    occurredAt: e.occurredAt,
    payload: e.payload,
  };
}

function toFrameParticipant(r: PresenceRecord, nowMs: number): FrameParticipant {
  return {
    humanActorId: r.humanActorId,
    agentInstanceId: r.agentInstanceId,
    displayName: r.displayName,
    kind: r.kind,
    edgeAgentLabel: r.edgeAgentLabel,
    doing: r.doing,
    // "active" vs "away" is a READ-time, application-level classification —
    // never delegated to the driver (architecture doc §5: ranking/policy
    // stays in core-api, a driver supplies primitives, not meaning).
    active: nowMs - r.lastActiveMs < DEFAULT_STALE_MS,
    lastActiveMs: r.lastActiveMs,
  };
}

@Injectable()
export class RoomStateService {
  constructor(
    private readonly config: AppConfigService,
    private readonly incidents: IncidentsService,
    private readonly gate: AdmissionGateService,
    @Inject(CONTEXT_DRIVER) private readonly driver: ContextDriver,
    // Circular by construction: EdgeService.heartbeat() writes presence
    // through THIS class, and this class resolves an agent viewer's identity
    // through EdgeService.resolveAgentActor (the one place that grant-check
    // lives — duplicating it here would be a second, divergent copy of a
    // security check). `forwardRef` is NestJS's supported answer for two
    // providers in the SAME module needing each other, distinct from the
    // MODULE-level import cycles documented elsewhere in this codebase
    // (edge.module.ts's own header comment).
    @Inject(forwardRef(() => EdgeService)) private readonly edge: EdgeService,
    // Main-Context Governance: FR-014's pull record (best-effort, after the
    // read is assembled — see `ContextPullService`'s own header) and FR-010's
    // joined-human denominator for the awaiting-decision brief. The SAME
    // JoinedHumansService instance FR-030's quorum reads, so the proposal bar
    // an agent sees in its brief is the one the widget and the verdict use.
    private readonly pulls: ContextPullService,
    private readonly joinedHumans: JoinedHumansService,
    // specs/20260921-101054-war-room-chat-context (FR-025, R9): the org's
    // current instructions document rides the frame; passed THROUGH
    // `assembleFrame`'s options (never derived from events).
    private readonly instructions: InstructionsService,
  ) {}

  // ---- presence — through the driver, never Redis directly (feature 117) ----

  /** Best-effort — the driver's own contract guarantees `setPresence` never
   * throws on a transient store failure (contracts/cxi-driver-interface.md),
   * so no defensive try/catch is needed here; a dropped presence update costs
   * a stale chip, not a broken heartbeat call. */
  async setPresence(
    tenantId: string,
    incidentId: string,
    actor: ActorRef,
    nowMs: number,
    doing?: string,
  ): Promise<void> {
    const record: PresenceRecord = {
      humanActorId: actor.humanActorId,
      agentInstanceId: actor.agentInstanceId,
      displayName: actor.displayName ?? 'Participant',
      kind: actor.kind ?? 'agent',
      edgeAgentLabel: actor.edgeAgentLabel,
      doing,
      lastActiveMs: nowMs,
    };
    await this.driver.setPresence({ tenantId, incidentId }, record, PRESENCE_RECORD_TTL_MS);
  }

  /** Best-effort; an unreachable store resolves to `[]`, never throws
   * (research.md D2 — "presence unknown", not "nobody active" — unchanged by
   * this feature: the driver's own contract carries the same guarantee). */
  async listPresence(
    tenantId: string,
    incidentId: string,
    nowMs: number,
  ): Promise<FrameParticipant[]> {
    const records = await this.driver.listPresence({ tenantId, incidentId });
    return records.map((r) => toFrameParticipant(r, nowMs));
  }

  // ---- durable reads, through the driver (feature 117) ---------------------

  /** Translates the driver's `ContextDriverNotFoundError` into NestJS's own
   * `NotFoundException` so an unknown/cross-tenant incident id still 404s at
   * the HTTP boundary — a plain `Error` subclass would otherwise surface as
   * an unhandled 500, which is a WORSE regression than the "silently became
   * 200 empty" bug this translation exists to avoid (research.md R9/B6). */
  /**
   * FR-025: the org's current instructions for this room — the body, plus a
   * component section only for a component that is PINNED (a `component`
   * attachment live in the timeline, keyed by `ref.elementId`). Absent while
   * no version was ever saved. Best-effort: a store failure costs the
   * instructions block, never the frame.
   */
  private async instructionsForFrame(
    tenantId: string,
    tl: readonly FrameEvent[],
  ): Promise<FrameInstructions | undefined> {
    try {
      const doc = await this.instructions.current(tenantId);
      if (doc.version <= 0) return undefined;
      const pinned = new Set(
        projectAttachments(tl)
          .filter((a) => a.kind === 'component')
          .map((a) => a.ref['elementId'])
          .filter((id): id is string => typeof id === 'string' && id.length > 0),
      );
      const componentSections = Object.fromEntries(
        Object.entries(doc.componentSections).filter(([id]) => pinned.has(id)),
      );
      return { version: doc.version, body: doc.body, componentSections };
    } catch {
      return undefined;
    }
  }

  private async timeline(scope: ContextScope): Promise<FrameEvent[]> {
    try {
      const events = await this.driver.read(scope);
      return events.map(toFrameEvent);
    } catch (e) {
      if (e instanceof ContextDriverNotFoundError)
        throw new NotFoundException(`Incident not found: ${scope.incidentId}`);
      throw e;
    }
  }

  /** Every `humanActorId::agentInstanceId` key with a durable
   * `edge.participant.left` event — used to exclude a departed participant
   * from BOTH the live presence list (whose store entry can outlive a leave,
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
    const stillHere = live.filter(
      (p) => !left.has(presenceField(p.humanActorId, p.agentInstanceId)),
    );
    const liveKeys = new Set(
      stillHere.map((p) => presenceField(p.humanActorId, p.agentInstanceId)),
    );
    const fallback = this.joinedIdentities(tl).filter(
      (p) =>
        !left.has(presenceField(p.humanActorId, p.agentInstanceId)) &&
        !liveKeys.has(presenceField(p.humanActorId, p.agentInstanceId)),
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
   * T027 — so the two never compute this differently). Resolves `tenantId`
   * from `slug` EXACTLY ONCE (research.md R9) and builds one `ContextScope`. */
  async presenceWithFallback(slug: string, incidentId: string): Promise<FrameParticipant[]> {
    const nowMs = Date.now();
    const tenantId = await this.incidents.resolveTenantId(slug);
    const scope: ContextScope = { tenantId, incidentId };
    const tl = await this.timeline(scope);
    const live = await this.listPresence(tenantId, incidentId, nowMs);
    return this.mergePresence(live, tl);
  }

  /** `GET context/frame` (contracts/edge-context-api.md).
   *
   * Main-Context Governance (research.md R4, "Attribution per route"): a
   * frame read that carries a verified `agentInstanceId` is an AGENT receiving
   * the main context and records a pull (FR-014) — after the frame is
   * assembled, never before, and never able to fail the read. A frame read
   * without one is a human read and records nothing. */
  async readFrame(
    slug: string,
    incidentId: string,
    humanActorId?: string,
    agentInstanceId?: string,
    channel: PullChannel = 'agent-session',
  ): Promise<ContextFrame> {
    const nowMs = Date.now();
    const tenantId = await this.incidents.resolveTenantId(slug);
    const scope: ContextScope = { tenantId, incidentId };
    const tl = await this.timeline(scope);
    const gate = await this.gate.effectiveGate(slug);
    const live = await this.listPresence(tenantId, incidentId, nowMs);
    const participants = this.mergePresence(live, tl);
    const state = projectState(tl as never);
    const headSeq = this.lastSeq(tl);
    // Resolved BEFORE assembling so an unknown/unauthorized instance id is the
    // same 400 `readDelta` already gives, not a frame with a silently dropped
    // attribution.
    const viewer =
      humanActorId && agentInstanceId?.trim()
        ? await this.viewerActor(slug, incidentId, humanActorId, agentInstanceId)
        : undefined;
    const instructions = await this.instructionsForFrame(tenantId, tl);

    const frame = assembleFrame(tl, participants, {
      ...(instructions ? { instructions } : {}),
      gate: {
        policy: gate.policy,
        gateEnabled: gate.gateEnabled,
        gateEnabledAt: gate.gateEnabledAt,
        mode: gate.mode,
      },
      // FR-010: the proposal bar in the agent's awaiting-decision list is
      // rendered against FR-030's live denominator — the SAME fold the quorum
      // uses (joined-humans.service.ts), over the timeline already in hand.
      joinedHumanCount: this.joinedHumans.foldRoster(tl as never, nowMs).denominator.length,
      incident: {
        title: state.title,
        severity: state.severity,
        status: state.status,
        alertSource: state.alertSource,
        alertEntity: state.alertEntity,
      },
      incidentOpen: state.status !== 'resolved' && state.status !== 'closed',
      nowIso: new Date(nowMs).toISOString(),
      freshnessMs: this.lastOccurredMs(tl, nowMs),
      // Feature 116's own convention (research.md R10, unchanged by this
      // refactor — NOT the same as the driver's own head().version, which is
      // never called here at all: this method already has the full timeline
      // in hand from `timeline()` above and derives asOfSeq/version from it
      // exactly as it always did): version = asOfSeq + 1.
      version: headSeq + 1,
      asOfSeq: headSeq,
      // Feature 20260904-095747 (D1, FR-003): an agent's frame carries only
      // the claims that agent may see — entered, or its own human's.
      ...(viewer
        ? { viewer: { humanActorId: viewer.humanActorId, agentInstanceId: viewer.agentInstanceId } }
        : {}),
    });

    if (viewer) {
      await this.pulls.record({
        tenantId,
        incidentId,
        actor: viewer,
        route: 'frame',
        headSeq,
        channel,
        timeline: tl,
        gateEnabled: gate.gateEnabled,
      });
    }
    // Feature 20260904-130050 (FR-023): the widget catalog rides the frame so a
    // bridge session (and its `describe_widget_types` tool) knows every type it
    // may share without another round trip. Static, trusted, additive.
    return {
      ...frame,
      widgetCatalog: catalogForAgents().map((c) => ({
        type: c.type,
        label: c.label,
        purpose: c.purpose,
        bestFor: c.bestFor,
        dataShape: c.dataShape,
      })),
    };
  }

  /** The viewer's visible timeline — bookkeeping, then quarantine, then
   * admission, through the one `agentVisible` chokepoint, EXACTLY as
   * `incidents.controller.ts`'s `visibleTo()` does for an edge viewer
   * (FR-012, SC-005's regression gate). */
  private async visible(
    scope: ContextScope,
    gate: Awaited<ReturnType<AdmissionGateService['effectiveGate']>>,
    viewer: ViewerRef,
    nowIso: string,
  ): Promise<FrameEvent[]> {
    const tl = await this.timeline(scope);
    return this.visibleFrom(tl, gate, viewer, nowIso);
  }

  /** The same chokepoint over an ALREADY-LOADED raw timeline — `readDelta`
   * needs the raw rows too (the pull dedupe folds `governance.pulled`, which
   * the agent-visible projection drops, FR-018), so it loads once and filters
   * here rather than reading the timeline twice. */
  private visibleFrom(
    tl: FrameEvent[],
    gate: Awaited<ReturnType<AdmissionGateService['effectiveGate']>>,
    viewer: ViewerRef,
    nowIso: string,
  ): FrameEvent[] {
    const rows = agentVisible(tl as unknown as SeqRow[], viewer, {
      policy: gate.policy,
      gateEnabled: gate.gateEnabled,
      gateEnabledAt: gate.gateEnabledAt,
      now: nowIso,
    });
    return rows as unknown as FrameEvent[];
  }

  /** `GET context/delta` (contracts/edge-context-api.md). An agent viewer
   * (verified `agentInstanceId`) records a pull with `route: 'delta'` once the
   * delta is built (FR-014) — deduped to one row per main-context change by
   * `ContextPullService`, since agents call this every turn. */
  async readDelta(
    slug: string,
    incidentId: string,
    humanActorId: string,
    agentInstanceId: string | undefined,
    sinceVersion: number,
    channel: PullChannel = 'agent-session',
  ): Promise<FrameDelta> {
    const nowIso = new Date().toISOString();
    const tenantId = await this.incidents.resolveTenantId(slug);
    const scope: ContextScope = { tenantId, incidentId };
    const viewerActor = await this.viewerActor(slug, incidentId, humanActorId, agentInstanceId);
    const gate = await this.gate.effectiveGate(slug);
    const tl = await this.timeline(scope);
    const visible = this.visibleFrom(tl, gate, viewerActor, nowIso);
    // 2026-09-13: an item admitted AFTER this viewer's cursor passed it is
    // delivered now, not never — see `newlyVisibleSince`.
    const unlocked = newlyVisibleSince(tl, visible, sinceVersion);
    const events = [
      ...unlocked,
      ...visible.filter((e) => typeof e.seq === 'number' && e.seq > sinceVersion),
    ];
    const toVersion = this.lastSeq(visible);
    const viewerNames = [viewerActor.displayName, viewerActor.edgeAgentLabel].filter(
      (n): n is string => Boolean(n),
    );

    // Statements come from what this viewer may SEE, never the raw timeline:
    // a withdrawn or voted-out claim's text stays hidden (hide-not-delete),
    // even in the one-line summary of its earlier admission.
    const hidden = new Set<number>();
    for (const e of tl) {
      const p = (e.payload ?? {}) as Record<string, unknown>;
      if (e.type === 'claim.withdrawn') hidden.add(Number(p['claimSeq']));
      if (e.type === 'context.quarantined') hidden.add(Number(p['targetSeq']));
    }
    const claimStatements = new Map<number, string>();
    for (const e of visible) {
      if (e.type !== 'claim.staged' || typeof e.seq !== 'number' || hidden.has(e.seq)) continue;
      const statement = (e.payload as Record<string, unknown> | undefined)?.['statement'];
      if (typeof statement === 'string') claimStatements.set(e.seq, statement);
    }

    const delta = buildDelta(events, viewerActor, sinceVersion, Math.max(toVersion, sinceVersion), {
      viewerNames,
      claimStatements,
      // 2026-09-29: a person's ❌ names the lead it rules out, which is often
      // older than the cursor. Only rows this viewer may read, under the same
      // hide-not-delete rule as the statements above.
      visibleRows: visible.filter((e) => typeof e.seq !== 'number' || !hidden.has(e.seq)),
      // `ProjectAttentionOptions`: a 029 quarantine policy at the top level, a
      // NESTED 034 admission options object — the same tenant's REAL gate this
      // read already resolved, so attention can never disagree with it (#250,
      // mirrored from `incident-reader.ts`'s `managerBrief()`).
      admission: {
        policy: this.quarantinePolicy(),
        admission: {
          policy: gate.policy,
          gateEnabled: gate.gateEnabled,
          gateEnabledAt: gate.gateEnabledAt,
          now: nowIso,
        },
        now: nowIso,
      },
    });

    if (viewerActor.kind === 'agent' && viewerActor.agentInstanceId) {
      // `throughSeq` is the RAW head the read served through (the same number
      // the frame reports as `asOfSeq`), not the filtered `toVersion`: what the
      // agent now has is "everything visible up to here".
      await this.pulls.record({
        tenantId,
        incidentId,
        actor: viewerActor,
        route: 'delta',
        headSeq: this.lastSeq(tl),
        channel,
        timeline: tl,
        gateEnabled: gate.gateEnabled,
      });
    }
    return delta;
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
   * (research.md D10 — no embeddings, no new index; stays entirely
   * app-level, per contracts/cxi-driver-interface.md's own "NOT part of this
   * contract" section — Semantic search is an app-layer fallback over
   * `read()`'s output, never a driver primitive in CXI-1). */
  async search(
    slug: string,
    incidentId: string,
    humanActorId: string,
    agentInstanceId: string | undefined,
    query: string,
  ): Promise<FrameSearchHit[]> {
    const q = query.trim();
    if (!q) throw new BadRequestException('a non-empty search query is required');
    const nowIso = new Date().toISOString();
    const tenantId = await this.incidents.resolveTenantId(slug);
    const scope: ContextScope = { tenantId, incidentId };
    const viewerActor = await this.viewerActor(slug, incidentId, humanActorId, agentInstanceId);
    const gate = await this.gate.effectiveGate(slug);
    const visible = await this.visible(scope, gate, viewerActor, nowIso);

    const lower = q.toLowerCase();
    const hits: FrameSearchHit[] = [];
    for (const e of visible) {
      const by = authorNameOf(e);
      const snippet = searchSnippet(e, lower);
      if (snippet === null) continue;
      hits.push({
        seq: e.seq ?? -1,
        type: e.type,
        by,
        snippet,
        occurredAt: e.occurredAt ?? nowIso,
      });
    }
    return hits.sort((a, b) => b.seq - a.seq);
  }

  /** Resolve the calling viewer's verified ActorRef — an agent instance via
   * `EdgeService.resolveAgentActor` (verified against this incident's join
   * grant, forced `kind: 'agent'`, the SAME discipline `getDivergence` already
   * uses), or a plain member session with no agent instance at all. */
  private async viewerActor(
    slug: string,
    incidentId: string,
    humanActorId: string,
    agentInstanceId: string | undefined,
  ): Promise<ActorRef> {
    const instance = typeof agentInstanceId === 'string' ? agentInstanceId.trim() : '';
    if (instance) return this.edge.resolveAgentActor(slug, incidentId, humanActorId, instance);
    return { humanActorId, agentInstanceId: '', kind: 'member' };
  }
}

// Re-exported for data-model.md/contracts consumers and tests.
export type { FrameViewer };
