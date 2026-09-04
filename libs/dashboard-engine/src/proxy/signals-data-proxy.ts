// signals-data-proxy.ts — the DataProxy backed by feature-002's read-only,
// credential-proxied plugin registry (@landfall/signals). (Feature 003, T011.)
//
// This is the only place the engine touches real telemetry. It holds NO
// credentials itself — @landfall/signals' credential proxy owns them.
//
// Feature 022: an OPTIONAL `resolveResource` hook lets the host expand the
// abstract scope-resource key a signed widget module names (e.g.
// `cloudfront/5xxErrorRate`) into the concrete provider params a live source
// actually needs (CloudWatch Namespace/MetricName/Dimensions/window). Without it
// the module can only pass `{resource}`, which real CloudWatch cannot answer — so
// an agent-built widget never resolves live data. For a `metric` mapping the
// returned Datapoints are normalized (statistic → `Value`, sorted by time) so the
// host's numeric extraction + transform work unchanged. A resource the hook does
// not recognize (or no hook) passes through exactly as before.

import { applyWindow, windowDescriptorFor, type PluginRegistry } from '@landfall/signals';
import type { CallerContext, DataProxy, Invocation, RawData } from '../ports/ports';

/** How the host maps a scope-resource key to a concrete live provider call. */
export interface ResolvedResource {
  operation: string;
  params: Record<string, unknown>;
  /** `metric` → normalize Datapoints to `{Value}` sorted by time; `metric-data` (GetMetricData,
   * several labeled series) and `log` → pass raw. */
  kind: 'metric' | 'metric-data' | 'log';
}

export type ResourceResolver = (invocation: Invocation) => ResolvedResource | null;

export class SignalsDataProxy implements DataProxy {
  constructor(
    private readonly registry: PluginRegistry,
    private readonly resolveResource?: ResourceResolver,
  ) {}

  async fetch(ctx: CallerContext, invocation: Invocation): Promise<RawData> {
    const mapped = this.resolveResource?.(invocation) ?? null;
    const operation = mapped?.operation ?? invocation.operation;
    // 20260904-130050: the host's window OVERWRITES the provider's time params on the
    // generic route (the canonical resolver already read `invocation.window`); it is
    // applied here, after the resource key is stripped, so a module can never widen
    // a read past what the viewer chose. `resource` is a scope key, not a provider
    // param: it is dropped before the SDK sees the params.
    const { resource: _resource, ...rest } = invocation.params as { resource?: unknown } & Record<string, unknown>;
    void _resource;
    const params = mapped?.params ?? (invocation.window ? applyWindow(windowDescriptorFor(invocation.source, operation), rest, invocation.window) : rest);

    const res = (await this.registry.invoke(
      invocation.source,
      operation,
      params,
      // Feature 046: the tenant (and, when the descriptor names one, the
      // connection) pass straight through to the registry. This one argument is
      // why THIS FILE NEEDED NO CHANGE to become per-organization — it was
      // already handing the registry a real tenant, and the registry bound to
      // that token is now the one that resolves credentials from it (SC-010).
      {
        tenantId: ctx.tenantId,
        actorId: ctx.actorId,
        ...(ctx.connectionId ? { connectionId: ctx.connectionId } : {}),
        ...(ctx.accountId ? { accountId: ctx.accountId } : {}),
      },
    )) as RawData;

    if (mapped?.kind === 'metric') {
      const raw = res.raw as { Datapoints?: Array<Record<string, unknown>> } | undefined;
      const points = (raw?.Datapoints ?? [])
        .slice()
        .sort((a, b) => String(a.Timestamp ?? '').localeCompare(String(b.Timestamp ?? '')))
        .map((d) => ({
          Timestamp: d.Timestamp,
          Value: Number(d.Average ?? d.Sum ?? d.Maximum ?? d.Minimum ?? d.Value ?? 0),
        }));
      return { ...res, raw: { Datapoints: points } };
    }
    return res;
  }
}
