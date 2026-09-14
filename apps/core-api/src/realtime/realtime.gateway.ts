import { Logger } from '@nestjs/common';
import {
  OnGatewayConnection,
  OnGatewayInit,
  SubscribeMessage,
  WebSocketGateway,
} from '@nestjs/websockets';
import { AppConfigService } from '@landfall/config';
import { PrismaService, resolveTenantIdBySlug, withTenant } from '@landfall/persistence';
import {
  verifyLandfallToken,
  keycloakVerifyInput,
  assertOrgPin,
  type AuthMethod,
  type EdgeScope,
  type Principal,
} from '@landfall/auth';
import type { Namespace, Socket } from 'socket.io';
import { IncidentsService } from '../incidents/incidents.service';
import { KeycloakPersonnelGate } from '../onboarding/keycloak-personnel.gate';
import type { ViewerRef } from '../vetting/context-filter';
import { RealtimeVettingFilter } from './realtime-vetting.filter';
import { edgeIncidentRoom, incidentRoom, participantRoom, RealtimePublisher } from './realtime.publisher';

/** Verified session identity + tenant context stashed on the socket. */
interface SocketState {
  sub: string;
  email: string;
  slug: string;
  /** Present iff the socket authenticated with an incident-scoped edge token (021). */
  edge?: EdgeScope;
  /** Feature 043: which token family authenticated this socket. */
  issuer?: Principal['issuer'];
  /** Feature 043: the organization pin, asserted at handshake time (FR-019). */
  tid?: string;
  amr?: AuthMethod;
  sgen?: number;
}

interface SubscribePayload {
  incidentId?: unknown;
}

interface ResyncPayload {
  incidentId?: unknown;
  sinceSeq?: unknown;
}

/**
 * Realtime incident gateway (US8, T075/T077).
 *
 * Connection contract (contracts/realtime-ws.md): the client authenticates on
 * the handshake with the native Landfall session JWT and the workspace slug. It then
 * `incident.subscribe`s to join the tenant-scoped incident room and receive a
 * state snapshot; live `incident.event`s follow (fanned out cross-instance by
 * the Redis adapter). After a reconnect it `resync`s from its last seen seq to
 * replay missed events with no loss (FR-035).
 *
 * Tenant isolation (FR-026): rooms are keyed `tenant:<tenantId>:incident:<id>`
 * and a socket may only join rooms in a tenant it is an active member of.
 *
 * The `:slug` segment of the contract URL is carried in the handshake auth
 * (`auth.slug` / `?slug=`) rather than the Socket.IO path, so every replica
 * shares one namespace and room broadcasts fan out across instances via Redis.
 */
@WebSocketGateway({
  namespace: '/realtime',
  // Hardening pass (issue #171): this decorator's `cors` option is evaluated
  // at class-definition time, before any injector exists, so it cannot read
  // AppConfigService and cannot express the real allow-list. `origin: true`
  // here is only ever a fallback default — `RedisIoAdapter.createIOServer`
  // (the actual, reachable seam) unconditionally overrides `options.cors`
  // with the config-driven allow-list before the server is constructed, so
  // this value is never what a client actually sees in a deployed server.
  cors: { origin: true },
})
export class RealtimeGateway implements OnGatewayInit, OnGatewayConnection {
  private readonly logger = new Logger(RealtimeGateway.name);

  /** Feature 043 slice 6 — see keycloak-personnel.gate.ts for why it is not injected. */
  private keycloakGate?: KeycloakPersonnelGate;

  constructor(
    private readonly config: AppConfigService,
    private readonly prisma: PrismaService,
    private readonly incidents: IncidentsService,
    private readonly publisher: RealtimePublisher,
    private readonly vetting: RealtimeVettingFilter,
  ) {}

  /**
   * Which rooms a socket joins (Landfall Edge T033).
   *
   * A plain member socket joins the incident room and nothing else — byte-
   * identical to before. An EDGE-scoped socket joins that room too, so it still
   * receives `presence.updated` and `voice.partial` (ephemeral channels with no
   * timeline content to filter), AND the edge room, which is where its
   * `incident.event` stream arrives after the vetting filter. The raw broadcast
   * `.except()`s the edge room, so an edge socket gets each event exactly once
   * and only if it passed the filter.
   */
  private roomsFor(state: SocketState, tenantId: string, incidentId: string): string[] {
    const rooms = [incidentRoom(tenantId, incidentId)];
    if (state.edge) {
      rooms.push(edgeIncidentRoom(tenantId, incidentId));
      // ⚠️ THE ADDRESSED ROOM, JOINED AT EDGE JOIN (Landfall Edge T091;
      // `contracts/control-plane.md` §5, FR-018/FR-020).
      //
      // A CLIENT-SIDE FILTER OVER THE BROADCAST IS NOT AN ACCEPTABLE
      // SUBSTITUTE, and the reason is the budget rather than bandwidth: the
      // interrupt allowance must be spent ONCE, server-side. Six laptops
      // filtering the same broadcast are six budgets, and a restart silently
      // resets one — the exact Edge Case spec.md:219 calls out, and the one
      // SC-004 ("no participant interrupted more than four times") is measured
      // against.
      //
      // ⚠️ THE KEY IS DERIVED FROM THE VERIFIED SESSION SUBJECT AND NOTHING
      // ELSE. `state.sub` came off the token this socket authenticated with;
      // nothing in the handshake, the query string or any subsequent message can
      // influence which participant room this socket lands in. That is the whole
      // isolation property, and it is why `participantRoom` takes an `ActorRef`
      // rather than a pre-built key string.
      //
      // ⚠️ ADDRESSED PER HUMAN, NOT PER AGENT SESSION, and the socket is why:
      // an `EdgeScope` carries `slug` + `incidentId` and no `agentInstanceId`, so
      // a per-session key is one this boundary cannot honestly derive. It is
      // also the right unit — FR-020 budgets a participant and SC-004 counts
      // one, so a person running two harnesses gets four interruptions in total,
      // not four per harness. The envelope still names the session the decision
      // was made for.
      rooms.push(
        participantRoom(tenantId, incidentId, {
          humanActorId: state.sub,
          agentInstanceId: '',
          kind: 'member',
        }),
      );
    }
    return rooms;
  }

  /** The viewer a replay is assembled FOR. `humanActorId` is the verified
   * session subject and nothing else — the same construction
   * `incidents.controller.ts`'s `visibleTo()` uses for an edge read. */
  private viewerFor(state: SocketState): ViewerRef {
    return { humanActorId: state.sub, kind: 'agent' };
  }

  private personnelGate(): KeycloakPersonnelGate {
    this.keycloakGate ??= new KeycloakPersonnelGate(this.prisma, this.config);
    return this.keycloakGate;
  }

  /** Bind the namespace server into the publisher so appends can fan out, and
   * authenticate every socket BEFORE it is connected (see `handleConnection`). */
  afterInit(server: Namespace): void {
    this.publisher.bind(server);
    // 2026-09-13: authentication runs as a namespace middleware, which
    // Socket.IO completes before it emits `connection` — so by the time a
    // client can send `incident.subscribe`, `socket.data` is already the
    // verified state. It used to run in `handleConnection`, which Nest
    // invokes AFTER the socket is connected and does not await before
    // dispatching messages: a client that subscribed on `connect` (the web
    // app, the CLI) raced the handshake's own DB reads, found an empty
    // `client.data`, and was refused with "Unknown workspace" — every
    // browser in local dev lost realtime and fell back to polling.
    server.use((socket, next) => {
      void this.authenticate(socket)
        .then((state) => {
          socket.data = state;
          next();
        })
        .catch((error: unknown) => {
          this.logger.debug(`Rejecting WS connection: ${error instanceof Error ? error.message : String(error)}`);
          // Uniform with the REST surface (FR-029): one message for a missing
          // token, a bad signature, a wrong-incident edge session and a
          // cross-organization pin.
          next(new Error('authentication_failed'));
        });
    });
  }

  /**
   * Authenticate the handshake. A missing/invalid token or unknown slug/
   * membership emits `error` and disconnects; a valid one stashes the caller +
   * tenant slug on the socket for subsequent messages.
   *
   * The middleware registered in `afterInit` normally did this already; this
   * hook is the fallback for a server whose namespace middleware did not run
   * (a test harness driving the gateway directly), and a no-op otherwise.
   */
  async handleConnection(client: Socket): Promise<void> {
    if ((client.data as SocketState | undefined)?.sub) return;
    try {
      client.data = await this.authenticate(client);
    } catch (error) {
      this.logger.debug(
        `Rejecting WS connection: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
      client.emit('error', {
        code: 'unauthorized',
        message: 'authentication_failed',
      });
      client.disconnect(true);
    }
  }

  /** The verified state for a socket, or a thrown error naming why not. */
  private async authenticate(client: Socket): Promise<SocketState> {
    {
      const token = this.readAuthValue(client, 'token');
      const slug = this.readAuthValue(client, 'slug');
      if (!token || !slug) {
        throw new Error('missing token or slug');
      }

      const identity = await this.verifySession(token);
      if (identity.edge && identity.edge.slug !== slug) {
        throw new Error('edge session not valid for this workspace');
      }

      // ⚠️ THE ORGANIZATION PIN on the socket (feature 043, task T048).
      //
      // A WebSocket is as much a tenant boundary as a REST route, and it is
      // the boundary an isolation test is most likely to forget. A session
      // pinned to organization A must not be able to open a socket on
      // organization B's workspace — and, like the REST guard, this is asserted
      // in the APPLICATION layer, because row-level security is inert on `dev`.
      if (identity.tid) {
        // #1166: pre-tenant read via the SECURITY DEFINER resolver, then the
        // row tenant-scoped — a bare by-slug read matches zero rows under the
        // landfall_app FORCE-RLS role, which would refuse every socket.
        const pinTenantId = await resolveTenantIdBySlug(this.prisma, slug);
        const org = pinTenantId
          ? await withTenant(this.prisma, pinTenantId, (tx) =>
              tx.organization.findUnique({
                where: { id: pinTenantId },
                select: { id: true, sessionGeneration: true },
              }),
            )
          : null;
        assertOrgPin({
          pinnedTenantId: identity.tid,
          sessionGeneration: identity.sgen,
          routeTenantId: org?.id,
          currentSessionGeneration: org?.sessionGeneration,
        });
      }

      const state: SocketState = { ...identity, slug };
      return state;
    }
  }

  /**
   * Join the incident room and reply with the current projected state snapshot
   * (contract `incident.snapshot`). Authorizes tenant membership first.
   */
  @SubscribeMessage('incident.subscribe')
  async onSubscribe(
    client: Socket,
    payload: SubscribePayload,
  ): Promise<void> {
    const incidentId = this.asId(payload?.incidentId);
    if (!incidentId) {
      client.emit('error', { code: 'bad_request', message: 'incidentId required' });
      return;
    }

    const state = client.data as SocketState | undefined;
    // `socket.data` is `{}` (never undefined) before authentication, so the
    // guard is on the verified subject, not on the object.
    if (!state?.sub) {
      client.emit('error', { code: 'unauthorized', message: 'Not authenticated' });
      return;
    }

    const tenantId = await this.authorize(client, state, incidentId);
    if (!tenantId) {
      return;
    }

    await client.join(this.roomsFor(state, tenantId, incidentId));

    const snapshot = await this.buildSnapshot(state.slug, incidentId);
    client.emit('incident.snapshot', snapshot);
  }

  /** Leave the incident room. */
  @SubscribeMessage('incident.unsubscribe')
  async onUnsubscribe(
    client: Socket,
    payload: SubscribePayload,
  ): Promise<void> {
    const incidentId = this.asId(payload?.incidentId);
    const state = client.data as SocketState | undefined;
    if (!incidentId || !state?.sub) {
      return;
    }
    const tenantId = await this.resolveTenantId(state.slug);
    if (tenantId) {
      for (const room of this.roomsFor(state, tenantId, incidentId)) {
        await client.leave(room);
      }
    }
  }

  /**
   * Replay events with `seq > sinceSeq` in order, then resume live by joining
   * the room (contract `resync`, FR-035). Authorizes tenant membership first.
   */
  @SubscribeMessage('resync')
  async onResync(client: Socket, payload: ResyncPayload): Promise<void> {
    const incidentId = this.asId(payload?.incidentId);
    if (!incidentId) {
      client.emit('error', { code: 'bad_request', message: 'incidentId required' });
      return;
    }
    const sinceSeq = this.asSeq(payload?.sinceSeq);

    const state = client.data as SocketState | undefined;
    // `socket.data` is `{}` (never undefined) before authentication, so the
    // guard is on the verified subject, not on the object.
    if (!state?.sub) {
      client.emit('error', { code: 'unauthorized', message: 'Not authenticated' });
      return;
    }

    const tenantId = await this.authorize(client, state, incidentId);
    if (!tenantId) {
      return;
    }

    // Rejoin first so no live event appended during replay is lost.
    await client.join(this.roomsFor(state, tenantId, incidentId));

    // ⚠️ `sinceSeq` IS PUSHED INTO SQL (Landfall Edge T037). This used to load
    // the WHOLE timeline and filter it in JavaScript. One real incident in this
    // repository produced 2,034 events with 3 agents, and FR-008's automatic
    // capture only increases that — so a responder whose VPN blinked cost a
    // full-table read to recover the four events they had missed.
    const missed = await this.incidents.getTimelineSince(state.slug, incidentId, sinceSeq);

    // ⚠️ AND THE REPLAY IS FILTERED (Landfall Edge T033). This replayed a bare
    // `getTimeline`, which `vetting/context-filter.ts:20` forbids for anything
    // that assembles context for an agent. Benign while the only WS consumer
    // was a browser that filters client-side; not benign for an Edge mirror.
    // Members are unfiltered, exactly as `incidents.controller.ts`'s
    // `visibleTo()` leaves them, because the war-room UI renders the quarantine
    // badges and needs the rows to render them on.
    const events = state.edge
      ? await this.vetting.filterReplayForViewer(state.slug, missed, this.viewerFor(state))
      : missed;

    // Batched into one frame rather than one `emit` per event: two thousand
    // separate emits is two thousand trips through the event loop and the
    // adapter, for a client that is going to fold them in order anyway. The
    // per-event `incident.event` emits stay for LIVE events, which arrive one at
    // a time by nature.
    if (events.length > 0) {
      client.emit('incident.replay', { incidentId, sinceSeq, events });
    }
    // Per-event emits are kept as well, so an existing client that only knows
    // `incident.event` still reconciles. `apps/web` needs no change
    // (`contracts/control-plane.md` §5), and a client that handles both dedupes
    // by `seq` — which FR-003 requires of it regardless.
    for (const event of events) {
      client.emit('incident.event', event);
    }
  }

  /**
   * Resolves the tenant for the socket's slug, checks the caller is an active
   * member and that the incident exists in that tenant. Returns the tenantId or
   * emits `error` and returns `undefined`.
   */
  private async authorize(
    client: Socket,
    state: SocketState,
    incidentId: string,
  ): Promise<string | undefined> {
    // An edge-scoped socket (021) may only ever touch its ONE bound incident.
    if (state.edge && state.edge.incidentId !== incidentId) {
      client.emit('error', {
        code: 'forbidden',
        message: 'Edge session not valid for this incident',
      });
      return undefined;
    }
    const tenantId = await this.resolveTenantId(state.slug);
    if (!tenantId) {
      client.emit('error', { code: 'not_found', message: 'Unknown workspace' });
      return undefined;
    }

    // ⚠️ GUEST PUSH — DECIDED AND IMPLEMENTED (Landfall Edge T040;
    // `data-model.md` §3, `contracts/control-plane.md` §5).
    //
    // THE PROBLEM: this check required an active `Membership` row for
    // `state.sub`, but a GUEST's subject is `guest:<uuid>`
    // (`edge-share.service.ts:178`) with no `User` and no `Membership`. There
    // was nothing a guest could do to satisfy it, so guests were REST-only and
    // could not receive push at all — silently, as a `forbidden` on subscribe.
    //
    // THE DECISION: widen it for EDGE-SCOPED sockets, and the reason is that
    // the narrow version was an INCONSISTENCY rather than an extra control. The
    // REST surface already accepts exactly this credential with exactly this
    // proof: `SessionAuthGuard` (`session-auth.guard.ts`'s `principal.edge`
    // branch) checks only that the route's slug and incidentId match the
    // token's edge scope, and requires no membership. A socket demanding a
    // SECOND, DIFFERENT proof that the REST route does not is the divergence —
    // and it is the divergence that fails closed against the wrong party.
    //
    // WHAT IS NOT WIDENED, and why this is not a hole:
    //   • only an EDGE-scoped socket takes this branch. A plain member socket
    //     still needs an active membership, unchanged;
    //   • the edge scope is checked above and pins the socket to its ONE bound
    //     incident, so an edge session cannot reach any other room;
    //   • the slug on the handshake was already asserted to equal the token's
    //     (`handleConnection`), so it cannot be re-pointed at another tenant;
    //   • the incident must still exist in THIS tenant — the read below stays.
    // The edge session was minted by redeeming a single-use `/j/<code>` ticket
    // for that one incident, which IS the authorization; asking a guest for a
    // membership row is asking for a proof a guest cannot, by construction,
    // ever hold.
    const authorized = await withTenant(this.prisma, tenantId, async (tx) => {
      if (!state.edge) {
        const membership = await tx.membership.findUnique({
          where: { tenantId_userId: { tenantId, userId: state.sub } },
          select: { status: true },
        });
        if (!membership || membership.status !== 'active') {
          return false;
        }
      }
      const incident = await tx.incident.findUnique({
        where: { id: incidentId },
        select: { id: true },
      });
      return incident !== null;
    });

    if (!authorized) {
      client.emit('error', {
        code: 'forbidden',
        message: 'Not authorized for this incident',
      });
      return undefined;
    }
    return tenantId;
  }

  /** Builds the `incident.snapshot` payload (state + the seq it is current as-of). */
  private async buildSnapshot(
    slug: string,
    incidentId: string,
  ): Promise<{
    incidentId: string;
    throughSeq: number;
    state: Record<string, unknown>;
  }> {
    const timeline = await this.incidents.getTimeline(slug, incidentId);
    const throughSeq = timeline.reduce(
      (max, event) => Math.max(max, event.seq ?? -1),
      -1,
    );
    const projected = await this.incidents.getState(slug, incidentId);
    return {
      incidentId,
      throughSeq,
      state: projected.state ?? {},
    };
  }

  /** Resolves the tenant id for a workspace slug (org is not RLS-scoped). */
  private async resolveTenantId(slug: string): Promise<string | undefined> {
    // #1166: SECURITY DEFINER resolver — see the org-pin lookup above.
    return resolveTenantIdBySlug(this.prisma, slug);
  }

  /**
   * Verifies the native Landfall session JWT (HS256, issuer landfall-core).
   * Also accepts an incident-scoped edge session token (021) and returns its
   * scope so subscribe/resync can enforce it; any other audience fails closed.
   */
  private async verifySession(token: string): Promise<{
    sub: string;
    email: string;
    edge?: EdgeScope;
    issuer?: Principal['issuer'];
    tid?: string;
    amr?: AuthMethod;
    sgen?: number;
  }> {
    // feature 024: accept BOTH a native HS256 session and a Keycloak RS256 token
    // (unified verifier), so a member authenticated via OAuth can open the socket.
    // feature 043 (T004): Keycloak is OPTIONAL — `dev` has none, and its absence
    // must mean "no personnel branch", not a boot failure.
    // feature 043 slice 6 (T076): identical narrowing to the REST guard's, and
    // deliberately built from the same gate class — a socket that accepted a
    // Keycloak credential the REST surface refuses would be exactly the second,
    // divergent verification path SC-010 forbids.
    const kc = this.config.keycloakOptional;
    const principal = await verifyLandfallToken(token, {
      sessionSecret: new TextEncoder().encode(this.config.authSessionSecret),
      ...(kc
        ? {
            keycloak: {
              ...keycloakVerifyInput(kc.url, kc.realm),
              authorize: this.personnelGate().authorizer(),
            },
          }
        : {}),
    });
    // feature 043 (T010): `issuer`/`tid`/`amr`/`sgen` are PROPAGATED, not
    // dropped. The socket path used to discard them exactly as the REST guard
    // did, which is why an org pin could not be asserted here at all.
    return {
      sub: principal.sub,
      email: principal.email ?? '',
      ...(principal.edge ? { edge: principal.edge } : {}),
      issuer: principal.issuer,
      ...(principal.tid ? { tid: principal.tid } : {}),
      ...(principal.amr ? { amr: principal.amr } : {}),
      ...(principal.sgen !== undefined ? { sgen: principal.sgen } : {}),
    };
  }

  /** Reads a handshake value from `auth.<key>` then falls back to `?<key>=`. */
  private readAuthValue(client: Socket, key: string): string | undefined {
    const auth = client.handshake.auth as Record<string, unknown> | undefined;
    const fromAuth = auth?.[key];
    if (typeof fromAuth === 'string' && fromAuth.length > 0) {
      return fromAuth;
    }
    const fromQuery = client.handshake.query?.[key];
    const value = Array.isArray(fromQuery) ? fromQuery[0] : fromQuery;
    return typeof value === 'string' && value.length > 0 ? value : undefined;
  }

  private asId(value: unknown): string | undefined {
    return typeof value === 'string' && value.length > 0 ? value : undefined;
  }

  private asSeq(value: unknown): number {
    return typeof value === 'number' && Number.isFinite(value) ? value : -1;
  }
}
