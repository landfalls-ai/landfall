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
import { incidentRoom, RealtimePublisher } from './realtime.publisher';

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
  ) {}

  private personnelGate(): KeycloakPersonnelGate {
    this.keycloakGate ??= new KeycloakPersonnelGate(this.prisma, this.config);
    return this.keycloakGate;
  }

  /** Bind the namespace server into the publisher so appends can fan out. */
  afterInit(server: Namespace): void {
    this.publisher.bind(server);
  }

  /**
   * Authenticate the handshake. A missing/invalid token or unknown slug/
   * membership emits `error` and disconnects; a valid one stashes the caller +
   * tenant slug on the socket for subsequent messages.
   */
  async handleConnection(client: Socket): Promise<void> {
    try {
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
      client.data = state;
    } catch (error) {
      this.logger.debug(
        `Rejecting WS connection: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
      // Uniform with the REST surface (FR-029): the socket refusal says the
      // same thing for a missing token, a bad signature, a wrong-incident edge
      // session and a cross-organization pin.
      client.emit('error', {
        code: 'unauthorized',
        message: 'authentication_failed',
      });
      client.disconnect(true);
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
    if (!state) {
      client.emit('error', { code: 'unauthorized', message: 'Not authenticated' });
      return;
    }

    const tenantId = await this.authorize(client, state, incidentId);
    if (!tenantId) {
      return;
    }

    await client.join(incidentRoom(tenantId, incidentId));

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
    if (!incidentId || !state) {
      return;
    }
    const tenantId = await this.resolveTenantId(state.slug);
    if (tenantId) {
      await client.leave(incidentRoom(tenantId, incidentId));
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
    if (!state) {
      client.emit('error', { code: 'unauthorized', message: 'Not authenticated' });
      return;
    }

    const tenantId = await this.authorize(client, state, incidentId);
    if (!tenantId) {
      return;
    }

    // Rejoin first so no live event appended during replay is lost.
    await client.join(incidentRoom(tenantId, incidentId));

    const timeline = await this.incidents.getTimeline(state.slug, incidentId);
    for (const event of timeline) {
      if ((event.seq ?? -1) > sinceSeq) {
        client.emit('incident.event', event);
      }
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

    const authorized = await withTenant(this.prisma, tenantId, async (tx) => {
      const membership = await tx.membership.findUnique({
        where: { tenantId_userId: { tenantId, userId: state.sub } },
        select: { status: true },
      });
      if (!membership || membership.status !== 'active') {
        return false;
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
