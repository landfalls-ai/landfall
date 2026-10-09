// live-data.ts — the OPTIONAL live data port for the Diagnosis Agent (022).
// When DIAGNOSIS_DATA_SOURCE=live, the agent's reads route through the
// credential-proxied @landfall/signals registry (CloudWatch plugin → LocalStack
// in dev/CTF) instead of the recorded scenario fixture. For a canonical
// cloudfront-5xx resource key, THIS map — not the model — decides the concrete
// provider operation + params. For any other resource the model names, the read
// is routed generically (feature 051 T009) to whichever configured source it
// asks for. A live run still cannot be steered to arbitrary queries — that is
// now enforced one layer up instead of by this map's shape: `guards.mjs`
// `inScope` denies any (source, operation, resource) triple outside `ctx.scope`
// before the port is ever called, and this port independently refuses a source
// the organization has not connected. Read-only by construction (the signals
// plugins expose no writes).
import { isLogsSource, isMetricsSource, kindsOf, type OperationDescriptor, type TenantContext } from '@landfall/signals';
import type { SignalsService } from '../signals/signals.service';
import type { AgentContext, AgentPorts, DataQueryInput, DataQueryResult } from './agent-ports';

/** Matches the canonical cloudfront-5xx scenario handles (libs/simulation). */
const DIST = 'E123ABC';
const CF_DIMS = [
  { Name: 'DistributionId', Value: DIST },
  { Name: 'Region', Value: 'Global' },
];
const ALB_DIMS = [
  { Name: 'LoadBalancer', Value: `app/web-edge/${DIST}` },
  { Name: 'TargetGroup', Value: `targetgroup/web-edge-origin/${DIST}` },
];

/** How far back a live read looks (covers the seeded baseline + fault windows). */
const LOOKBACK_MS = 3 * 60 * 60 * 1000;

/**
 * The one source these canonical resource keys belong to. Named rather than
 * repeated so the `query` port can route by a resource's OWN recorded provider
 * (feature 051 T009) instead of assuming CloudWatch for everything that reaches
 * it — which is what made a configured Datadog connection unreachable.
 */
const CLOUDWATCH = 'cloudwatch';

interface LiveRead {
  /**
   * The provider this read belongs to. Recorded per entry rather than assumed
   * at the call site: the `query` port used to hardcode `'cloudwatch'`, so a
   * resource from any other source could not be read at all no matter what the
   * caller asked for. Every entry below is CloudWatch today — the point is that
   * the routing now asks rather than presumes.
   */
  source: string;
  operation: string;
  params: () => Record<string, unknown>;
}

/**
 * A CloudWatch metric read. `getMetricStatistics` and the `Namespace`/
 * `Dimensions` params are CloudWatch's own API shape, so this helper — and
 * every entry built from it — is CloudWatch by construction, not by default.
 */
function metric(namespace: string, metricName: string, dims: Array<{ Name: string; Value: string }>): LiveRead {
  return {
    source: CLOUDWATCH,
    operation: 'getMetricStatistics',
    params: () => ({
      Namespace: namespace,
      MetricName: metricName,
      Dimensions: dims,
      StartTime: new Date(Date.now() - LOOKBACK_MS),
      EndTime: new Date(),
      Period: 60,
      Statistics: ['Average'],
    }),
  };
}

/** A CloudWatch Logs read — `filterLogEvents` is likewise CloudWatch's own API. */
function logs(logGroupName: string): LiveRead {
  return {
    source: CLOUDWATCH,
    operation: 'filterLogEvents',
    params: () => ({ logGroupName, startTime: Date.now() - LOOKBACK_MS, limit: 50 }),
  };
}

/**
 * The canonical CloudFront-5xx scenario's own source + operations (022). Kept as
 * an ADDITIVE bootstrap in `buildLiveScope` below: whenever CloudWatch is among
 * the organization's configured sources, these stay in scope so the recorded
 * demo/eval scenario (`dashboard-live-demo.integration-spec.ts`,
 * `libs/diagnosis-agent/eval.mjs`) keeps resolving even if the CloudWatch
 * plugin's advertised operation list is narrower than the two reads it needs.
 * This is the ONLY per-source literal in the scope builder — every other source
 * arrives from the registry, never from a hand-maintained list (SC-004).
 */
const CLOUDWATCH_SOURCE = 'cloudwatch';
// 20260906-204144-data-source-sdk: a descriptor's `kind` is required, so the two bootstrap
// operations carry theirs here (the structural spec's allow-list names these literals too).
const CLOUDWATCH_SCENARIO_OPERATIONS = [
  { operation: 'getMetricStatistics', kind: 'metrics' },
  { operation: 'filterLogEvents', kind: 'logs' },
] as const;

/**
 * scope-resource key → the one concrete, read-only provider call it stands for.
 *
 * All six entries are `source: 'cloudwatch'` (stamped by `metric`/`logs` above,
 * both of which speak CloudWatch's API by construction). That is the current
 * fact, not an invariant: the field exists so a resource's provider is read off
 * the entry rather than presumed by whoever routes it.
 *
 * These six keys are the built-in CloudFront-5xx demo/eval scenario's OWN
 * resources (a fake distribution id, fake log group paths) — they exist so
 * that scenario keeps resolving through this exact map, not as a general
 * CloudWatch resource catalog. 112-diagnosis-run-scope-fix (R3): CloudWatch
 * is no longer the only source without a real, dynamic path — a real
 * organization now ALSO reaches CloudWatch through the generic
 * `cloudwatch/query` scope slot (`opening-context.ts`'s `deriveLiveResources`),
 * which falls straight through to this file's `query` port's already-dynamic
 * "generic route" below (see the comment ahead of the `query`/`discover`
 * ports) — the SAME mechanism every other source has always used. No change
 * was needed in this file for that: the routing already handled any resource
 * not found in this map.
 */
const LIVE_RESOURCES: Record<string, LiveRead> = {
  'cloudfront/5xxErrorRate': metric('AWS/CloudFront', '5xxErrorRate', CF_DIMS),
  'cloudfront/CacheHitRate': metric('AWS/CloudFront', 'CacheHitRate', CF_DIMS),
  'origin/p99': metric('AWS/CloudFront', 'OriginLatencyP99', CF_DIMS),
  'alb/HealthyHostCount': metric('AWS/ApplicationELB', 'HealthyHostCount', ALB_DIMS),
  'cloudfront/errorlogs': logs(`/landfall/cloudfront/${DIST}`),
  'deploy/changes': logs('/landfall/deployments/web-edge'),
};

/**
 * One entry of the run scope's capability catalog (feature 079): a queryable
 * (source, connection [, member account]) target carrying THAT source's own
 * advertised operations — descriptor docs (description + params) verbatim, so
 * the opening prompt can teach the model each source's real vocabulary instead
 * of a flat cross-source union it has to guess pairings from (issue #1156).
 */
export interface ScopeCapability {
  source: string;
  connectionId?: string;
  label?: string;
  accountId?: string;
  /**
   * pluggable-core T063: the registry's trusted, server-computed hint
   * (`ConnectedPlugin.contextHint`, e.g. GitHub's service→repo mappings). The
   * engine's `renderScope` (runner.mjs, feature 20260818-202035 T036) has
   * rendered `c.contextHint` since that feature, on the stated assumption that
   * this function carried the listing through "unchanged" — it never did (the
   * map below names its fields), so the hint was silently dropped on every
   * live run. Typing the scope against `AgentContext` is what surfaced it.
   */
  contextHint?: string;
  /**
   * Demo sandbox: true when this capability is a connection that exists for this
   * incident room only (a demo room's sandbox). The widget mapper pins such a
   * connection into a widget's signed scope, because the wall renders a widget
   * with no incident to resolve it from (`dashboards/widget-request.ts`).
   */
  roomScoped?: boolean;
  operations: OperationDescriptor[];
}

/** The distinct sources of a capability catalog (for `deriveLiveResources`). */
export function capabilitySources(capabilities: readonly ScopeCapability[]): string[] {
  return [...new Set(capabilities.map((capability) => capability.source))];
}

/**
 * The run scope for ONE live diagnosis run, derived from what the organization
 * has actually connected — not from a fixed constant (feature 051, FR-001–FR-003;
 * feature 079 FR-001/FR-002 reshaped it per source + connection).
 *
 * `SignalsService.listPlugins(tenantId)` is the same per-organization capability
 * listing `offers()` below and the integrations page already read (feature 046,
 * FR-033), so a source becomes reachable by the agent the moment it is
 * configured, and a source the organization never connected has no capability
 * entry — which is what makes `guards.mjs`'s `inScope`/`canDiscover` deny it
 * BEFORE any provider call is attempted. 079 tightens that same guard to the
 * source↔operation PAIRING, and this function is what carries each source's
 * own `OperationDescriptor`s (docs included, verbatim) onto the scope so the
 * pairing is both checkable and teachable.
 *
 * Nothing here names a provider except the CloudWatch scenario bootstrap above:
 * every capability comes from the registry listing. A plugin added later is
 * therefore reachable with no change to this function (SC-004), and a second
 * connection for a source arrives as a second capability entry (FR-009).
 *
 * `resources` is deliberately NOT computed here — it keeps its existing shape and
 * derivation at the call site (research R3); connections ride the read context,
 * never the resource key.
 */
export async function buildLiveScope(
  signals: SignalsService,
  tenant: TenantContext,
  /** The incident the run is for. A room with its own scoped connection (a demo
   * room's sandbox) gets that connection as its whole catalog. */
  incidentId?: string,
): Promise<{ capabilities: ScopeCapability[] }> {
  // The room's own catalog: what the room attached narrows it, as it does for every agent that joins
  // (`incidentCatalog`), so Beacon reads only the sources the people in the room scoped it to. Found
  // 2026-10-04: a room scoped to one cluster and one database still sent Beacon to every connection
  // the organization had, and a GitHub code search overflowed the model's context.
  const plugins = incidentId ? await signals.incidentCatalog(tenant.tenantId, incidentId) : await signals.listPlugins(tenant.tenantId);

  const capabilities: ScopeCapability[] = plugins.map((plugin) => ({
    source: plugin.source,
    ...(plugin.connectionId ? { connectionId: plugin.connectionId } : {}),
    ...(plugin.label ? { label: plugin.label } : {}),
    ...(plugin.accountId ? { accountId: plugin.accountId } : {}),
    ...(plugin.contextHint ? { contextHint: plugin.contextHint } : {}),
    ...(plugin.roomScoped ? { roomScoped: true } : {}),
    operations: [...(plugin.operations ?? [])],
  }));

  // Additive, never a replacement: only when the organization actually has the
  // CloudWatch connection does the canonical scenario's vocabulary apply — and
  // only for operations the plugin's own listing happens not to advertise.
  // The bootstrap descriptor reuses the operation name as its description so
  // this function reaches no string literal beyond the recorded bootstrap set
  // (diagnosis-scope.structural.spec.ts).
  for (const capability of capabilities) {
    if (capability.source !== CLOUDWATCH_SOURCE) continue;
    for (const { operation, kind } of CLOUDWATCH_SCENARIO_OPERATIONS) {
      if (!capability.operations.some((descriptor) => descriptor.operation === operation)) {
        capability.operations.push({ operation, kind, description: operation, params: {} });
      }
    }
  }

  // Canonical source first (stable otherwise): the codegen widget-source
  // fallback for canonical non-prefixed resource keys takes the first entry.
  capabilities.sort(
    (a, b) => Number(b.source === CLOUDWATCH_SOURCE) - Number(a.source === CLOUDWATCH_SOURCE),
  );

  return { capabilities };
}

/**
 * The read `buildLiveDataPorts().query` accepts (pluggable-core T063): the
 * engine's full `DataQueryInput` triple, OR the canonical-key-only read the two
 * non-agent callers make — `verification.service.ts` re-resolving a claim's
 * descriptor, and `chat-reaction.service.ts` before it had an engine — with no
 * `source`/`operation`. Wider than `AgentPorts['data']['query']`'s parameter on
 * purpose, so the same function serves both without a second port.
 */
export type LiveQueryInput = Omit<DataQueryInput, 'source' | 'operation'> & { source?: string; operation?: string };

/** `ports.discover`'s input; `connection`/`account` ride the context, never `params` (079 FR-011). */
export type LiveDiscoveryInput = Parameters<NonNullable<AgentPorts['discover']>>[1] & { connection?: string; account?: string };

/**
 * What `buildLiveDataPorts` returns: `AgentPorts['data']` plus the `discover`
 * port, both bound to one tenant. `ctx` is accepted for the port signature but
 * unused (the tenant was bound at construction) — which is why
 * `verification.service.ts` may pass `null`; the engine always passes its
 * `AgentContext`. Assignability to `AgentPorts` is checked where the two
 * services build their ports object.
 */
export interface LiveDataPorts {
  query: (ctx: AgentContext | null, i: LiveQueryInput) => Promise<DataQueryResult>;
  discover: (ctx: AgentContext | null, i: LiveDiscoveryInput) => Promise<DataQueryResult>;
  /**
   * 20260906-204144-data-source-sdk (T034): the KIND-based discovery ports —
   * `discover_metrics` / `discover_log_groups` route here, never to a hardcoded
   * provider operation name. See `buildLiveDataPorts`'s own comment on these two
   * for the refusal shape.
   */
  metrics: {
    list: (ctx: unknown, i: { source: string; connection?: string; account?: string; namespace?: string; match?: string }) => Promise<unknown>;
  };
  logs: {
    streams: (ctx: unknown, i: { source: string; connection?: string; account?: string; prefix?: string; label?: string }) => Promise<unknown>;
  };
}

/**
 * The live ports.data/ports.discover pair bound to one tenant + incident.
 *
 * Feature 046 (FR-033): the discover port is gated on the ORGANIZATION's own
 * configured sources. The spec is specific about why this matters beyond
 * tidiness — an agent told CloudWatch exists WILL try to use it, spend a turn on
 * a failing call, and then reason about the failure, producing a finding shaped
 * by an error that really just means "this customer never connected AWS".
 *
 * NOTE THE SIGNATURE IS UNCHANGED. The available-source set is resolved from the
 * tenant already in `tenant.tenantId` rather than passed in as a new argument —
 * deliberately, because `verification.service.ts` and `chat-reaction.service.ts`
 * also call this function and they are two of the five paths SC-010 requires to
 * become per-organization WITHOUT bespoke wiring. Adding a parameter here would
 * have forced an edit at both, which is exactly the shape the spec calls "the
 * design has not actually removed the duplication".
 *
 * The lookup is cheap: it goes through the same 60-second per-organization cache
 * every credential resolution uses (FR-010), so the capability set follows
 * configuration within that bound and no restart is needed (FR-034).
 */
export function buildLiveDataPorts(signals: SignalsService, tenant: TenantContext, incidentId: string): LiveDataPorts {
  // The listing is the room's own: a demo room is offered its sandbox connection
  // only, a room with attached sources those, every other incident the organization's sources.
  const offers = async (source: string): Promise<boolean> =>
    (await signals.incidentCatalog(tenant.tenantId, incidentId)).some((p) => p.source === source);

  // 079 (FR-011): the agent may address a read to a specific connection (and,
  // under a management connection, a member account). Both ride the CONTEXT —
  // never `params`, which are passed verbatim to the provider SDK. When the
  // read names neither, the tenant context is passed through UNCHANGED (same
  // object), so single-connection resolution and the two canonical-key callers
  // (`chat-reaction`, `verification`) behave byte-identically to before.
  const contextFor = (i: { connection?: string; account?: string }): TenantContext =>
    i.connection || i.account
      ? {
          ...tenant,
          ...(i.connection ? { connectionId: i.connection } : {}),
          ...(i.account ? { accountId: i.account } : {}),
        }
      : tenant;

  return {
    query: async (_ctx: AgentContext | null, i: LiveQueryInput): Promise<DataQueryResult> => {
      const read = LIVE_RESOURCES[i.resource];

      // A canonical scenario resource resolves off its OWN recorded provider
      // (T002) — `i.source` is not consulted at all. That is what keeps the two
      // non-agent callers working untouched: `chat-reaction.service.ts` and
      // `verification.service.ts` both call this port as `query(null, {
      // resource })` with no `source` field, and only ever name canonical keys
      // (research.md R3). Validating `i.source` here instead would have turned
      // their existing, correct calls into a required edit.
      if (read) {
        if (!(await offers(read.source))) {
          return { error: `not-configured: this organization has no "${read.source}" connection` };
        }
        return signals.invoke(read.source, read.operation, read.params(), contextFor(i), incidentId);
      }

      // No `source` to route by — the caller is one of the canonical-key callers
      // above naming a key that does not exist. Answer exactly as before rather
      // than reporting a connection problem for a source nobody named.
      if (!i.source) return { error: `no such resource: ${i.resource}` };

      // Refused BEFORE the registry, for the same reason the discover port
      // refuses there (FR-004): an unconfigured source must be a read that is
      // never attempted, not a read that fails.
      if (!(await offers(i.source))) {
        return { error: `not-configured: this organization has no "${i.source}" connection` };
      }
      if (!i.operation) return { error: `no operation supplied for resource: ${i.resource}` };

      // The generic route (FR-004/FR-006). Any configured source is reachable
      // through the operation + params the caller already supplies, so a
      // provider added later (Coralogix via #277, Azure, GCP) is queryable with
      // no change here — deliberately NOT a second per-source resource map
      // alongside LIVE_RESOURCES, which would carry the same drift risk the
      // hardcoded `'cloudwatch'` route just cost us. Failures degrade through
      // the registry's own partial/error envelope rather than throwing.
      return signals.invoke(i.source, i.operation, i.params ?? {}, contextFor(i), incidentId);
    },
    discover: async (_ctx: AgentContext | null, i: LiveDiscoveryInput): Promise<DataQueryResult> => {
      // Refused BEFORE the registry, so an unconfigured source is not merely a
      // read that fails — it is a read that is never attempted (FR-004). The
      // agent's discovery port cannot reach a source the organization has not
      // connected, whatever the model asks for.
      if (!(await offers(i.source))) {
        return { error: `not-configured: this organization has no "${i.source}" connection` };
      }
      return signals.invoke(i.source, i.operation, i.params ?? {}, contextFor(i), incidentId);
    },
    // 20260906-204144-data-source-sdk (T034): the KIND-based discovery ports. The agent's
    // discover_metrics / discover_log_groups tools no longer name a provider operation;
    // they ask for the source's canonical `metrics.list` / `logs.streams`, and the plugin
    // itself decides which native operation that is (research R3). A source that declares
    // no such capability is refused with the kinds its catalog does declare, so the model
    // learns the vocabulary instead of guessing a name. Same order of gates as `discover`:
    // unconfigured first (never attempted), then the plugin instance, then the capability.
    // The capability call is audited through `invokeCanonical`, the same record `invoke`
    // writes, with the plugin's own native operation name in it.
    metrics: {
      list: async (
        _ctx: unknown,
        i: { source: string; connection?: string; account?: string; namespace?: string; match?: string },
      ): Promise<unknown> => {
        if (!(await offers(i.source))) {
          return { error: `not-configured: this organization has no "${i.source}" connection` };
        }
        const ctx = contextFor(i);
        // The plugin instance is resolved for this room (demo sandbox, R2).
        const resolved = await signals.pluginFor({ ...ctx, incidentId }, i.source);
        if ('reason' in resolved) return { error: resolved.reason };
        const plugin = resolved.plugin;
        if (!isMetricsSource(plugin)) {
          return { error: kindNotDeclared(i.source, 'metrics', kindsOf(plugin.operations())) };
        }
        const filter = { ...(i.namespace ? { namespace: i.namespace } : {}), ...(i.match ? { match: i.match } : {}) };
        // An involvement-gated source (a cluster, a MySQL agent's databases) is read only for its
        // incident, so the capability call carries it the way a raw invoke does.
        return signals.invokeCanonical(i.source, 'metrics.list', ctx, () => plugin.metrics.list(filter, { ...ctx, incidentId }), incidentId);
      },
    },
    logs: {
      streams: async (
        _ctx: unknown,
        i: { source: string; connection?: string; account?: string; prefix?: string; label?: string },
      ): Promise<unknown> => {
        if (!(await offers(i.source))) {
          return { error: `not-configured: this organization has no "${i.source}" connection` };
        }
        const ctx = contextFor(i);
        // The plugin instance is resolved for this room (demo sandbox, R2).
        const resolved = await signals.pluginFor({ ...ctx, incidentId }, i.source);
        if ('reason' in resolved) return { error: resolved.reason };
        const plugin = resolved.plugin;
        if (!isLogsSource(plugin)) {
          return { error: kindNotDeclared(i.source, 'logs', kindsOf(plugin.operations())) };
        }
        const filter = { ...(i.prefix ? { prefix: i.prefix } : {}), ...(i.label ? { label: i.label } : {}) };
        return signals.invokeCanonical(i.source, 'logs.streams', ctx, () => plugin.logs.streams(filter, { ...ctx, incidentId }), incidentId);
      },
    },
  };
}

/**
 * 20260906-204144-data-source-sdk: the refusal a kind-based discovery port answers with when
 * the source implements no canonical capability for that kind. Names the kinds the source's
 * catalog DOES declare so the model can retarget rather than retry.
 */
function kindNotDeclared(source: string, kind: 'metrics' | 'logs', declared: readonly string[]): string {
  const kinds = declared.length ? declared.join(', ') : 'no kinds';
  return `kind-not-declared: ${source} declares ${kinds} (no canonical ${kind} capability)`;
}
