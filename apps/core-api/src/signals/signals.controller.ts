import {
  Body,
  Controller,
  ForbiddenException,
  Get,
  Param,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { PoliciesGuard, RequirePermission } from '@landfall/auth';
import type { ConnectedPlugin, RawResult } from '@landfall/signals';
import {
  SessionAuthGuard,
  type SessionRequest,
} from '../onboarding/session-auth.guard';
import { SignalsService, type CallAttribution } from './signals.service';
import { SignalsProxyGrantService } from './signals-proxy-grant.service';
import { isIncidentOpen } from './incident-open.util';
import { PrismaService } from '@landfall/persistence';

/** Request body for a plugin invocation: a provider operation + provider-shaped params. */
interface InvokeBody {
  operation: string;
  params?: Record<string, unknown>;
  /** Feature 046 (FR-023): which of the organization's connections for this
   * source to read. Required when the organization has more than one — omitting
   * it is refused as `ambiguous` rather than guessed, and naming one that does
   * not exist is an error rather than a fallback. */
  connectionId?: string;
  /** Feature 079 (FR-013): which declared member account of a management
   * connection to read. An undeclared account is refused (`unknown-account`),
   * never served from the management account instead. */
  accountId?: string;
  /** Feature 20260823-105523: required when the caller is an edge/guest
   * session — the server-issued instance id from `join`, checked against a
   * live `SignalsProxyGrant` before this call reaches the provider. */
  agentInstanceId?: string;
}

/** The one refusal every proxy-scope check below throws — a real, visible
 * reason (FR-007/FR-008), never a silent narrow/degrade, and never conflated
 * with a provider-side failure (which still produces a `partial: true`
 * `RawResult`, unchanged). Unlike `WidgetDataController`'s deliberately
 * reason-free refusal (that endpoint is reachable with only a short-lived
 * bearer token, no session), this route already requires a verified session
 * — a real 403 here is not a new enumeration oracle. */
function outOfScope(): ForbiddenException {
  return new ForbiddenException('out-of-scope');
}

/**
 * Read-only, tenant-scoped telemetry plugin endpoints (feature 002, US2 —
 * RAW-data plugins). Per contracts/signals-query.md:
 *
 *   GET  /o/:slug/plugins                                  — list connected plugins + ops
 *   POST /o/:slug/incidents/:id/plugins/:source/invoke     — { operation, params } → RawResult
 *
 * Guards run in order: {@link SessionAuthGuard} verifies the native session JWT,
 * then {@link PoliciesGuard} checks active `member` on the org (tenant resolved
 * from `:slug`). The invoke only *reads* from the provider — the POST verb is
 * transport, not a mutation of provider state (FR-007/FR-022). The response is
 * the `RawResult` envelope as-is; the platform does not reshape the payload.
 *
 * Feature 20260823-105523: `PoliciesGuard` has an edge-session short-circuit
 * (feature 024) that matches THIS route's `:id` param and grants access
 * without an OpenFGA `member` check — which a war-room GUEST (no
 * organization membership at all) could reach and, before this feature, use
 * to read anything the org has connected. `invoke` below adds an explicit
 * `SignalsProxyGrant` check for any edge-session caller, ahead of the
 * existing call into `SignalsService.invoke` — closing that gap without
 * touching the guard itself (which other edge routes, e.g. chat/timeline
 * contribution, legitimately still rely on).
 */
@Controller('o/:slug')
@UseGuards(SessionAuthGuard, PoliciesGuard)
@RequirePermission('member', { objectType: 'organization', param: 'slug' })
export class SignalsController {
  constructor(
    private readonly signals: SignalsService,
    private readonly signalsProxyGrants: SignalsProxyGrantService,
    private readonly prisma: PrismaService,
  ) {}

  @Get('plugins')
  async listPlugins(
    @Param('slug') slug: string,
    @Req() req: SessionRequest,
  ): Promise<{ plugins: ConnectedPlugin[] }> {
    // Resolve (and thereby validate) the tenant for the slug, then list only what
    // THIS organization has configured (FR-033) — not whatever the process
    // happens to be connected to, which is what this used to return.
    const { tenantId } = await this.signals.resolveTenant(slug, req.user!.sub);
    return { plugins: await this.signals.listPlugins(tenantId) };
  }

  /**
   * 20260906-204144-data-source-sdk (T019, User Story 1; research R4;
   * contracts/platform-api.md): the incident-scoped catalog for a JOINING
   * agent (Edge tool server, hosted connector, CLI follow-up).
   *
   * `GET /o/:slug/plugins` above stays for humans and the web. This route
   * exists because a joining agent authenticates with an edge session, and
   * `PoliciesGuard` short-circuits an edge session ONLY on a route that
   * carries the session's own `:id`. That short-circuit also means a war-room
   * guest or a revoked instance would reach this handler, so it applies the
   * SAME two checks `invoke` below applies, in the same order, with the same
   * audit and timeline denial records: a live `SignalsProxyGrant` for an edge
   * caller (`agentInstanceId` is required, as a query param on a GET), then
   * `isIncidentOpen` for every caller. The denial is recorded with the
   * pseudo operation `catalog` under source `*` so a reviewer finds "listed
   * the catalog" beside "read from a source" in one place.
   */
  @Get('incidents/:id/plugins')
  async listIncidentPlugins(
    @Param('slug') slug: string,
    @Param('id') id: string,
    @Query('agentInstanceId') agentInstanceId: string | undefined,
    @Req() req: SessionRequest,
  ): Promise<ConnectedPlugin[]> {
    const { ctx } = await this.signals.resolveContext(slug, id, req.user!.sub);
    const CATALOG_SOURCE = '*';
    const CATALOG_OPERATION = 'catalog';

    const attribution: CallAttribution | undefined =
      req.user!.edge && typeof agentInstanceId === 'string' && agentInstanceId !== ''
        ? { agentInstanceId }
        : undefined;

    if (req.user!.edge) {
      const live =
        !!attribution &&
        (await this.signalsProxyGrants.isLive(ctx.tenantId, id, req.user!.sub, attribution.agentInstanceId));
      if (!live) {
        await this.signals.recordDenied(ctx, CATALOG_SOURCE, CATALOG_OPERATION, {}, 'no-live-grant', id, attribution);
        await this.signals.appendDeniedTimelineEvent(slug, id, {
          humanActorId: ctx.actorId,
          agentInstanceId: attribution?.agentInstanceId,
          source: CATALOG_SOURCE,
          operation: CATALOG_OPERATION,
          reason: 'no-live-grant',
        });
        throw outOfScope();
      }
    }

    if (!(await isIncidentOpen(this.prisma, ctx.tenantId, id))) {
      // Same synchronous sweep as `invoke`: the first call that discovers the
      // incident is resolved durably revokes every grant for it.
      await this.signalsProxyGrants.revokeAllForIncident(ctx.tenantId, id);
      await this.signals.recordDenied(ctx, CATALOG_SOURCE, CATALOG_OPERATION, {}, 'incident-not-open', id, attribution);
      await this.signals.appendDeniedTimelineEvent(slug, id, {
        humanActorId: ctx.actorId,
        agentInstanceId: attribution?.agentInstanceId,
        source: CATALOG_SOURCE,
        operation: CATALOG_OPERATION,
        reason: 'incident-not-open',
      });
      throw outOfScope();
    }

    // The bare array, per contracts/platform-api.md; the human route above
    // keeps its `{ plugins }` envelope for the web client that already reads it.
    //
    // specs/20260921-101054-war-room-chat-context (T041, FR-024): when the
    // room has attached one or more sources, THIS incident's catalog is those
    // integrations' entries only (one named connection's, when the attachment
    // names one); with none attached it is the whole catalog. The org route
    // above stays unfiltered (it is not incident-scoped). The bare-array
    // contract (`signals-catalog-route.integration-spec.ts` asserts it, and the
    // Go CLI and the Edge daemon both parse it) leaves no place to ride the
    // window on this response; agents read the window from `get_brief`'s
    // `attachments` instead.
    return this.signals.incidentCatalog(ctx.tenantId, id);
  }

  @Post('incidents/:id/plugins/:source/invoke')
  async invoke(
    @Param('slug') slug: string,
    @Param('id') id: string,
    @Param('source') source: string,
    @Body() body: InvokeBody,
    @Req() req: SessionRequest,
  ): Promise<RawResult> {
    const { ctx } = await this.signals.resolveContext(slug, id, req.user!.sub);

    // Feature 20260823-105523 (FR-004, User Story 2): present iff an edge
    // investigator's agent — not the human directly — is placing this call.
    // Threaded into both the eventual audit write (allowed or denied) and,
    // when present, the grant check below.
    const attribution: CallAttribution | undefined = req.user!.edge && body.agentInstanceId
      ? { agentInstanceId: body.agentInstanceId }
      : undefined;

    // Feature 20260823-105523 (FR-001/FR-002/FR-005/FR-006, spec.md Edge Case
    // "a call from an agent that isn't tied to any active human war-room
    // membership"): an edge-session caller (member OR guest) must carry a
    // live proxied-signals grant for THIS exact (tenant, incident, human,
    // agent instance) tuple. An ordinary logged-in member calling this route
    // directly (not through an edge session) is unaffected — they continue
    // to rely on the existing OpenFGA `member` check `PoliciesGuard` already
    // performs for non-edge callers.
    if (req.user!.edge) {
      const live =
        !!attribution &&
        (await this.signalsProxyGrants.isLive(ctx.tenantId, id, req.user!.sub, attribution.agentInstanceId));
      if (!live) {
        await this.signals.recordDenied(ctx, source, body.operation, body.params ?? {}, 'no-live-grant', id, attribution);
        await this.signals.appendDeniedTimelineEvent(slug, id, {
          humanActorId: ctx.actorId,
          agentInstanceId: attribution?.agentInstanceId,
          source,
          operation: body.operation,
          reason: 'no-live-grant',
        });
        throw outOfScope();
      }
    }

    // FR-005/SC-003: the primary, per-request enforcement for incident-
    // lifecycle revocation — checked for EVERY caller (edge or not), not only
    // the edge-session branch above, since a resolved incident should refuse
    // proxied reads regardless of how the caller is authorized.
    if (!(await isIncidentOpen(this.prisma, ctx.tenantId, id))) {
      // FR-011: a reopened incident must not revive a grant from the earlier
      // period. The NATS incident-resolve listener (defense-in-depth) sets
      // `revokedAt` too, but its timing is not guaranteed — a reopen that
      // races ahead of it would otherwise find the OLD grant still `revokedAt:
      // null` and let it through. Revoking synchronously, right here, the
      // first time ANY call discovers the incident is resolved, closes that
      // race: by the time this incident could possibly reopen, every grant
      // for it is already durably revoked, independent of listener timing.
      await this.signalsProxyGrants.revokeAllForIncident(ctx.tenantId, id);
      await this.signals.recordDenied(ctx, source, body.operation, body.params ?? {}, 'incident-not-open', id, attribution);
      await this.signals.appendDeniedTimelineEvent(slug, id, {
        humanActorId: ctx.actorId,
        agentInstanceId: attribution?.agentInstanceId,
        source,
        operation: body.operation,
        reason: 'incident-not-open',
      });
      throw outOfScope();
    }

    // The room's scope (the sources people attached to it) applies to the
    // read exactly as it applies to the catalog above, so a source the
    // catalog does not list cannot be read by naming it anyway. A refusal is
    // answered in the same `partial` + `error` envelope an unconfigured or
    // uninstalled source already gets from `TenantPluginRegistry.invoke`,
    // not a 403: it is a catalog-shaped "not available here", not an
    // authorization failure, and the envelope is what every client (the Edge
    // daemon, the Go CLI) already hands the agent verbatim, so the reason
    // reaches it in words. It is audited as a denial; no timeline event,
    // because it is the agent's own wrong turn, not something the room has
    // to act on. A source the organization never connected (or a connection
    // it does not have) is never refused on scope grounds, since nobody could
    // attach it: the read goes on and the credential resolver refuses it in
    // its own words, exactly as in a room with nothing attached.
    const params = body.params ?? {};
    const scoped = await this.signals.checkIncidentRead(ctx, id, source, body.connectionId);
    if (!scoped.allowed) {
      await this.signals.recordDenied(ctx, source, body.operation, params, scoped.code, id, attribution);
      return {
        source,
        operation: body.operation,
        params,
        fetchedAt: new Date().toISOString(),
        raw: undefined,
        partial: true,
        error: scoped.reason,
      };
    }

    return this.signals.invoke(
      source,
      body.operation,
      params,
      // The connection (and, 079, the member account) ride on the CONTEXT,
      // never in `params` — params are passed verbatim to the provider SDK, so
      // a scoping decision must not travel in them (research D2). When the
      // room attached exactly one connection for this source's integration
      // and the caller named none, the read goes to that one.
      {
        ...ctx,
        ...(scoped.connectionId ? { connectionId: scoped.connectionId } : {}),
        ...(body.accountId ? { accountId: body.accountId } : {}),
      },
      id,
      attribution,
    );
  }
}
