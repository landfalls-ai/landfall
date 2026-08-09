import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { AuditService } from '@landfall/observability';
import { PrismaService, resolveTenantIdBySlug } from '@landfall/persistence';
import { TRIGGER_EVENT_TYPES } from '@landfall/contracts';
import {
  PluginRegistry,
  type ConnectedPlugin,
  type EntityRef,
  type RawResult,
  type TenantContext,
} from '@landfall/signals';
import { IncidentsService } from '../incidents/incidents.service';
import type { TenantPluginRegistry } from './tenant-plugin-registry';

/** The resolved caller/entity context a plugin invocation for an incident runs under. */
export interface SignalContext {
  ctx: TenantContext;
  entity: EntityRef;
}

/**
 * Tenant-scoped, audited façade over the `@landfall/signals` credential-proxy /
 * plugin registry (feature 002, US2 — RAW-data plugins). `invoke()` routes a
 * provider operation to the requested plugin and returns the RAW provider
 * response envelope (`RawResult`); `listPlugins()` enumerates connected plugins.
 * Each invocation records one audit entry with the source/operation/params (NOT
 * the raw body) plus the graceful-degradation state. It never touches source
 * credentials — the plugins own them.
 */
@Injectable()
export class SignalsService {
  private readonly logger = new Logger(SignalsService.name);

  constructor(
    private readonly registry: PluginRegistry,
    private readonly incidents: IncidentsService,
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  /** The per-organization capability listing (feature 046). The injected
   * `PluginRegistry` is always the tenant-resolving binding in production; this
   * narrows to the subtype rather than adding a second injected dependency, so
   * every existing test that constructs a `SignalsService` with a plain registry
   * still compiles and still exercises `invoke()`. */
  private get tenantRegistry(): TenantPluginRegistry {
    const registry = this.registry as Partial<TenantPluginRegistry>;
    if (typeof registry.listFor !== 'function') {
      throw new Error(
        'SignalsService requires the per-tenant PluginRegistry binding (TenantSignalsModule) to list capabilities.',
      );
    }
    return this.registry as TenantPluginRegistry;
  }

  /**
   * Enumerate the plugins THIS ORGANIZATION has connected, and the read
   * operations each exposes.
   *
   * Feature 046 (FR-033): this took no tenant argument at all, so it enumerated
   * whatever the process-wide registry happened to hold and told every
   * organization about every plugin, configured or not. That matters beyond
   * tidiness — an agent told CloudWatch exists WILL try to use it, spend a turn
   * on a failing call, and then reason about the failure, producing a finding
   * shaped by an error that really just means "this customer never connected
   * AWS". Withholding the capability is cheaper and more truthful than letting
   * the call fail well.
   */
  listPlugins(tenantId: string): Promise<ConnectedPlugin[]> {
    return this.tenantRegistry.listFor(tenantId);
  }

  /**
   * Invoke a plugin read operation and return the RAW provider response envelope.
   * Tenant-scoped via `ctx` and audited. Failures degrade gracefully (the
   * registry returns `partial` + `error` rather than throwing).
   */
  async invoke(
    source: string,
    operation: string,
    params: Record<string, unknown>,
    ctx: TenantContext,
    incidentId?: string,
  ): Promise<RawResult> {
    const result = await this.registry.invoke(source, operation, params, ctx);
    await this.recordInvoke(ctx, source, operation, params, result, incidentId);
    return result;
  }

  /**
   * Resolve the tenant + the entity the incident is about, for the invoke
   * endpoint. The entity is taken from the incident's first timeline event
   * (`incident.triggered`), which carries the resolved `{ kind, id }`. The entity
   * is context/provenance only — it does NOT reshape the provider payload.
   */
  async resolveContext(
    slug: string,
    incidentId: string,
    actorId: string,
  ): Promise<SignalContext> {
    const tenantId = await this.resolveTenantId(slug);
    const timeline = await this.incidents.getTimeline(slug, incidentId);
    const triggered = timeline.find(
      (event) => event.type === TRIGGER_EVENT_TYPES.INCIDENT_TRIGGERED,
    );
    const raw = triggered?.payload?.['entity'] as
      | { kind?: string; id?: string }
      | undefined;

    const entity: EntityRef =
      raw && typeof raw.id === 'string'
        ? { kind: coerceEntityKind(raw.kind), id: raw.id }
        : { kind: 'unknown', id: incidentId };

    return { ctx: { tenantId, actorId }, entity };
  }

  /** Resolve just the tenant for a workspace slug (for the plugins listing). */
  async resolveTenant(slug: string, actorId: string): Promise<TenantContext> {
    const tenantId = await this.resolveTenantId(slug);
    return { tenantId, actorId };
  }

  /** Records a single tenant-scoped audit entry describing the invocation + outcome. */
  private async recordInvoke(
    ctx: TenantContext,
    source: string,
    operation: string,
    params: Record<string, unknown>,
    result: RawResult,
    incidentId?: string,
  ): Promise<void> {
    try {
      await this.audit.record({
        tenantId: ctx.tenantId,
        actorType: 'human',
        actorId: ctx.actorId,
        action: 'signal.invoke',
        targetType: 'signal',
        targetId: `${source}:${operation}`,
        outcome: 'allowed',
        metadata: {
          source,
          operation,
          // Provenance only — never the raw provider body. Round-tripped through
          // JSON so it is a guaranteed-serializable audit value.
          params: JSON.parse(JSON.stringify(params ?? {})),
          ...(incidentId ? { incidentId } : {}),
          // FR-020: an audit record must now also say WHICH of the organization's
          // connections the read went through. Absent means the read did not name
          // one — which is only valid when the organization has exactly one.
          ...(ctx.connectionId ? { connectionId: ctx.connectionId } : {}),
          partial: result.partial ?? false,
          ...(result.error ? { error: result.error } : {}),
        },
      });
    } catch (error) {
      // Auditing is best-effort and must never fail the (read-only) invocation.
      this.logger.warn(
        `Failed to audit signal invocation: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
    }
  }

  /** Resolves the tenant id for a workspace slug (404 if unknown). */
  private async resolveTenantId(slug: string): Promise<string> {
    // Feature 079 (research R9, issue #1156): this was a bare
    // `organization.findUnique({ where: { slug } })` — a PRE-TENANT read, which
    // matches ZERO rows under the least-privilege `landfall_app` role (FORCE
    // RLS, no tenant GUC set yet), so every signals route 404'd on live `dev`
    // for organizations that plainly exist. `resolveTenantIdBySlug` goes
    // through migration 0006's SECURITY DEFINER resolver (with the documented
    // fallback for `db push` schemas where the function does not exist).
    const id = await resolveTenantIdBySlug(this.prisma, slug);
    if (!id) {
      throw new NotFoundException(`Organization not found: ${slug}`);
    }
    return id;
  }
}

/** Narrow an arbitrary payload `kind` string to a known {@link EntityRef} kind. */
function coerceEntityKind(kind: string | undefined): EntityRef['kind'] {
  switch (kind) {
    case 'cloudfront_distribution':
    case 'alb_target_group':
    case 'service':
      return kind;
    default:
      return 'unknown';
  }
}
