// cluster-agent-admin.service.ts: an administrator's side of a cluster connection
// (specs/20261003-020000-k8s-cluster-agent, task S3; FR-001, FR-003, FR-006).
//
//   mint     a fresh token for a connection, shown once with the `helm install` command.
//            When the connection already has a live token this is a ROTATION: the old hash
//            stays valid for 24 h (`previous_hash` / `previous_valid_until`) so the agent
//            can be updated without a gap, and the binding to the cluster is kept.
//   revoke   the live token stops being accepted at the agent's next call; the card says
//            Revoked. Minting again afterwards starts a new token (and a new binding).
//   rebind   clears the binding, for a cluster rebuilt or restored (its kube-system UID
//            changed). The next agent to register with the token binds it.
//   list     every cluster connection with its six-state liveness, versions and token facts.
import { Injectable, NotFoundException } from '@nestjs/common';
import { AppConfigService } from '@landfall/config';
import { PrismaService, resolveTenantIdBySlug, withTenant } from '@landfall/persistence';
import type { ClusterAgentState } from '@landfall/integrations';
import { AgentLivenessStore, deriveAgentState, type AgentMeta } from './agent-liveness';
import { AGENT_MODULE, AGENT_PRODUCT, type AgentIntegrationId } from './agent-integrations';
import {
  AGENT_TOKEN_ROTATION_OVERLAP_MS,
  hashAgentToken,
  installInstructions,
  lastFourOf,
  mintAgentToken,
  type InstallInstructions,
} from './agent-token';


export interface MintedAgentToken extends InstallInstructions {
  /** The token itself. Returned once, never again. */
  token: string;
  lastFour: string;
  /** True when a live token was replaced; the old one keeps working until `previousValidUntil`. */
  rotated: boolean;
  previousValidUntil?: string;
}

/** One cluster connection as the Integrations card shows it. Never a token. */
export interface ClusterConnectionView {
  connectionId: string;
  label?: string;
  clusterName?: string;
  state: ClusterAgentState;
  lastSeenAt?: string;
  reason?: string;
  agentVersion?: string;
  kubernetesVersion?: string;
  nodeCount?: number;
  logs?: boolean;
  /** For a MySQL agent: each database it reads, as its last heartbeat reported it. */
  databases?: Array<{ id: string; state: string; reason?: string }>;
  token: {
    live: boolean;
    lastFour?: string;
    createdAt?: string;
    lastUsedAt?: string;
    /** First 8 characters of the bound identity (the kube-system namespace UID), when bound. */
    boundTo?: string;
    previousValidUntil?: string;
  };
}

/** The API base an agent dials: the configured one, or the administrator's own request's origin. */
export function agentApiUrlFor(configured: string, headers: Record<string, string | string[] | undefined>): string {
  if (configured) return configured;
  const first = (v: string | string[] | undefined): string | undefined => (Array.isArray(v) ? v[0] : v)?.split(',')[0]?.trim();
  const proto = first(headers['x-forwarded-proto']) || 'http';
  const host = first(headers['x-forwarded-host']) || first(headers['host']) || 'localhost:3001';
  return `${proto}://${host}`.replace(/\/+$/, '');
}

function nameOf(integrationId: AgentIntegrationId, nonSecrets: unknown): string | undefined {
  const v = (nonSecrets as Record<string, unknown> | null)?.[integrationId === 'mysql' ? 'name' : 'clusterName'];
  return typeof v === 'string' && v.trim() ? v.trim() : undefined;
}

function shortBound(bound: string | null): string | undefined {
  if (!bound) return undefined;
  const value = bound.slice(bound.indexOf(':') + 1);
  return value.slice(0, 8);
}

@Injectable()
export class ClusterAgentAdminService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly liveness: AgentLivenessStore,
    private readonly config: AppConfigService,
  ) {}

  private async tenantOf(slug: string): Promise<string> {
    const tenantId = await resolveTenantIdBySlug(this.prisma, slug);
    if (!tenantId) throw new NotFoundException(`Organization not found: ${slug}`);
    return tenantId;
  }

  /** The connection must be a configured, organization-level cluster connection. */
  private async connection(tenantId: string, integrationId: AgentIntegrationId, connectionId: string) {
    const row = await withTenant(this.prisma, tenantId, (tx) =>
      tx.integrationConfig.findFirst({
        where: { tenantId, integrationId, connectionId, configured: true, scopeIncidentId: null },
        select: { connectionId: true, label: true, nonSecrets: true },
      }),
    );
    if (!row) throw new NotFoundException(`no ${integrationId === 'mysql' ? 'MySQL' : 'Kubernetes'} connection "${connectionId}" for this organization`);
    return row;
  }

  async mint(
    slug: string,
    connectionId: string,
    actor: string,
    headers: Record<string, string | string[] | undefined>,
    now = new Date(),
    integrationId: AgentIntegrationId = 'kubernetes',
  ): Promise<MintedAgentToken> {
    const tenantId = await this.tenantOf(slug);
    const row = await this.connection(tenantId, integrationId, connectionId);
    const token = mintAgentToken();
    const tokenHash = hashAgentToken(token);
    const lastFour = lastFourOf(token);
    const outcome = await withTenant(this.prisma, tenantId, async (tx) => {
      const live = await tx.integrationAgentToken.findFirst({
        where: { tenantId, integrationId, connectionId, revokedAt: null },
        select: { id: true, tokenHash: true },
      });
      if (live) {
        const previousValidUntil = new Date(now.getTime() + AGENT_TOKEN_ROTATION_OVERLAP_MS);
        await tx.integrationAgentToken.update({
          where: { id: live.id },
          data: { tokenHash, lastFour, previousHash: live.tokenHash, previousValidUntil, createdBy: actor, createdAt: now },
        });
        return { rotated: true as const, previousValidUntil };
      }
      await tx.integrationAgentToken.create({
        data: { tenantId, integrationId, connectionId, tokenHash, lastFour, createdBy: actor, createdAt: now },
      });
      return { rotated: false as const };
    });
    if (!outcome.rotated) await this.liveness.reset(tenantId, integrationId, connectionId);
    const apiUrl = agentApiUrlFor(this.config.clusterAgentApiUrl, headers);
    return {
      token,
      lastFour,
      rotated: outcome.rotated,
      ...(outcome.rotated ? { previousValidUntil: outcome.previousValidUntil.toISOString() } : {}),
      ...installInstructions(apiUrl, connectionId, token, integrationId, nameOf(integrationId, row.nonSecrets)),
    };
  }

  async revoke(slug: string, connectionId: string, now = new Date(), integrationId: AgentIntegrationId = 'kubernetes'): Promise<{ revoked: boolean }> {
    const tenantId = await this.tenantOf(slug);
    await this.connection(tenantId, integrationId, connectionId);
    const { count } = await withTenant(this.prisma, tenantId, (tx) =>
      tx.integrationAgentToken.updateMany({
        where: { tenantId, integrationId, connectionId, revokedAt: null },
        data: { revokedAt: now },
      }),
    );
    if (count > 0) await this.liveness.revoked(tenantId, integrationId, connectionId);
    return { revoked: count > 0 };
  }

  async rebind(slug: string, connectionId: string, integrationId: AgentIntegrationId = 'kubernetes'): Promise<{ rebound: true }> {
    const tenantId = await this.tenantOf(slug);
    await this.connection(tenantId, integrationId, connectionId);
    const { count } = await withTenant(this.prisma, tenantId, (tx) =>
      tx.integrationAgentToken.updateMany({
        where: { tenantId, integrationId, connectionId, revokedAt: null },
        data: { boundIdentity: null },
      }),
    );
    if (count === 0) throw new NotFoundException(`the ${AGENT_PRODUCT[integrationId]} connection "${connectionId}" has no live agent token`);
    return { rebound: true };
  }

  async list(slug: string, nowMs = Date.now(), integrationId: AgentIntegrationId = 'kubernetes'): Promise<{ clusters: ClusterConnectionView[] }> {
    const tenantId = await this.tenantOf(slug);
    const { configs, tokens } = await withTenant(this.prisma, tenantId, async (tx) => ({
      configs: await tx.integrationConfig.findMany({
        where: { tenantId, integrationId, configured: true, scopeIncidentId: null },
        select: { connectionId: true, label: true, nonSecrets: true, agentState: true, lastSeenAt: true, agentMeta: true },
        orderBy: { connectionId: 'asc' },
      }),
      tokens: await tx.integrationAgentToken.findMany({
        where: { tenantId, integrationId, revokedAt: null },
        select: { connectionId: true, lastFour: true, createdAt: true, lastUsedAt: true, boundIdentity: true, previousValidUntil: true },
      }),
    }));
    const clusters: ClusterConnectionView[] = [];
    for (const c of configs) {
      const record = await this.liveness.record(tenantId, integrationId, c.connectionId);
      const live = deriveAgentState(c, record, nowMs);
      const meta = (c.agentMeta && typeof c.agentMeta === 'object' && !Array.isArray(c.agentMeta) ? c.agentMeta : {}) as AgentMeta;
      const token = tokens.find((t) => t.connectionId === c.connectionId);
      const nonSecrets = (c.nonSecrets ?? {}) as Record<string, unknown>;
      const kubernetesModule = meta.modules?.find((m) => m.name === AGENT_MODULE[integrationId]);
      const fresh = live.state === 'connected' || live.state === 'degraded';
      const databases =
        integrationId === 'mysql' && fresh && record?.targets
          ? record.targets.filter((t) => t.module === 'mysql').map((t) => ({ id: t.id, state: t.state, ...(t.reason ? { reason: t.reason } : {}) }))
          : undefined;
      clusters.push({
        connectionId: c.connectionId,
        ...(c.label ? { label: c.label } : {}),
        ...(typeof nonSecrets['clusterName'] === 'string' ? { clusterName: nonSecrets['clusterName'] } : {}),
        ...(typeof nonSecrets['name'] === 'string' ? { clusterName: nonSecrets['name'] } : {}),
        ...(databases ? { databases } : {}),
        // A connection that never had a token is waiting for one: "never".
        ...live,
        ...(meta.agent?.version ? { agentVersion: meta.agent.version } : {}),
        ...(meta.kubernetes?.version ? { kubernetesVersion: meta.kubernetes.version } : {}),
        ...(typeof meta.kubernetes?.nodeCount === 'number' ? { nodeCount: meta.kubernetes.nodeCount } : {}),
        ...(kubernetesModule && integrationId === 'kubernetes' ? { logs: kubernetesModule.logs } : {}),
        token: token
          ? {
              live: true,
              lastFour: token.lastFour,
              createdAt: token.createdAt.toISOString(),
              ...(token.lastUsedAt ? { lastUsedAt: token.lastUsedAt.toISOString() } : {}),
              ...(token.boundIdentity ? { boundTo: shortBound(token.boundIdentity) } : {}),
              ...(token.previousValidUntil && token.previousValidUntil.getTime() > nowMs
                ? { previousValidUntil: token.previousValidUntil.toISOString() }
                : {}),
            }
          : { live: false },
      });
    }
    return { clusters };
  }
}
