import { Inject, Injectable, Logger, NotFoundException, Optional } from '@nestjs/common';
import { AuditService } from '@landfall/observability';
import { PrismaService, resolveTenantIdBySlug } from '@landfall/persistence';
import { TRIGGER_EVENT_TYPES, agentScopeKey } from '@landfall/contracts';
import {
  PluginRegistry,
  createDefaultSourceFactoryRegistry,
  type ConnectedPlugin,
  type EntityRef,
  type RawResult,
  type SourcePlugin,
  type TenantContext,
} from '@landfall/signals';
import { projectAttachments, type FrameEvent } from '@landfall/context-frame';
import { IncidentsService } from '../incidents/incidents.service';
import type { TenantPluginRegistry } from './tenant-plugin-registry';
import { SOURCE_TO_INTEGRATION } from './tenant-credential-resolver';
import { errorMessage } from '../common/error-message';
import { CLUSTER_INVOLVEMENT, type ClusterInvolvementPort } from '../cluster-agents/cluster-involvement.reader';

/**
 * One live `source` attachment, as the room recorded it.
 *
 * The composer's '+' > Source entries are the organization's integration
 * connections (`integrationConfig` rows, `RoomContextService.integrations`),
 * so the attachment ref's `source` field is an INTEGRATION id (`aws`), never a
 * plugin source (`cloudwatch`). Several plugin sources can share one
 * integration (`cloudwatch`/`guardduty`/`securityhub`/`wafv2` all read through
 * `aws`), which is why the scope is kept in integration terms and every
 * catalog entry is mapped to its integration before it is compared.
 */
export interface AttachedSource {
  integrationId: string;
  /** The one connection the attachment names; absent means every connection of the integration. */
  connectionId?: string;
  /** The chip's label ("AWS web-edge"), used to say what IS attached when a read is refused. */
  label: string;
}

/**
 * specs/20260921-101054-war-room-chat-context (T041, research R8, FR-024):
 * what the room has pinned that narrows a signal read — the attached sources
 * and the live time window. `null` when the room has attached neither.
 */
export interface CatalogScope {
  /** Every live `source` attachment whose integration serves signals; absent when none. */
  sources?: AttachedSource[];
  /** The live `window` attachment (at most one, per `projectAttachments`). */
  window?: { since: string; until: string };
}

/** Maps a plugin source id (`cloudwatch`) to the integration serving it (`aws`). */
export type IntegrationOf = (source: string) => string;

/** The shipped source factories' own mapping. A source no factory names is
 * treated as its own integration. */
export const defaultIntegrationOf: IntegrationOf = (source) => SOURCE_TO_INTEGRATION[source] ?? source;

function covers(attached: AttachedSource, source: string, connectionId: string | undefined, integrationOf: IntegrationOf): boolean {
  if (integrationOf(source) !== attached.integrationId) return false;
  return attached.connectionId === undefined || attached.connectionId === connectionId;
}

/** "A", "A and B", "A, B and C" (or "or"). */
function plainList(items: readonly string[], conjunction: 'and' | 'or' = 'and'): string {
  const unique = [...new Set(items)];
  if (unique.length <= 1) return unique[0] ?? '';
  return `${unique.slice(0, -1).join(', ')} ${conjunction} ${unique[unique.length - 1]}`;
}

/** The scoped view of a catalog: when any source is attached, the entries
 * whose integration is attached (and, when the attachment names a connection,
 * only that connection's entries, member-account fan-out included); the whole
 * catalog otherwise (an incident with only a window pinned still sees every
 * source). An attached connection the organization has since removed leaves
 * nothing for that attachment, not a fallback to everything: the chip is still
 * on the room. Pure; exported for the specs. */
export function applyCatalogScope(
  plugins: ConnectedPlugin[],
  scope: CatalogScope | null,
  integrationOf: IntegrationOf = defaultIntegrationOf,
): ConnectedPlugin[] {
  const attached = scope?.sources;
  if (!attached?.length) return plugins;
  return plugins.filter((p) => attached.some((a) => covers(a, p.source, p.connectionId, integrationOf)));
}

/** Whether the organization's catalog has an entry a read of `source` (on the
 * named connection, when one is named) would reach: the one "is this
 * connected at all" test both agent surfaces share. The hosted connector's
 * `query_signals` answers `unknown-source` for a read this rejects, and
 * {@link SignalsService.checkIncidentRead} never refuses such a read on scope
 * grounds, because a scope refusal tells the agent to ask for the source to be
 * attached and nobody can attach a source the organization has not connected
 * (`RoomContextService` answers `unknown source`). Pure. */
export function catalogServes(
  catalog: readonly ConnectedPlugin[],
  source: string,
  connectionId: string | undefined,
): boolean {
  return catalog.some((p) => p.source === source && (!connectionId || p.connectionId === connectionId));
}

/** Whether one read of `source` falls inside the room's scope. `connectionId`
 * on an allowed read is the connection to read: the caller's own, or the one
 * connection the room attached for that integration when the caller named
 * none. A refusal's `reason` is agent-facing copy in the `code: words` form the
 * credential resolver's own refusals use. */
export type ScopedRead =
  | { allowed: true; connectionId?: string }
  | { allowed: false; code: 'outside-room-scope' | 'ambiguous' | 'cluster-not-involved'; reason: string };

/** The shipped factories' involvement-gated sources, for a plain registry (some specs bind one). */
const DEFAULT_INVOLVEMENT_GATED: ReadonlySet<string> = createDefaultSourceFactoryRegistry().involvementGated();

/**
 * specs/20261003-020000-k8s-cluster-agent (task S8, senior design review M1): the
 * involvement rule, SEPARATE from the attached-sources scope. An involvement-gated source
 * (a Kubernetes cluster) is listed for an incident only on the connections the incident
 * involves, and never outside an incident. Every other entry passes through untouched:
 * folding involvement into `applyCatalogScope` would narrow a room to the cluster alone and
 * hide everything else it can read. Pure; exported for the specs.
 */
export function applyInvolvement(
  plugins: ConnectedPlugin[],
  gated: ReadonlySet<string>,
  involved: ReadonlySet<string> | null,
  integrationOf: IntegrationOf = () => 'kubernetes',
): ConnectedPlugin[] {
  return plugins.filter(
    (p) => !gated.has(p.source) || (involved !== null && !!p.connectionId && involved.has(agentScopeKey(integrationOf(p.source), p.connectionId))),
  );
}

/** How copy names what one gated connection reads. */
function gatedNoun(integrationId: string): string {
  return integrationId === 'mysql' ? 'database' : 'cluster';
}

/**
 * The read-side twin of {@link applyInvolvement} for one gated read. `involved` holds
 * `agentScopeKey(integration, connection)` keys; only those of this source's integration
 * count. Pure.
 */
export function checkInvolvedRead(
  source: string,
  connectionId: string | undefined,
  involved: ReadonlySet<string>,
  integrationId = 'kubernetes',
): ScopedRead {
  const prefix = agentScopeKey(integrationId, '');
  const live = [...involved].filter((k) => k.startsWith(prefix)).map((k) => k.slice(prefix.length));
  const noun = gatedNoun(integrationId);
  if (connectionId) {
    if (live.includes(connectionId)) return { allowed: true, connectionId };
    return {
      allowed: false,
      code: 'cluster-not-involved',
      reason:
        `cluster-not-involved: the ${connectionId} ${noun} is not part of this investigation, so it cannot be read here. ` +
        `A person in the room can add it${live.length ? `; involved now: ${plainList(live)}` : ''}.`,
    };
  }
  if (live.length === 1) return { allowed: true, connectionId: live[0] };
  if (live.length === 0) {
    return {
      allowed: false,
      code: 'cluster-not-involved',
      reason: `cluster-not-involved: no ${source} ${noun} is part of this investigation. A person in the room can add one.`,
    };
  }
  return {
    allowed: false,
    code: 'ambiguous',
    reason: `ambiguous: more than one ${noun} is part of this investigation (${plainList(live)}). Name one as the connection.`,
  };
}

/** The read-side twin of {@link applyCatalogScope}: a read is in scope exactly
 * when the catalog entry it would reach survives the filter. Pure. */
export function checkScopedRead(
  scope: CatalogScope | null,
  source: string,
  connectionId: string | undefined,
  integrationOf: IntegrationOf = defaultIntegrationOf,
): ScopedRead {
  const passThrough: ScopedRead = { allowed: true, ...(connectionId ? { connectionId } : {}) };
  const attached = scope?.sources;
  if (!attached?.length) return passThrough;
  const integration = integrationOf(source);
  const matching = attached.filter((a) => a.integrationId === integration);
  if (!matching.length) {
    return {
      allowed: false,
      code: 'outside-room-scope',
      reason:
        `outside-room-scope: ${source} is not one of the sources attached to this room (${plainList(attached.map((a) => a.label))}). ` +
        `get_signal_catalog lists only those. Query one of them, or ask someone in the room to attach ${source} if you need it.`,
    };
  }
  if (matching.some((a) => a.connectionId === undefined)) return passThrough;
  const connections = [...new Set(matching.map((a) => a.connectionId!))];
  const labels = plainList(matching.map((a) => a.label));
  if (connectionId) {
    if (connections.includes(connectionId)) return passThrough;
    const several = connections.length > 1;
    return {
      allowed: false,
      code: 'outside-room-scope',
      reason:
        `outside-room-scope: the ${connectionId} connection is not attached to this room. For ${source} the room attached ${labels}, ` +
        `and get_signal_catalog lists only ${several ? 'those' : 'that'}. Query ${several ? 'one of them' : 'it'}, ` +
        `or ask someone in the room to attach ${connectionId} if you need it.`,
    };
  }
  if (connections.length === 1) return { allowed: true, connectionId: connections[0] };
  return {
    allowed: false,
    code: 'ambiguous',
    reason: `ambiguous: this room attached more than one connection for ${source} (${labels}). Name one as the connection: ${plainList(connections, 'or')}.`,
  };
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
    // specs/20261003-020000-k8s-cluster-agent (S8): which clusters an incident involves.
    // Optional so every spec constructing this class positionally is untouched; absent, an
    // involvement-gated source is involved in nothing (fails closed).
    @Optional() @Inject(CLUSTER_INVOLVEMENT) private readonly involvement?: ClusterInvolvementPort,
  ) {}

  /** specs/20261003-020000-k8s-cluster-agent (S8): whether reads of `source` need involvement. */
  requiresInvolvement(source: string): boolean {
    return this.involvementGated().has(source);
  }

  private involvementGated(): ReadonlySet<string> {
    const registry = this.registry as Partial<TenantPluginRegistry>;
    return typeof registry.involvementGated === 'function' ? registry.involvementGated() : DEFAULT_INVOLVEMENT_GATED;
  }

  /** The gated connections this incident involves now, as `agentScopeKey(integration, connection)`
   * keys; empty without a reader. */
  async involvedConnections(tenantId: string, incidentId: string): Promise<Set<string>> {
    if (!this.involvement) return new Set();
    return new Set((await this.involvement.involved(tenantId, incidentId)).keys());
  }

  /**
   * The involvement decision for one read of a gated source (S8). `null` when `source` is not
   * gated. A gated read with no incident is refused: a cluster is read only for an incident.
   */
  async checkInvolvement(
    tenantId: string,
    incidentId: string | undefined,
    source: string,
    connectionId?: string,
  ): Promise<ScopedRead | null> {
    if (!this.requiresInvolvement(source)) return null;
    if (!incidentId) {
      return {
        allowed: false,
        code: 'cluster-not-involved',
        reason: `cluster-not-involved: ${source} is read only for an incident it is involved in`,
      };
    }
    const integrationId = this.integrationOf()(source);
    return checkInvolvedRead(source, connectionId, await this.involvedConnections(tenantId, incidentId), integrationId);
  }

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
  async listPlugins(tenantId: string, incidentId?: string): Promise<ConnectedPlugin[]> {
    // Demo sandbox: with an incident, a room that has its own scoped connection (a
    // demo room's sandbox) is listed that connection only. Every other incident,
    // and every call without one, gets the organization's listing as before.
    const plugins = incidentId ? await this.tenantRegistry.listFor(tenantId, incidentId) : await this.tenantRegistry.listFor(tenantId);
    // specs/20261003-020000-k8s-cluster-agent (S8): an involvement-gated source (a cluster)
    // is listed only on the connections THIS incident involves, and never without one. Read
    // only when the listing holds such a source, so every other organization pays nothing.
    const gated = this.involvementGated();
    if (!plugins.some((p) => gated.has(p.source))) return plugins;
    const involved = incidentId ? await this.involvedConnections(tenantId, incidentId) : null;
    return applyInvolvement(plugins, gated, involved, this.integrationOf());
  }

  /**
   * Source id → integration id over the factories the per-tenant registry
   * resolves with (the same map `TenantCredentialResolver` keys its cache and
   * invalidation by). A plain registry, as some unit and integration tests
   * bind, answers from the shipped factories' map.
   */
  private sourceToIntegration(): Readonly<Record<string, string>> {
    const registry = this.registry as Partial<TenantPluginRegistry>;
    return typeof registry.sourceToIntegration === 'function' ? registry.sourceToIntegration() : SOURCE_TO_INTEGRATION;
  }

  /** {@link IntegrationOf} over {@link sourceToIntegration}, built once per call site. */
  private integrationOf(): IntegrationOf {
    const map = this.sourceToIntegration();
    return (source) => map[source] ?? source;
  }

  /**
   * specs/20260921-101054-war-room-chat-context (T041): the room's catalog
   * scope, folded by `projectAttachments` over the incident's own
   * `context.attached` / `context.detached` rows (a type-filtered read, the
   * push-down `getTimelineByTenant` already offers). `null` when nothing that
   * narrows a read is attached, so a caller can tell "unscoped" from "scoped
   * to nothing".
   *
   * A `source` attachment is kept in integration terms (see
   * {@link AttachedSource}). One whose integration serves no signal source at
   * all (Slack, PagerDuty: the '+' menu lists every configured integration)
   * does not narrow the catalog: attaching it tells people and agents what the
   * room is about, and must not take every telemetry source away with it.
   */
  async scopeFor(tenantId: string, incidentId: string): Promise<CatalogScope | null> {
    const rows = (await this.incidents.getTimelineByTenant(tenantId, incidentId, undefined, [
      'context.attached',
      'context.detached',
    ])) as unknown as FrameEvent[];
    const attachments = projectAttachments(rows);
    const signalIntegrations = new Set(Object.values(this.sourceToIntegration()));
    const sources: AttachedSource[] = [];
    let window: CatalogScope['window'];
    for (const a of attachments) {
      const integrationId = a.kind === 'source' ? a.ref['source'] : undefined;
      if (integrationId && signalIntegrations.has(integrationId)) {
        const connectionId = a.ref['connection'];
        sources.push({ integrationId, ...(connectionId ? { connectionId } : {}), label: a.label || integrationId });
      }
      if (a.kind === 'window' && a.ref['since'] && a.ref['until']) window = { since: a.ref['since'], until: a.ref['until'] };
    }
    if (!sources.length && !window) return null;
    return { ...(sources.length ? { sources } : {}), ...(window ? { window } : {}) };
  }

  /**
   * The catalog a joining agent sees for this incident: the organization's
   * connected plugins narrowed to the room's attached sources (see
   * {@link applyCatalogScope}). The org-level `listPlugins` is never scoped.
   */
  async incidentCatalog(tenantId: string, incidentId: string): Promise<ConnectedPlugin[]> {
    const [plugins, scope] = await Promise.all([this.listPlugins(tenantId, incidentId), this.scopeFor(tenantId, incidentId)]);
    // specs/20261003-020000-k8s-cluster-agent (S8): `listPlugins` has already applied the
    // involvement rule, so a gated entry still here is a cluster this incident involves. That
    // is its own explicit scoping act, so the attachment scope neither hides it nor is widened
    // by it: the attachment rule runs over the other entries exactly as before.
    const gated = this.involvementGated();
    const involvedClusters = plugins.filter((p) => gated.has(p.source));
    if (involvedClusters.length === 0) return applyCatalogScope(plugins, scope, this.integrationOf());
    return [...applyCatalogScope(plugins.filter((p) => !gated.has(p.source)), scope, this.integrationOf()), ...involvedClusters];
  }

  /**
   * Whether an agent's read of `source` for this incident falls inside the
   * room's scope, and which connection to read when the room pinned one. The
   * incident-scoped invoke route and the hosted connector's `query_signals`
   * both ask this, so a source the catalog does not list cannot be read by
   * naming it anyway (see {@link checkScopedRead}).
   *
   * A scope refusal is only ever given for something the organization has
   * connected. For a source (or named connection) it has not, the read is let
   * through with the caller's own connection, so the credential resolver
   * answers it exactly as it would in a room with nothing attached
   * (`not-configured`, `unknown-source`, `unknown-connection`, ...). The hosted
   * connector answers the same read `unknown-source` before it gets here; both
   * say "not connected", and neither points the agent at an attachment nobody
   * can make. `catalog` is the organization's listing when the caller already
   * holds it.
   */
  async checkIncidentRead(
    ctx: TenantContext,
    incidentId: string,
    source: string,
    connectionId?: string,
    catalog?: readonly ConnectedPlugin[],
  ): Promise<ScopedRead> {
    // specs/20261003-020000-k8s-cluster-agent (S8): a gated source answers to the involvement
    // rule alone (the attachment scope neither hides an involved cluster nor admits another).
    const involvement = await this.checkInvolvement(ctx.tenantId, incidentId, source, connectionId);
    if (involvement) return involvement;
    const scoped = checkScopedRead(await this.scopeFor(ctx.tenantId, incidentId), source, connectionId, this.integrationOf());
    if (scoped.allowed || (await this.isConnected(ctx, incidentId, source, connectionId, catalog))) return scoped;
    return { allowed: true, ...(connectionId ? { connectionId } : {}) };
  }

  /**
   * Whether the organization has connected what a read names, for
   * {@link checkIncidentRead}. The catalog answers first ({@link catalogServes},
   * the hosted connector's own test). When it says no, the credential resolver
   * the read itself would reach is asked too: the listing is cached for up to
   * a minute, so a connection just added on another instance can resolve
   * before it lists, and letting that read through would read a source the
   * room did not attach. Fails closed: when either answer cannot be had, the
   * source counts as connected and the scope refusal stands.
   */
  private async isConnected(
    ctx: TenantContext,
    incidentId: string,
    source: string,
    connectionId: string | undefined,
    catalog: readonly ConnectedPlugin[] | undefined,
  ): Promise<boolean> {
    try {
      if (catalogServes(catalog ?? (await this.listPlugins(ctx.tenantId, incidentId)), source, connectionId)) return true;
      const resolved = await this.pluginFor(
        { tenantId: ctx.tenantId, actorId: ctx.actorId, ...(connectionId ? { connectionId } : {}), incidentId },
        source,
      );
      return 'plugin' in resolved;
    } catch (error) {
      this.logger.debug(`connected check for ${source} failed, keeping the room scope refusal: ${errorMessage(error)}`);
      return true;
    }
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
        error: errorMessage(error),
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
    // Demo sandbox (R2): the incident this read is for rides the context, so a room
    // with its own scoped connection reads through it. A context that already
    // names one, and a read with no incident, are passed through untouched.
    let readCtx: TenantContext = incidentId && !ctx.incidentId ? { ...ctx, incidentId } : ctx;
    // specs/20261003-020000-k8s-cluster-agent (S8): every direct caller (Beacon's live-data
    // ports, the connector, the invoke route) passes here, so the involvement rule is applied
    // here too, before the relay (which applies it once more). A refusal is the same
    // `partial` + `error` envelope an unconfigured source gets, audited as a denial.
    const involvement = await this.checkInvolvement(ctx.tenantId, readCtx.incidentId, source, readCtx.connectionId);
    if (involvement && !involvement.allowed) {
      if (incidentId) await this.recordDenied(ctx, source, operation, params, involvement.code, incidentId, attribution);
      return { source, operation, params, fetchedAt: new Date().toISOString(), raw: undefined, partial: true, error: involvement.reason };
    }
    if (involvement?.allowed && involvement.connectionId && !readCtx.connectionId) {
      readCtx = { ...readCtx, connectionId: involvement.connectionId };
    }
    const result = await this.registry.invoke(source, operation, params, readCtx);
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
              errorMessage(error)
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
          errorMessage(error)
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
