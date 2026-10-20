// mcp-gateway.service.ts — THE PER-REQUEST ENFORCEMENT CORE of the hosted
// manager connector (feature 042, absorbing 030; contracts/oauth.md §6).
//
// Every request flows through `resolveScope` before a single byte of incident
// data is read, and the ORDER of its checks is the security property:
//
//   1. verify the CONNECTOR token — connector family only. Not a session token,
//      not a Keycloak token, not an edge token. A session presented here is
//      refused exactly like a random string (SC-010).
//   2. the token's `resource` must equal the resource URL of the endpoint the
//      request actually arrived at — so a credential for organization A cannot
//      be replayed at organization B, nor an org-wide credential at an
//      incident-scoped path.
//   3. the GRANT must be live: not revoked, not expired. Re-read per request,
//      which is what makes revocation effective in seconds rather than in one
//      access-token lifetime (SC-012).
//   4. the organization resolved from the PATH must equal the grant's tenant.
//   5. ACTIVE MEMBERSHIP is re-read from the authoritative record, under
//      `withTenant` and with an explicit tenant filter — never taken from a
//      token claim. This is what makes a departed member lose access
//      immediately (FR-010).
//   6. scope, per capability, in the pure dispatcher.
//
// REFUSALS DO NOT LEAK EXISTENCE (FR-011): an unknown organization and a
// non-member of a real one produce the identical 401 with the identical body,
// so the endpoint is not an organization-enumeration oracle. The reason exists
// in the debug log and the audit record, neither of which the caller can see.

import { Injectable, Logger, UnauthorizedException } from '@nestjs/common';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { AppConfigService } from '@landfall/config';
import { Prisma, PrismaService, resolveTenantIdBySlug, withTenant } from '@landfall/persistence';
import { verifyMcpAccessToken } from '@landfall/auth';
import { AuditService } from '@landfall/observability';
import { isBusinessImpactEnabled } from '../business-impact/business-impact-flag';
import {
  CONNECTOR_INSTRUCTIONS,
  catalogFor,
  dispatchTool,
  type McpScopeName,
  type SessionScope,
  type ToolResult,
  MCP_APP_MIME,
  UI_CANVAS_URI,
  UI_EXTENSION_KEY,
  UI_INCIDENTS_URI,
  UI_RESOURCES,
  UI_ROOM_URI,
  uiResourceFor,
  type ToolDescriptor,
} from '@landfall/mcp-gateway';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import {
  ListToolsRequestSchema,
  CallToolRequestSchema,
  ListResourcesRequestSchema,
  ReadResourceRequestSchema,
  ListPromptsRequestSchema,
  GetPromptRequestSchema,
  McpError,
  type CallToolResult,
} from '@modelcontextprotocol/sdk/types.js';
import { MCP_APP_CANVAS_HTML } from './mcp-app-canvas.generated';
import { MCP_APP_INCIDENTS_HTML } from './mcp-app-incidents.generated';
import { MCP_APP_ROOM_HTML } from './mcp-app-room.generated';
import { McpIncidentReader } from './incident-reader';
import { getBrainPrompt, listBrainPrompts } from './brain-prompts';
import { buildResourceUrl, normalizeResource } from './oauth-provider';

/**
 * ⚠️ THE UNIFORM REFUSAL. Every authentication/authorization failure on the
 * connector returns exactly this — same status, same body — whatever the cause.
 * Two distinguishable refusal shapes on a public endpoint are an enumeration
 * oracle: the shape tells an attacker which check they got past.
 */
export function connectorRefused(): UnauthorizedException {
  return new UnauthorizedException({ error: 'unauthorized' });
}

/**
 * One document per `ui://` URI (specs/20261008-150000-edge-components, review finding
 * 4). Until that feature every URI was answered with the canvas, which was harmless
 * while only one existed and would have drawn the wrong frame the day a second did.
 * Each value is a generated, self-contained build of that frame alone.
 */
export const UI_DOCUMENTS: Readonly<Record<string, string>> = Object.freeze({
  [UI_CANVAS_URI]: MCP_APP_CANVAS_HTML,
  [UI_INCIDENTS_URI]: MCP_APP_INCIDENTS_HTML,
  [UI_ROOM_URI]: MCP_APP_ROOM_HTML,
});

/** The JSON-RPC error code MCP specifies for a resource that does not exist. */
export const RESOURCE_NOT_FOUND = -32002;

/**
 * `resources/read`, as a pure function of the URI and the session's scopes.
 *
 * "Not served here" and "not permitted" are the same answer, so the response never
 * tells an unentitled caller what exists. The answer is MCP's own resource-not-found
 * error rather than a thrown plain `Error`, which the SDK would have reported as an
 * internal error (-32603) with the message as its only clue.
 */
export function readUiResource(
  uri: string,
  scopes: readonly McpScopeName[],
): { contents: Array<{ uri: string; mimeType: string; text: string }> } {
  const descriptor = scopes.includes('mcp:read') ? uiResourceFor(uri) : undefined;
  const text = descriptor ? UI_DOCUMENTS[descriptor.uri] : undefined;
  if (!descriptor || text === undefined) {
    throw new McpError(RESOURCE_NOT_FOUND, 'Resource not found', { uri: uri.slice(0, 200) });
  }
  return { contents: [{ uri: descriptor.uri, mimeType: descriptor.mimeType, text }] };
}

/**
 * One `tools/list` entry. Built field by field, so a descriptor field not named here
 * never reaches the wire, which is how a correct-looking `uiResourceUri` would
 * otherwise have been silently dropped.
 */
export function toolListEntry(t: ToolDescriptor): Record<string, unknown> {
  return {
    name: t.name,
    description: t.description,
    inputSchema: t.inputSchema,
    // MCP's own annotation shape — required by the Connectors Directory
    // submission review ("every tool must include a title plus the
    // applicable readOnlyHint or destructiveHint"). `acknowledge_incident`
    // is the one non-read-only capability, and it is explicitly
    // non-destructive: it appends one attributed event and changes
    // nothing else — never a delete, overwrite, or side effect elsewhere.
    annotations: {
      title: t.title,
      readOnlyHint: t.readOnly,
      ...(t.readOnly ? {} : { destructiveHint: false }),
    },
    // 20260921-160000: the UI resource that renders this tool's result, for a
    // host that implements the extension (three tools since
    // specs/20261008-150000-edge-components FR-10).
    ...(t.uiResourceUri ? { _meta: { ui: { resourceUri: t.uiResourceUri } } } : {}),
  };
}

@Injectable()
export class McpGatewayService {
  private readonly logger = new Logger(McpGatewayService.name);

  constructor(
    private readonly config: AppConfigService,
    private readonly prisma: PrismaService,
    private readonly reader: McpIncidentReader,
    private readonly audit: AuditService,
  ) {
    // ⚠️ FAIL THE BOOT rather than serve a public endpoint whose credential
    // family can be confused with a platform session. This service is only
    // constructed when the gateway is enabled, so a throw here is exactly
    // "startup fails when enabled and misconfigured" (contracts/oauth.md §9).
    this.config.assertMcpGatewayConfig();
  }

  get enabled(): boolean {
    return this.config.mcpGateway.enabled;
  }

  /** The `WWW-Authenticate` challenge clients discover the auth server from.
   * Feature 086: `slug` absent builds the GLOBAL challenge. */
  wwwAuthenticate(slug?: string, incidentNumber?: number): string {
    const base = this.config.publicBaseUrl.replace(/\/$/, '');
    const path =
      slug === undefined
        ? '/mcp'
        : incidentNumber === undefined
          ? `/o/${slug}/mcp`
          : `/o/${slug}/i/${incidentNumber}/mcp`;
    return `Bearer resource_metadata="${base}/.well-known/oauth-protected-resource${path}"`;
  }

  /**
   * Verify the bearer credential and resolve this request's scope. Throws the
   * uniform refusal on anything short of a live, member-backed, correctly-pinned
   * connector credential.
   *
   * Feature 086: `slug` is now OPTIONAL — absent for the global route (`/mcp`,
   * no path segment to name an organization). The organization is then
   * resolved from the GRANT itself (`grant.tenantId`), which is the only
   * source of truth it was ever going to be: the consent-decision step
   * (research D1) already fixed it before this token existed. The per-org
   * path/grant cross-check (step 4 below) has nothing to cross-check against
   * when there is no path — skipping it there is not a weaker check, it is a
   * comparison with no second operand to compare (research D3).
   */
  async resolveScope(
    token: string | undefined,
    slug: string | undefined,
    incidentNumber?: number,
  ): Promise<SessionScope> {
    if (!token) throw connectorRefused();

    const expectedResource = buildResourceUrl(this.config.publicBaseUrl, slug, incidentNumber);

    // (1)+(2) The CONNECTOR family only, bound to THIS resource.
    const principal = await verifyMcpAccessToken(token, {
      secret: new TextEncoder().encode(this.config.mcpGateway.tokenSecret),
      expectedResource,
    }).catch((err: Error) => {
      this.logger.debug(`connector token rejected: ${err.message}`);
      throw connectorRefused();
    });

    // (3) The grant must be LIVE. Read per request — this is revocation.
    // `mcp_grants` is FORCE ROW LEVEL SECURITY (migration 0021) — this bare
    // read matched ZERO rows under the least-privilege `landfall_app` role,
    // turning EVERY real connector request into a refusal (found live
    // 2026-08-29, the actual live request path this whole feature is FOR —
    // the same RLS gap #2021/#2022 already fixed in oauth-provider.ts and
    // mcp-token.service.ts, missed here because this file was never touched
    // by either PR's diff). `principal.tenantId` is the token's own verified
    // `tid` claim, safe to scope on for the same reason as in
    // `McpOAuthProvider.verifyAccessToken`.
    const grant = await withTenant(this.prisma, principal.tenantId, (tx) =>
      tx.mcpGrant.findUnique({ where: { id: principal.grantId } }),
    );
    if (!grant || grant.revokedAt !== null || grant.expiresAt.getTime() <= Date.now()) {
      this.logger.debug('connector grant is revoked, expired or unknown');
      throw connectorRefused();
    }
    if (normalizeResource(grant.resource) !== normalizeResource(expectedResource)) {
      throw connectorRefused();
    }

    let resolvedTenantId: string;
    if (slug !== undefined) {
      // (4) PER-ORG/INCIDENT: the organization from the PATH must be the
      //     grant's tenant. Resolved from the slug, never from a claim.
      //     #1166: through the SECURITY DEFINER resolver — a bare by-slug
      //     read matches zero rows under the `landfall_app` FORCE-RLS role,
      //     which would turn EVERY connector request into a refusal on live
      //     deployments.
      const fromPath = await resolveTenantIdBySlug(this.prisma, slug);
      if (!fromPath || fromPath !== grant.tenantId || fromPath !== principal.tenantId) {
        // An unknown organization and a credential for a different one are
        // the SAME refusal, deliberately (FR-011).
        throw connectorRefused();
      }
      resolvedTenantId = fromPath;
    } else {
      // (4') GLOBAL (feature 086): no path to cross-check. The grant's own
      //      tenant IS the organization — it was fixed at consent-decision
      //      time (research D1) and re-asserted against the token's own
      //      `tenantId` claim, which is the same double-source-agreement the
      //      per-org branch performs, just without a third (path) source.
      if (grant.tenantId !== principal.tenantId) throw connectorRefused();
      resolvedTenantId = grant.tenantId;
    }

    const org = await withTenant(this.prisma, resolvedTenantId, (tx) =>
      tx.organization.findUnique({
        where: { id: resolvedTenantId },
        select: { id: true, name: true, slug: true },
      }),
    );
    if (!org) throw connectorRefused();

    // (5) ACTIVE MEMBERSHIP, re-read from the authoritative record on every
    //     request, under RLS AND with an explicit tenant filter.
    const member = await withTenant(this.prisma, org.id, (tx) =>
      tx.membership.findFirst({
        where: { tenantId: org.id, userId: grant.userId },
        select: { status: true },
      }),
    );
    if (!member || member.status !== 'active') {
      this.logger.debug('connector caller is not an active member of this organization');
      throw connectorRefused();
    }

    const user = await this.prisma.user.findUnique({
      where: { id: grant.userId },
      select: { displayName: true, email: true },
    });

    const scopes = principal.scopes.filter((s): s is McpScopeName =>
      grant.scopes.includes(s),
    );
    if (scopes.length === 0) throw connectorRefused();

    return {
      sub: grant.userId,
      displayName: user?.displayName?.trim() || user?.email?.split('@')[0] || 'Manager',
      kind: 'member',
      tenantId: org.id,
      // The organization's REAL slug either way — for the global route this
      // is looked up from `grant.tenantId`, not taken from a path that does
      // not exist. Downstream readers (`incident-reader.ts`) use this as the
      // real slug to call `IncidentsService` with, so it must never be a
      // placeholder.
      slug: org.slug,
      orgName: org.name,
      scopes,
      grantId: grant.id,
      incidentScope: grant.incidentId ? { incidentId: grant.incidentId } : 'organization',
    };
  }

  /**
   * Handle one MCP Streamable-HTTP request. Auth first; then a per-request MCP
   * server advertising ONLY this session's catalog, dispatching through the pure
   * gate. Stateless — nothing is held between requests, so any replica serves
   * any request (FR-044).
   */
  async handleMcpRequest(
    slug: string | undefined,
    req: IncomingMessage,
    res: ServerResponse,
    token: string | undefined,
    body: unknown,
    incidentNumber?: number,
  ): Promise<void> {
    const scope = await this.resolveScope(token, slug, incidentNumber); // throws → 401
    const chatgptCompat = this.config.mcpGateway.chatgptCompat;

    await this.safeAudit({
      tenantId: scope.tenantId,
      actorId: scope.sub,
      action: 'mcp.session.established',
      targetType: 'organization',
      // `scope.slug` — the real, resolved slug — not the path param, which is
      // absent on the global route (feature 086).
      targetId: scope.slug,
      outcome: 'allowed',
      metadata: { slug: scope.slug, grantId: scope.grantId, scopes: scope.scopes },
    });

    const server = new Server(
      { name: 'landfall-connector', version: '1.0.0' },
      {
        capabilities: {
          tools: {},
          // 20260921-160000 (MCP Apps). BOTH of these are load-bearing and both
          // were missing from the first draft of that feature's plan:
          //
          // `resources` — the SDK's `assertRequestHandlerCapability` THROWS when a
          // handler is registered for a capability that was not declared. Handlers
          // are registered below, inside this per-request path, so omitting it is
          // not a startup failure a smoke test catches: it is a 500 on every
          // connector request, including ordinary tool calls with nothing to do
          // with the UI extension.
          //
          // `extensions` — the UI extension is BILATERAL. A conforming host that
          // sees no server declaration treats every tool as text-only and ignores
          // `_meta.ui` entirely, so without this the whole feature silently does
          // nothing while every test passes. Declaring is safe against this
          // stateless, per-request transport precisely because it is fixed here at
          // construction and carries no session state; INSPECTING the client's
          // capabilities is what cannot work (a `tools/call` POST carries no
          // `initialize`), and this connector never does.
          resources: {},
          // specs/20261002-second-brain-vault: incident memory's skills as
          // prompts. Declared for the same reason `resources` is: the two
          // prompt handlers below are registered on every request, and the
          // SDK throws for a handler whose capability was not declared.
          prompts: {},
          extensions: { [UI_EXTENSION_KEY]: { mimeTypes: [MCP_APP_MIME] } },
        },
        instructions: CONNECTOR_INSTRUCTIONS,
      },
    );

    server.setRequestHandler(ListToolsRequestSchema, async () => ({
      tools: catalogFor(scope.scopes, { chatgptCompat, businessImpact: isBusinessImpactEnabled() }).map(toolListEntry),
    }));

    // 20260921-160000 (MCP Apps): the UI resources. Gated on the same read scope
    // every tool requires. The documents carry NO tenant data: each is a static
    // renderer, and the data arrives separately in the tool result. The gate is here
    // anyway so that embedding data later cannot quietly become an ungated path.
    server.setRequestHandler(ListResourcesRequestSchema, async () => ({
      resources: scope.scopes.includes('mcp:read') ? UI_RESOURCES.map((r) => ({ ...r })) : [],
    }));
    server.setRequestHandler(ReadResourceRequestSchema, async (request) =>
      readUiResource(String((request.params as { uri?: unknown } | undefined)?.uri ?? ''), scope.scopes),
    );

    // specs/20261002-second-brain-vault (FR-014): three of incident memory's skills
    // as prompts, for clients that support prompts. Static text, gated like
    // incident memory's tools (read scope, organization-wide grant): see
    // `brain-prompts.ts`. "Not offered to this session" and "no such prompt"
    // are the same answer.
    server.setRequestHandler(ListPromptsRequestSchema, async () => ({ prompts: listBrainPrompts(scope) }));
    server.setRequestHandler(GetPromptRequestSchema, async (request) => {
      const name = String(request.params?.name ?? '');
      const prompt = getBrainPrompt(scope, name);
      if (!prompt) throw new Error('prompt not found');
      return prompt;
    });

    server.setRequestHandler(CallToolRequestSchema, async (request) => {
      const name = String(request.params?.name ?? '');
      const args = request.params?.arguments;
      const result: ToolResult = await dispatchTool(name, args, scope, this.reader, {
        chatgptCompat,
        // specs/20261017-business-impact-v2: get_business_status exists only while business impact is on.
        businessImpact: isBusinessImpactEnabled(),
        // specs/20261008-150000-edge-components (FR-10): the web origin a frame may
        // build a link to the organization's incidents page from.
        webBaseUrl: this.config.webBaseUrl,
      });
      await this.safeAudit({
        tenantId: scope.tenantId,
        actorId: scope.sub,
        action: 'mcp.tool.call',
        targetType: 'incident',
        // The human-readable reference, never a raw id — the audit trail is
        // subject to the same identity guardrail as the response.
        targetId: readIncidentArg(args),
        outcome: result.isError ? 'denied' : 'allowed',
        metadata: { tool: name, slug, grantId: scope.grantId },
      });
      return result as unknown as CallToolResult;
    });

    const transport = new StreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
      enableJsonResponse: true,
    });
    res.on('close', () => {
      void transport.close();
      void server.close();
    });
    await server.connect(transport);
    await transport.handleRequest(req, res, body);
  }

  /** Best-effort audit write. Never fails the request; never records a secret. */
  private async safeAudit(entry: {
    tenantId: string;
    actorId: string;
    action: string;
    targetType: string;
    targetId: string | null;
    outcome: 'allowed' | 'denied';
    metadata: Record<string, unknown>;
  }): Promise<void> {
    try {
      await this.audit.record({
        tenantId: entry.tenantId,
        actorType: 'human',
        actorId: entry.actorId,
        action: entry.action,
        targetType: entry.targetType,
        targetId: entry.targetId,
        outcome: entry.outcome,
        metadata: entry.metadata as Prisma.InputJsonValue,
      });
    } catch (err) {
      this.logger.debug(`audit write failed (non-fatal): ${(err as Error).message}`);
    }
  }
}

/** The human-readable incident reference from a tool call, for the audit row. */
function readIncidentArg(args: unknown): string | null {
  if (!args || typeof args !== 'object') return null;
  const v = (args as Record<string, unknown>)['incident'];
  return typeof v === 'string' ? v.slice(0, 120) : null;
}
