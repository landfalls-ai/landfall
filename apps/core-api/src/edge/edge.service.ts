// edge.service.ts — server-side consolidation for edge agents (feature 006).
//
// Members join one incident with their own edge agent and consolidate onto the
// SINGLE shared incident timeline via IncidentsService (event-sourced, RLS,
// realtime fan-out reused). humanActorId ALWAYS comes from the verified session
// (passed by the controller, never the body). Presence + the activity summary are
// projected from the timeline by @landfall/edge-consolidation — no mutable store.
//
// Feature 117 (CXI-1): durable appends go through the injected `ContextDriver`
// (`@landfall/cxi`) instead of a hand-rolled nextSeq()+retry loop against
// Prisma directly — the driver now owns BOTH the seq-conflict retry AND
// idempotent-replay-on-retry (research.md R3), so this class only ever makes
// ONE call per logical write, generating a fresh idempotency key per
// operation (join/leave/contribute) that the driver reuses across ITS OWN
// internal retries.
import { BadRequestException, ConflictException, forwardRef, Inject, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import {
  CONTRIBUTION_KINDS as EDGE_CONTRIBUTION_KINDS,
  DEFAULT_STALE_MS,
  EDGE_EVENT_TYPES,
  contributionEvent,
  describe as describeActivity,
  joinedEvent,
  leftEvent,
  sanitizeDisplayName,
  type ActorRef,
  type ContributionKind,
  type ParticipantKind,
  isEdgeWidgetType,
  EDGE_WIDGET_TYPES,
} from '@landfall/edge-consolidation';
import { PrismaService } from '@landfall/persistence';
import { ContextDriverConflictError, ContextDriverNotFoundError, type ContextDriver, type ContextScope } from '@landfall/cxi';
import { IncidentsService } from '../incidents/incidents.service';
import { RealtimePublisher } from '../realtime/realtime.publisher';
import { RoomStateService } from './room-state.port';
import { CONTEXT_DRIVER } from './context-driver.token';
import { buildCodeFindingWidgetEvents } from '../diagnosis/code-finding-widget-events';
import { SignalsProxyGrantService } from '../signals/signals-proxy-grant.service';
import { mergeRedactionMarkers, redactCaptureServerSide } from './capture-redaction';
import { resolveGeoPlaces, validateWidgetData } from '@landfall/widget-catalog';
import { EdgeStagingService } from './edge-staging.service';

// Feature 20260817-095429: the set now comes from the lib (adds `note`).
const CONTRIBUTION_KINDS: ReadonlySet<string> = new Set(EDGE_CONTRIBUTION_KINDS);

@Injectable()
export class EdgeService {
  private readonly logger = new Logger(EdgeService.name);

  constructor(
    private readonly incidents: IncidentsService,
    private readonly prisma: PrismaService,
    private readonly realtime: RealtimePublisher,
    @Inject(CONTEXT_DRIVER) private readonly contextDriver: ContextDriver,
    // Circular by construction — see room-state.port.ts's matching comment.
    @Inject(forwardRef(() => RoomStateService)) private readonly roomState: RoomStateService,
    private readonly signalsProxyGrants: SignalsProxyGrantService,
    private readonly staging: EdgeStagingService,
  ) {}

  /**
   * Resolve a human name + kind for a participant at event-write time (feature 024),
   * so the payload — and therefore every downstream reader — carries a name, never
   * a raw id. Members resolve from their profile (`User.displayName`, falling back to
   * the email local-part). A `guest:` pseudo-id or an unknown id resolves to a
   * guest/agent named by the sanitized label they supplied. Never returns the UUID.
   */
  private async resolveIdentity(
    humanActorId: string,
    labelRaw?: string,
  ): Promise<{ displayName: string; kind: ParticipantKind }> {
    const label = sanitizeDisplayName(labelRaw);
    if (humanActorId.startsWith('guest:')) {
      return { displayName: label || 'Guest', kind: 'guest' };
    }
    const user = await this.prisma.user.findUnique({ where: { id: humanActorId } }).catch(() => null);
    if (user) {
      const name = sanitizeDisplayName(user.displayName) || user.email.split('@')[0] || 'Member';
      return { displayName: name, kind: 'member' };
    }
    // no matching member and not a guest → treat as a standalone agent identity
    return { displayName: label || 'Agent', kind: 'agent' };
  }

  /** A member joins with their edge agent; the server ISSUES a unique instance id. */
  async join(slug: string, incidentId: string, humanActorId: string, edgeAgentLabel?: string) {
    const agentInstanceId = randomUUID();
    const { displayName, kind } = await this.resolveIdentity(humanActorId, edgeAgentLabel);
    // feature 024 (FR-016/017): a participant is never admitted nameless. Members
    // and guests always resolve a name; a standalone agent MUST supply a real label.
    if (kind === 'agent' && !sanitizeDisplayName(edgeAgentLabel)) {
      throw new BadRequestException('an agent must join with a name/label');
    }
    const actor: ActorRef = { humanActorId, agentInstanceId, edgeAgentLabel, displayName, kind };
    const tenantId = await this.incidents.resolveTenantId(slug); // resolved ONCE (research.md R9)
    const ev = joinedEvent(actor, new Date().toISOString());
    await this.append(tenantId, incidentId, ev.type, ev.payload, humanActorId);
    // Feature 20260823-105523: mint the proxied-signals grant this investigator's
    // agent will need to call SignalsController.invoke. Guests are deliberately
    // skipped — a guest gets war-room presence/chat, never a connected
    // integration's data, which is the fix for the gap the senior design review
    // found (PoliciesGuard's edge short-circuit previously let a guest reach
    // that route with no grant check at all).
    if (kind !== 'guest') {
      await this.signalsProxyGrants.mint(tenantId, incidentId, humanActorId, agentInstanceId);
    }
    // Feature 116: a fresh join is itself "activity" for presence purposes —
    // `projectPresence`'s own pre-116 fold set `status:'present'` on the join
    // event alone, with no heartbeat required; this preserves that so a
    // just-joined participant does not read as absent before their first
    // heartbeat or contribution.
    await this.touchPresence(tenantId, incidentId, actor);
    return { agentInstanceId, humanActorId, incidentId, displayName, kind };
  }

  /**
   * Feature 116 (US3, FR-001, research.md D1-D4): presence is EPHEMERAL — it no
   * longer appends a durable `edge.participant.heartbeat` event (a real
   * 3-edge-agent incident produced 2,006 of them out of 2,034 total events,
   * 98.6%). Instead it writes through `RoomStateService.setPresence` (through
   * the driver as of feature 117, best-effort) and broadcasts a live
   * `presence.updated` realtime event — the SAME ephemeral-broadcast shape
   * feature 048's `voice.partial` already uses. `join()`/`leave()` are
   * UNCHANGED durable events (FR-002).
   *
   * `touchPresence` is also called from `contribute()` below — the pre-116
   * `projectPresence` fold treated ANY `edge.*` event (not only heartbeats) as
   * activity, and this preserves that rather than silently narrowing it.
   */
  async heartbeat(slug: string, incidentId: string, humanActorId: string, agentInstanceId: string, doing?: string) {
    const tenantId = await this.incidents.resolveTenantId(slug);
    const actor = await this.grant(tenantId, incidentId, humanActorId, agentInstanceId);
    await this.touchPresence(tenantId, incidentId, actor, doing);
    return { ok: true };
  }

  private async touchPresence(tenantId: string, incidentId: string, actor: ActorRef, doing?: string): Promise<void> {
    const nowMs = Date.now();
    await this.roomState.setPresence(tenantId, incidentId, actor, nowMs, doing);
    const live = await this.roomState.listPresence(tenantId, incidentId, nowMs);
    this.realtime.publishPresenceUpdated(tenantId, incidentId, live);
  }

  // ---- web viewer presence (feature 20260921-101054, research.md R1) ------
  //
  // A browser tab viewing the war room records presence over HTTP, through the
  // SAME store, read path and publisher an edge agent's heartbeat uses — never
  // a durable event (a page load is not a join line). The entry's
  // `agentInstanceId` is `web:<sub>:<tabId>`, so two tabs of one member are two
  // entries the roster folds into one person, and `kind` is passed explicitly
  // because `RoomStateService.setPresence` defaults it to `'agent'`. No
  // `edgeAgentLabel`: that is how a reader tells a viewer from an agent.

  /** The presence identity of one browser tab. */
  static webAgentInstanceId(sub: string, tabId: string): string {
    return `web:${sub}:${tabId}`;
  }

  private webActor(user: { sub: string; displayName?: string }, tabId: string): ActorRef {
    return {
      humanActorId: user.sub,
      agentInstanceId: EdgeService.webAgentInstanceId(user.sub, tabId),
      kind: 'member',
      ...(user.displayName ? { displayName: user.displayName } : {}),
    };
  }

  /** Resolve the member's display name the way every other member event does
   * (`resolveIdentity`: profile name, else the email local-part). Only when the
   * caller did not already supply one. */
  private async webUser(user: { sub: string; displayName?: string }): Promise<{ sub: string; displayName?: string }> {
    if (user.displayName) return user;
    const { displayName } = await this.resolveIdentity(user.sub);
    return { sub: user.sub, displayName };
  }

  /** `POST …/edge/presence/heartbeat`: the tab is here, now. */
  async touchWebPresence(tenantId: string, incidentId: string, user: { sub: string; displayName?: string }, tabId: string): Promise<void> {
    await this.touchPresence(tenantId, incidentId, this.webActor(await this.webUser(user), tabId));
  }

  /**
   * `POST …/edge/presence/leave`: the tab is gone. The entry is rewritten with
   * `lastActiveAt` further back than `DEFAULT_STALE_MS`, so the very next read
   * classifies it `away` (staleness is decided on read, `room-state.port.ts`'s
   * `toFrameParticipant`) rather than waiting up to 45 s for the last heartbeat
   * to age out. The entry itself is left to the store's own 24 h TTL — there is
   * no durable `left` row for a viewer, and nothing to clear.
   */
  async markWebAway(tenantId: string, incidentId: string, user: { sub: string; displayName?: string }, tabId: string): Promise<void> {
    const nowMs = Date.now();
    const actor = this.webActor(await this.webUser(user), tabId);
    await this.roomState.setPresence(tenantId, incidentId, actor, nowMs - DEFAULT_STALE_MS - 1);
    const live = await this.roomState.listPresence(tenantId, incidentId, nowMs);
    this.realtime.publishPresenceUpdated(tenantId, incidentId, live);
  }

  /** Slug-resolving wrappers for the controller (tenant resolved ONCE, research.md R9). */
  async webHeartbeat(slug: string, incidentId: string, humanActorId: string, tabId: string): Promise<void> {
    const tenantId = await this.incidents.resolveTenantId(slug);
    await this.touchWebPresence(tenantId, incidentId, { sub: humanActorId }, tabId);
  }

  async webLeave(slug: string, incidentId: string, humanActorId: string, tabId: string): Promise<void> {
    const tenantId = await this.incidents.resolveTenantId(slug);
    await this.markWebAway(tenantId, incidentId, { sub: humanActorId }, tabId);
  }

  async leave(slug: string, incidentId: string, humanActorId: string, agentInstanceId: string) {
    const tenantId = await this.incidents.resolveTenantId(slug);
    const actor = await this.grant(tenantId, incidentId, humanActorId, agentInstanceId);
    const ev = leftEvent(actor, new Date().toISOString());
    await this.append(tenantId, incidentId, ev.type, ev.payload, humanActorId);
    // Feature 20260823-105523 (FR-006): revoke this exact investigator's
    // proxied-signals access on leave, independent of whether the incident
    // itself is still open. No-op (updateMany matches zero rows) for a guest,
    // who never had a grant minted at join.
    await this.signalsProxyGrants.revoke(tenantId, incidentId, humanActorId, agentInstanceId);
    return { ok: true };
  }

  /** Consolidate a contribution. `action` is stored propose-only (no execution).
   * Feature 116: also touches presence (see `touchPresence`'s own comment on
   * `heartbeat` — a contribution is activity too, matching pre-116 behavior). */
  async contribute(
    slug: string,
    incidentId: string,
    humanActorId: string,
    agentInstanceId: string,
    kind: string,
    body: Record<string, unknown>,
    idempotencyKey?: string,
  ) {
    if (!CONTRIBUTION_KINDS.has(kind)) throw new BadRequestException(`unknown contribution kind "${kind}"`);
    const tenantId = await this.incidents.resolveTenantId(slug);
    const actor = await this.grant(tenantId, incidentId, humanActorId, agentInstanceId);

    // Landfall Edge T074 — the SERVER side of FR-009's one redaction ruleset.
    // Scoped to `capture` on purpose; see `capture-redaction.ts`'s header for
    // why running it over every contribution kind would silently change the
    // shipped CLI's behaviour, and where FR-051's whole-record pass lands.
    let contributionBody = body;
    if (kind === 'capture') {
      const redaction = redactCaptureServerSide(body);
      if (redaction.violation) {
        // FAIL CLOSED. The message names the CLASS and nothing else — an error
        // string is a log line, and logging what we just refused to publish
        // would defeat refusing it (`EdgeRedactionViolation`'s own rule).
        throw new BadRequestException(
          `captured entry rejected: a ${redaction.violation} survived redaction`,
        );
      }
      const markers = mergeRedactionMarkers(
        body.redactionCount,
        body.redacted,
        redaction.serverRedactionCount,
      );
      contributionBody = { ...redaction.body, ...markers };
      if (redaction.serverRedactionCount > 0) {
        // Worth a log line: a Landfall Edge daemon that redacted correctly
        // leaves nothing for this pass to find, so a non-zero count means either
        // the client's corpus is behind or the client was not Landfall Edge.
        // The COUNT only — never the value, never the field.
        this.logger.warn(
          `server-side capture redaction removed ${redaction.serverRedactionCount} value(s) a client did not`,
        );
      }
    }

    // Feature 20260904-130050 (FR-024): an edge widget names a catalog type and its
    // data MUST match that type's closed contract — refused here, before the event
    // exists, with the shape error (the old path silently coerced an unknown type
    // to `stat` and appended whatever object arrived). Geo places resolve to
    // coordinates server-side so older readers see a placed point.
    if (kind === 'widget') {
      const widgetType = body.widgetType;
      if (!isEdgeWidgetType(widgetType)) {
        throw new BadRequestException(`unknown widget type "${String(widgetType)}" (known: ${EDGE_WIDGET_TYPES.join(', ')})`);
      }
      const check = validateWidgetData(widgetType, body.data);
      if (!check.ok) throw new BadRequestException(`widget data does not match the "${widgetType}" contract: ${check.errors[0]}`);
      if (widgetType === 'geo') {
        contributionBody = { ...body, data: resolveGeoPlaces(body.data as { points: Array<{ place: string; lat?: number; lon?: number; label?: string }> }) };
      }
      contributionBody = { ...contributionBody, capturedAt: new Date().toISOString() };
    }

    // Feature 20260904-095747 (D1): a finding that is not a note, and a
    // hypothesis, are PROPOSALS to the main context. The row is stamped gated
    // at append so `agentVisible` hides it from every other agent from the
    // instant it exists (even if the staging below fails or lags), and the
    // claim is staged right after through the real admission write path.
    // Decided from the OUTER, server-validated `kind` only (senior review of
    // PR #2174, finding 1): a note is its own kind, and a body field echoing
    // "note" on a finding must not talk the row out of the gate.
    const proposal = kind === 'hypothesis' || kind === 'finding';
    const statement = String(kind === 'hypothesis' ? contributionBody['statement'] ?? '' : contributionBody['text'] ?? '').trim();
    // A proposal with no words could be gated but never staged (nothing to
    // cite), leaving a row nobody — not even its author — would ever see.
    // Refused up front instead (review of PR #2174).
    if (proposal && !statement) throw new BadRequestException(`a ${kind} needs ${kind === 'hypothesis' ? 'a statement' : 'text'}`);
    const ev = contributionEvent(actor, new Date().toISOString(), kind as ContributionKind, contributionBody);
    // `contributionEvent` copies the fields it knows per kind; the marker is
    // stamped on the built payload so it cannot be dropped by that shaping.
    if (proposal) (ev.payload as Record<string, unknown>)['gated'] = true;
    const findingSeq = await this.append(tenantId, incidentId, ev.type, ev.payload, humanActorId, idempotencyKey);
    // Feature 20260818-202035 (US4, T027; widened by the feature 20260819
    // follow-up that closes research.md D4's documented gap — the live
    // diagnosis-agent's own post_finding tool call can now ALSO produce a
    // codeRef-carrying finding, via diagnosis.service.ts/chat-reaction.
    // service.ts's own ports.finding wiring, sharing this same
    // buildCodeFindingWidgetEvents helper). A codeRef-carrying finding here
    // gets a dedicated codeFinding canvas widget, distinct from the
    // existing chat-message badge. Skips the codegen/validate/sign pipeline
    // entirely (there is no query to execute — a snapshot, not live data),
    // going straight from requested to executed, same shortcut the static
    // status widget already takes.
    if (ev.type === EDGE_EVENT_TYPES.finding && ev.payload['codeRef'] && ev.payload['snippet']) {
      await this.emitCodeFindingWidget(
        tenantId,
        incidentId,
        humanActorId,
        findingSeq,
        ev.payload['codeRef'] as Record<string, unknown>,
        ev.payload['snippet'] as Record<string, unknown>,
        proposal,
      );
    }
    // Feature 116: the SAME description text projectActivitySummary's own fold
    // has always derived for this event type — see describeActivity's header.
    // Feature 20260904-095747 (D1, review of PR #2174): presence is ONE live
    // list every viewer reads unfiltered, so a gated share's words must not
    // travel through it. The roster says the agent shared something that is
    // waiting; the words wait with the row, behind `agentVisible`.
    await this.touchPresence(tenantId, incidentId, actor, proposal ? `${kind} shared, waiting for the room` : describeActivity(ev.type, ev.payload));
    if (proposal) {
      // Best-effort by design: the row is already gated, so a failure here
      // hides rather than leaks (research R1). Never fails the contribution.
      await this.staging.stageContribution({
        slug,
        incidentId,
        humanActorId,
        agentInstanceId,
        kind: kind as 'finding' | 'hypothesis',
        edgeSeq: findingSeq,
        statement,
        ...(typeof contributionBody['confidence'] === 'number' ? { confidence: contributionBody['confidence'] as number } : {}),
      });
    }
    // `seq` is returned (Landfall Edge T035) so a client that RETRIED after a
    // timeout can tell that it got its original entry back rather than a second
    // one. Without it, a replay and a fresh append are indistinguishable to the
    // caller, which is most of what an idempotency key is for.
    return { ok: true, type: ev.type, seq: findingSeq };
  }

  /**
   * Feature 20260818-202035 (US4, T027): best-effort — a widget-emission
   * failure must never fail the finding itself (the finding is the durable
   * record; the widget is a presentation of it, per contracts/codefinding-
   * widget.md). `snippet` comes from the CALLER (the edge agent), not a
   * server-side GitHub fetch — a joined edge agent already has the file open
   * locally when it constructs a `codeRef` (it read the file to build the
   * line numbers in the first place), so asking it to also supply the
   * snippet text is free for it and avoids a second GitHub API round trip,
   * new rate-limit exposure, and a new SignalsService dependency on this
   * service for what the caller can trivially provide. Captured once, at
   * finding time (Clarification Q3) — never re-fetched by the widget on
   * render. The MCP tool surface that would let a real edge client actually
   * SEND a `snippet` field is CLI-side work, out of scope for this monorepo
   * PR per the established two-PR rhythm (CLAUDE.md) — this method is ready
   * for it the moment that lands; until then, a finding with a codeRef but
   * no snippet simply produces no widget (graceful, not broken).
   */
  private async emitCodeFindingWidget(
    tenantId: string,
    incidentId: string,
    humanActorId: string,
    findingSeq: number,
    codeRef: Record<string, unknown>,
    snippet: Record<string, unknown>,
    gated: boolean,
  ): Promise<void> {
    try {
      const evs = buildCodeFindingWidgetEvents(findingSeq, codeRef, snippet);
      if (!evs) return; // malformed snippet — no widget rather than a broken one
      // Feature 20260904-095747 (D1, review of PR #2174 finding 1): the widget
      // carries the finding's own snippet, so it is gated WITH the finding —
      // stamped to follow the source row's seq through `agentVisible` and the
      // realtime filter, delivered exactly when the finding is.
      const marker = gated ? { gated: true, gatedSourceSeq: findingSeq } : {};
      await this.append(tenantId, incidentId, 'agent.widget.requested', { ...evs.requested, ...marker }, humanActorId);
      await this.append(tenantId, incidentId, 'agent.widget.executed', { ...evs.executed, ...marker }, humanActorId);
    } catch (e) {
      this.logger.warn(`codeFinding widget emission failed for finding seq ${findingSeq}: ${(e as Error).message}`);
    }
  }

  /**
   * THE server-side proof that an AGENT — not the human whose session token it
   * holds — is the one acting (feature 200/#249).
   *
   * Everything about the answer is derived here: the human comes from the
   * verified session, the instance id is checked against a real
   * `edge.participant.joined` for THIS incident, and the display name + label
   * are read off that join event rather than off the request. The caller
   * supplies one opaque id and gets back an attributed actor; it cannot assert
   * a name, a human, or a kind.
   *
   * `kind` is forced to `'agent'`, overriding the kind recorded at join. That is
   * not cosmetic and it is the whole point of this method. `join` resolves the
   * kind of the PERSON who owns the agent — `'member'` for a member's Claude
   * Code — which is right for presence ("Ada's agent is here") and catastrophic
   * for a quorum: `voterKey()` would key the vote on the human, and
   * `isAgentActor()` would report false, so an agent voting alone would satisfy
   * `meetsCorroborationQuorum`'s human requirement and could quarantine or admit
   * with no human anywhere in the chain. Forcing it here makes the vote key
   * `agent:<instance>`, distinct from its owner's own vote and never counted as
   * a human one.
   */
  async resolveAgentActor(
    slug: string,
    incidentId: string,
    humanActorId: string,
    agentInstanceId: string,
  ): Promise<ActorRef> {
    const tenantId = await this.incidents.resolveTenantId(slug);
    const granted = await this.grant(tenantId, incidentId, humanActorId, agentInstanceId);
    return { ...granted, kind: 'agent' };
  }

  /**
   * Feature 116 (T027): reads LIVE state via `RoomStateService.presenceWithFallback`
   * instead of folding `projectPresence` over the timeline — that fold's
   * staleness signal was derived from `edge.participant.heartbeat` events,
   * which no longer exist (US3). The RETURN SHAPE is unchanged (`{participants:
   * Presence[]}`), so `apps/web`'s API client needs no change.
   *
   * A participant the presence store currently knows about maps `active` to
   * `present`/`away`; one known only from the durable join event (presence
   * unreachable, or simply expired) maps to `away` — honest uncertainty, never
   * a fabricated `present`. A participant who has LEFT (a durable
   * `edge.participant.left` event with no live entry) is no longer listed at
   * all, rather than shown as a lingering `left` chip — a deliberate, small
   * behavior change from the pre-116 projection, recorded here rather than
   * silently made.
   */
  /**
   * The room's context frame as a human read sees it: no viewer, so nothing is
   * narrowed and no pull is recorded (`RoomStateService.readFrame` without an
   * agent id). For a reader outside this module, the handoff brief's catch-up
   * (specs/20261017-103618-handoff-brief), which must not inject
   * `RoomStateService` directly: EdgeModule provides it and does not export it.
   */
  readRoomFrame(slug: string, incidentId: string) {
    return this.roomState.readFrame(slug, incidentId);
  }

  async getPresence(slug: string, incidentId: string) {
    const participants = await this.roomState.presenceWithFallback(slug, incidentId);
    return {
      participants: participants.map((p) => ({
        humanActorId: p.humanActorId,
        agentInstanceId: p.agentInstanceId,
        edgeAgentLabel: p.edgeAgentLabel,
        displayName: p.displayName,
        kind: p.kind,
        status: (p.active ? 'present' : 'away') as 'present' | 'away',
      })),
    };
  }

  /** Feature 116 (T027): same live source as `getPresence`, filtered to
   * participants who currently have a recorded activity string. `agentInstanceId`
   * is included — the pre-116 `ActivitySummaryItem` shape always carried it,
   * even though `apps/web`'s own trimmed client-side `Activity` type does not
   * read it; this endpoint's HTTP contract is unchanged either way. */
  async getSummary(slug: string, incidentId: string) {
    const participants = await this.roomState.presenceWithFallback(slug, incidentId);
    return {
      items: participants
        .filter((p) => typeof p.doing === 'string' && p.doing.length > 0)
        .map((p) => ({
          humanActorId: p.humanActorId,
          agentInstanceId: p.agentInstanceId,
          edgeAgentLabel: p.edgeAgentLabel,
          displayName: p.displayName,
          kind: p.kind,
          doing: p.doing as string,
        })),
    };
  }

  // ---- internals ----

  /**
   * Verify the (humanActorId, agentInstanceId) grant exists for THIS incident: a
   * matching `edge.participant.joined` must be present. This enforces the grant is
   * incident-scoped (INV-3) and the instance id is real for this member (INV-2);
   * humanActorId itself is trusted from the session (INV-1).
   *
   * Feature 117: reads through the injected `ContextDriver` (`.read()`,
   * client-side-filtered to `edge.participant.joined`) instead of a direct
   * Prisma query — a real gap an earlier draft of this refactor left behind
   * (found while writing the in-memory-driver swap test, T022: a join
   * written through a NON-Postgres driver would never be found by a raw
   * `tx.timelineEvent.findMany` call, which always reads Postgres regardless
   * of which driver is bound). Every join/heartbeat/contribute call already
   * goes through the SAME driver via `append()`, so this is the consistent
   * counterpart, not a new capability. `joined` events are rare (one per
   * participant per incident), so filtering client-side over the full read
   * remains cheap (feature 116's own research.md D5 rationale, unchanged).
   *
   * Takes a resolved `tenantId` (feature 117, research.md R9) — every public
   * method above resolves it exactly once and passes it down, rather than
   * this method re-resolving it from a slug on every call.
   */
  private async grant(tenantId: string, incidentId: string, humanActorId: string, agentInstanceId: string): Promise<ActorRef> {
    if (!agentInstanceId) throw new BadRequestException('agentInstanceId required');
    let events: Awaited<ReturnType<ContextDriver['read']>>;
    try {
      // Type-filtered (research.md R13, Fable review): restores 116's own
      // targeted-query optimization — grant() runs on EVERY heartbeat/
      // contribute, so loading the full timeline here (as an earlier draft
      // of this method did) reintroduced exactly the read-cost problem
      // feature 116's own D5 decision existed to fix.
      events = await this.contextDriver.read({ tenantId, incidentId }, { types: ['edge.participant.joined'] });
    } catch (e) {
      // A genuinely unknown incident: the driver throws ContextDriverNotFoundError
      // where the old raw Prisma query simply returned []. Preserve the
      // EXACT prior wire behavior (400, same message) rather than let a
      // plain Error surface as an unhandled 500 — this codebase does not
      // distinguish "incident missing" from "no valid grant" at this
      // boundary, which was already true before this feature.
      if (e instanceof ContextDriverNotFoundError) throw new BadRequestException('unknown or unauthorized agent instance for this incident');
      throw e;
    }
    const joined = events.find((e) => {
      if (e.type !== 'edge.participant.joined') return false;
      const payload = (e.payload ?? {}) as Record<string, unknown>;
      return payload.humanActorId === humanActorId && payload.agentInstanceId === agentInstanceId;
    });
    if (!joined) throw new BadRequestException('unknown or unauthorized agent instance for this incident');
    const payload = (joined.payload ?? {}) as Record<string, unknown>;
    return {
      humanActorId,
      agentInstanceId,
      edgeAgentLabel: payload.edgeAgentLabel as string | undefined,
      // carry the name/kind resolved at join time onto every subsequent event (feature 024)
      displayName: payload.displayName as string | undefined,
      kind: payload.kind as ParticipantKind | undefined,
    };
  }

  /**
   * Feature 117 (CXI-1): a single call to the injected `ContextDriver` — the
   * driver now owns BOTH seq-conflict retry AND idempotent-replay-on-retry
   * internally (research.md R3/postgres-context-driver.ts), replacing this
   * class's former hand-rolled `nextSeq()` + P2002-retry loop entirely. This
   * method is called exactly once per logical write (`join`/`leave`/
   * `contribute` above never retry it themselves), so a fresh idempotency key
   * per call is correct — there is no outer retry here that would need the
   * SAME key reused across attempts.
   *
   * ⚠️ THAT REASONING WAS RIGHT ABOUT THE SERVER AND WRONG ABOUT THE CLIENT
   * (Landfall Edge T035, `contracts/control-plane.md` §4.2). There is indeed no
   * outer retry HERE — but there is one on the other side of the network.
   * `ContextAppendIdempotency` (`schema.prisma:971`, `@@unique([incidentId,
   * idempotencyKey])`) plus the advisory-lock replay-returns-original logic in
   * `postgres-context-driver.ts:235-300` were fully built and, with a server-
   * minted `randomUUID()` per call, protected only the driver's OWN internal
   * retries. A client that timed out and retried got a SECOND entry, every
   * time. `EDGE_AGENT_INTEGRATION.md` §8.3's "every command needs an
   * idempotency key" was documented intent that never reached the HTTP
   * boundary; `idempotencyKey` below is what finally carries it across.
   *
   * The parameter is OPTIONAL, and that is a deliberate compatibility decision
   * rather than a half-measure. FR-032 keeps `external/landfall-cli` shipped and
   * UNMODIFIED as the Minimum tier, and it posts contributions with no such
   * field — making the key mandatory would 400 every CLI contribution on the
   * day this merged. Landfall Edge always sends one (its own
   * `CapturedActivitySchema` makes `idempotencyKey` required, so an Edge
   * payload that lacks one cannot be constructed), which is where the "required
   * for Edge" half of the contract is actually enforced. Absent a client key,
   * behaviour is byte-identical to before.
   */
  private async append(
    tenantId: string,
    incidentId: string,
    type: string,
    payload: Record<string, unknown>,
    actorId: string,
    idempotencyKey?: string,
  ): Promise<number> {
    const scope: ContextScope = { tenantId, incidentId };
    try {
      // Feature 20260818-202035 (US4, T027): widened from Promise<void> to
      // return the landed seq — contribute() below needs its own finding's
      // seq to attribute a codeFinding widget back to it (findingSeq).
      // Purely additive: the other two call sites (join/leave) already just
      // `await this.append(...)` without capturing a return value.
      const result = await this.contextDriver.append(
        scope,
        { type, payload, actorId },
        idempotencyKey ?? randomUUID(),
      );
      return result.seq;
    } catch (e) {
      // Translate the driver's plain-Error types back to the NestJS
      // exceptions every caller here (join/leave/contribute) had before this
      // feature — an untranslated ContextDriverNotFoundError/ConflictError
      // is not an HttpException, so it would otherwise surface as an
      // unhandled 500 instead of the 404/409 this codebase's own callers
      // (and, e.g., the CLI's error-message parsing) already expect. Found
      // by review (a real regression, not caught by this feature's own
      // tests — join() has no preceding grant() call, so nothing exercised
      // an unknown-incident join before this fix).
      if (e instanceof ContextDriverNotFoundError) throw new NotFoundException(`Incident not found: ${incidentId}`);
      if (e instanceof ContextDriverConflictError) throw new ConflictException('could not append edge event after retries');
      throw e;
    }
  }
}
