import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { AuditService } from '@landfall/observability';
import { PrismaService, resolveTenantIdBySlug } from '@landfall/persistence';
import { TRIGGER_EVENT_TYPES } from '@landfall/contracts';
import {
  PluginRegistry,
  type ConnectedPlugin,
  type EntityRef,
  type RawResult,
  type SourcePlugin,
  type TenantContext,
} from '@landfall/signals';
import { projectAttachments, type FrameEvent } from '@landfall/context-frame';
import { IncidentsService } from '../incidents/incidents.service';
import type { TenantPluginRegistry } from './tenant-plugin-registry';

/**
 * specs/20260921-101054-war-room-chat-context (T041, research R8, FR-024):
 * what the room has pinned that narrows a signal read — the attached `source`
 * ids and the live time window. `null` when the room has attached neither.
 */
export interface CatalogScope {
  /** The `source` ids of every live `source` attachment; absent when none. */
  sources?: Set<string>;
  /** The live `window` attachment (at most one, per `projectAttachments`). */
  window?: { since: string; until: string };
}

/** The scoped view of a catalog: the entries whose `source` is attached when
 * any source is, the whole catalog otherwise (an incident with only a window
 * pinned still sees every source). Pure; exported for the controller spec. */
export function applyCatalogScope(plugins: ConnectedPlugin[], scope: CatalogScope | null): ConnectedPlugin[] {
  if (!scope?.sources?.size) return plugins;
  return plugins.filter((p) => scope.sources!.has(p.source));
}

/** The resolved caller/entity context a plugin invocation for an incident runs under. */
export interface SignalContext {
  ctx: TenantContext;
  entity: EntityRef;
}

/**
 * Feature 20260823-105523 (FR-004, User Story 2): who ACTUALLY placed a
 * proxied call, when it wasn't the human directly. Absent means the call came
 * from a human driving the UI/session directly — `ctx.actorId` alone is the
 * full story. Present means an edge investigator's agent placed it; the
 * human who authorized it (via their war-room presence) is still `ctx.actorId`,
 * carried into the audit metadata alongside the agent so both survive in one
 * record (mirrors how `mcp-gateway.service.ts` already puts `{tool, grantId}`
 * in `metadata` rather than splitting one entry's single `actorId` slot).
 */
export interface CallAttribution {
  agentInstanceId: string;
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
   * specs/20260921-101054-war-room-chat-context (T041): the room's catalog
   * scope, folded by `projectAttachments` over the incident's own
   * `context.attached` / `context.detached` rows (a type-filtered read, the
   * push-down `getTimelineByTenant` already offers). `null` when nothing that
   * narrows a read is attached, so a caller can tell "unscoped" from "scoped
   * to nothing". A `source` attachment that names a connection still scopes
   * by source id: the catalog lists one entry per connection and the agent
   * picks the connection on the invoke, as before.
   */
  async scopeFor(tenantId: string, incidentId: string): Promise<CatalogScope | null> {
    const rows = (await this.incidents.getTimelineByTenant(tenantId, incidentId, undefined, [
      'context.attached',
      'context.detached',
    ])) as unknown as FrameEvent[];
    const attachments = projectAttachments(rows);
    const sources = new Set<string>();
    let window: CatalogScope['window'];
    for (const a of attachments) {
      if (a.kind === 'source' && a.ref['source']) sources.add(a.ref['source']);
      if (a.kind === 'window' && a.ref['since'] && a.ref['until']) window = { since: a.ref['since'], until: a.ref['until'] };
    }
    if (!sources.size && !window) return null;
    return { ...(sources.size ? { sources } : {}), ...(window ? { window } : {}) };
  }

  /**
   * 20260906-204144-data-source-sdk (T034): the organization's plugin instance for `source`
   * (its capability objects and shape adapters), or the refusal reason. Resolves through
   * the per-tenant registry (`TenantPluginRegistry.pluginFor`, itself over
   * `TenantCredentialResolver.resolve`); a plain process-wide registry, as some unit tests
   * bind, answers from its own `get()`. Consumers: the live-data discovery ports and, in
   * T045-T047, the dashboard engine, the watcher and live metrics.
   */
  async pluginFor(ctx: TenantContext, source: string): Promise<{ plugin: SourcePlugin } | { reason: string }> {
    const registry = this.registry as Partial<TenantPluginRegistry>;
    if (typeof registry.pluginFor === 'function') {
      return registry.pluginFor(ctx, source);
    }
    const plugin = this.registry.get(source);
    return plugin ? { plugin } : { reason: `unknown-source: no telemetry source "${source}"` };
  }

  /**
   * 20260906-204144-data-source-sdk (T034): run a CANONICAL capability call (`metrics.list`,
   * `logs.streams`, ...) on a plugin obtained from `pluginFor` with the same audit record a
   * raw `invoke()` writes. The capability delegates to the plugin's own `invoke()`, which
   * throws on a provider failure; that throw is caught into the registry's `partial` +
   * `error` envelope here so the graceful-degradation contract (FR-010) holds on this door
   * too, and the envelope's own `source`/`operation`/`params` feed the audit entry.
   */
  async invokeCanonical(
    source: string,
    operation: string,
    ctx: TenantContext,
    run: () => Promise<RawResult>,
    incidentId?: string,
    attribution?: CallAttribution,
  ): Promise<RawResult> {
    let result: RawResult;
    try {
      result = await run();
    } catch (error) {
      result = {
        source,
        operation,
        params: {},
        fetchedAt: new Date().toISOString(),
        raw: undefined,
        partial: true,
        error: error instanceof Error ? error.message : String(error),
      };
    }
    await this.recordInvoke(ctx, result.source, result.operation, result.params, result, incidentId, attribution);
    return result;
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
    attribution?: CallAttribution,
  ): Promise<RawResult> {
    const result = await this.registry.invoke(source, operation, params, ctx);
    await this.recordInvoke(ctx, source, operation, params, result, incidentId, attribution);
    return result;
  }

  /**
   * Feature 20260823-105523 (FR-004/FR-008): the audit-visible counterpart of
   * a proxied call the proxy REFUSED before ever reaching the provider (a
   * missing/expired grant, a resolved incident, ...). Recorded with the same
   * shape `recordInvoke` writes for an allowed call, `outcome: 'denied'` and
   * a `reason`, so a reviewer sees denials in the same place as successes
   * (FR-004) — never only as a thrown HTTP exception nobody queried for.
   */
  async recordDenied(
    ctx: TenantContext,
    source: string,
    operation: string,
    params: Record<string, unknown>,
    reason: string,
    incidentId: string,
    attribution?: CallAttribution,
  ): Promise<void> {
    await this.writeAuditEntry(ctx, source, operation, params, 'denied', incidentId, attribution, {
      reason,
    });
  }

  /**
   * FR-008 (User Story 3, task T024): a denied proxied call must be visible
   * in the war room's OWN timeline, not only in the audit log the previous
   * method writes to. Appended as a `system`-actor event (the same
   * attribution class already used for machine-originated entries like a
   * `cloudwatch`/`datadog` trigger, per `IncidentsService.appendSystemEvent`'s
   * own doc comment) — `edge.signals.denied`, on denial only, never on an
   * allowed call, so ordinary investigation traffic doesn't flood the room.
   * Best-effort: a handful of optimistic-concurrency retries (mirrors the
   * exact `expectedSeq` derivation the integration test harness's own
   * `postEvent` helper uses), then gives up quietly — a missed timeline
   * entry never blocks or reverts the 403 the caller already received, and
   * the audit record from `recordDenied` above is the durable copy of record.
   */
  async appendDeniedTimelineEvent(
    slug: string,
    incidentId: string,
    payload: Record<string, unknown>,
  ): Promise<void> {
    const SYSTEM_ACTOR = 'signals-proxy';
    for (let attempt = 0; attempt < 5; attempt++) {
      try {
        const timeline = await this.incidents.getTimeline(slug, incidentId);
        const expectedSeq = timeline.length
          ? Math.max(...timeline.map((e) => e.seq ?? 0)) + 1
          : 0;
        await this.incidents.appendSystemEvent(
          slug,
          incidentId,
          { type: 'edge.signals.denied', expectedSeq, payload },
          SYSTEM_ACTOR,
        );
        return;
      } catch (error) {
        if (attempt === 4) {
          this.logger.warn(
            `Failed to append edge.signals.denied timeline event: ${
              error instanceof Error ? error.message : String(error)
            }`,
          );
        }
      }
    }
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
      | { kind?: string; id?: string; relations?: unknown }
      | undefined;

    // 20260921-112107 (research R1): the kind is passed through VERBATIM. The
    // read-side `coerceEntityKind` that flattened every kind outside a closed
    // four-member list to `unknown` is gone — the vocabulary is open, and a
    // provider's `database`/`heartbeat`/`external_dependency` reaches the
    // plugins as resolved. The `unknown`-keyed-off-the-incident fallback
    // survives ONLY for a timeline with no entity at all.
    const entity: EntityRef =
      raw && typeof raw.id === 'string'
        ? {
            kind: typeof raw.kind === 'string' && raw.kind.length > 0 ? raw.kind : 'unknown',
            id: raw.id,
            ...(Array.isArray(raw.relations) && raw.relations.length > 0
              ? { relations: readRelations(raw.relations) }
              : {}),
          }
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
    attribution?: CallAttribution,
  ): Promise<void> {
    await this.writeAuditEntry(ctx, source, operation, params, 'allowed', incidentId, attribution, {
      partial: result.partial ?? false,
      ...(result.error ? { error: result.error } : {}),
    });
  }

  /**
   * Shared by `recordInvoke` (allowed) and `recordDenied` (denied) — one
   * write path, one place the audit shape is defined, per FR-009 (append to
   * the existing hash-chained log, never a parallel one).
   */
  private async writeAuditEntry(
    ctx: TenantContext,
    source: string,
    operation: string,
    params: Record<string, unknown>,
    outcome: 'allowed' | 'denied',
    incidentId: string | undefined,
    attribution: CallAttribution | undefined,
    extraMetadata: Record<string, unknown>,
  ): Promise<void> {
    try {
      await this.audit.record({
        tenantId: ctx.tenantId,
        // Feature 20260823-105523 (FR-004): when an agent placed the call
        // (edge investigator), the ACTING entity is the agent, not the human
        // who authorized it — the human survives in metadata below. A
        // human-driven UI call keeps the pre-existing 'human'/ctx.actorId
        // shape unchanged.
        actorType: attribution ? 'agent' : 'human',
        actorId: attribution ? attribution.agentInstanceId : ctx.actorId,
        action: 'signal.invoke',
        targetType: 'signal',
        targetId: `${source}:${operation}`,
        outcome,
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
          ...(attribution
            ? { humanActorId: ctx.actorId, agentInstanceId: attribution.agentInstanceId }
            : {}),
          ...extraMetadata,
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

/**
 * Reads the one-level `relations` an `incident.triggered` payload carries
 * (`@landfall/contracts` `EntityRefSchema`), dropping malformed members.
 */
function readRelations(raw: unknown[]): EntityRef[] {
  const out: EntityRef[] = [];
  for (const r of raw) {
    if (
      r &&
      typeof r === 'object' &&
      typeof (r as { kind?: unknown }).kind === 'string' &&
      typeof (r as { id?: unknown }).id === 'string'
    ) {
      out.push({ kind: (r as { kind: string }).kind, id: (r as { id: string }).id });
    }
  }
  return out;
}
