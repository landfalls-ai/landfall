import { Logger } from '@nestjs/common';
import {
  OnGatewayConnection,
  OnGatewayInit,
  SubscribeMessage,
  WebSocketGateway,
} from '@nestjs/websockets';
import { AppConfigService } from '@landfall/config';
import { PrismaService, withTenant } from '@landfall/persistence';
import { jwtVerify } from 'jose';
import type { Namespace, Socket } from 'socket.io';
import {
  edgeScopeFromClaims,
  LANDFALL_SESSION_ISSUER,
  type EdgeScope,
} from '../onboarding/session-auth.guard';
import { IncidentsService } from '../incidents/incidents.service';
import { incidentRoom, RealtimePublisher } from './realtime.publisher';

/** Verified session identity + tenant context stashed on the socket. */
interface SocketState {
  sub: string;
  email: string;
  slug: string;
  /** Present iff the socket authenticated with an incident-scoped edge token (021). */
  edge?: EdgeScope;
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
  cors: { origin: true },
})
export class RealtimeGateway implements OnGatewayInit, OnGatewayConnection {
  private readonly logger = new Logger(RealtimeGateway.name);

  constructor(
    private readonly config: AppConfigService,
    private readonly prisma: PrismaService,
    private readonly incidents: IncidentsService,
    private readonly publisher: RealtimePublisher,
  ) {}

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
      const state: SocketState = { ...identity, slug };
      client.data = state;
    } catch (error) {
      this.logger.debug(
        `Rejecting WS connection: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
      client.emit('error', {
        code: 'unauthorized',
        message: 'Invalid session token',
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
    const org = await this.prisma.organization.findUnique({
      where: { slug },
      select: { id: true },
    });
    return org?.id;
  }

  /**
   * Verifies the native Landfall session JWT (HS256, issuer landfall-core).
   * Also accepts an incident-scoped edge session token (021) and returns its
   * scope so subscribe/resync can enforce it; any other audience fails closed.
   */
  private async verifySession(
    token: string,
  ): Promise<{ sub: string; email: string; edge?: EdgeScope }> {
    const secret = new TextEncoder().encode(this.config.authSessionSecret);
    const { payload } = await jwtVerify(token, secret, {
      issuer: LANDFALL_SESSION_ISSUER,
    });
    if (!payload.sub || typeof payload['email'] !== 'string') {
      throw new Error('session token is missing sub/email claims');
    }
    const scope = edgeScopeFromClaims(payload as Record<string, unknown>);
    if (scope === 'invalid') {
      throw new Error('token audience/scope is not a valid session');
    }
    return { sub: payload.sub, email: payload['email'], ...(scope ? { edge: scope } : {}) };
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
