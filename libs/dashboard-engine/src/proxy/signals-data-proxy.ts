// signals-data-proxy.ts — the DataProxy backed by feature-002's read-only,
// credential-proxied plugin registry (@landfall/signals). (Feature 003, T011.)
//
// This is the only place the engine touches real telemetry. It holds NO
// credentials itself — @landfall/signals' credential proxy owns them. It returns the
// provider's RAW payload (no normalization), which the sandboxed module's
// transform shapes to the widget contract.

import type { PluginRegistry } from '@landfall/signals';
import type { CallerContext, DataProxy, Invocation, RawData } from '../ports/ports';

export class SignalsDataProxy implements DataProxy {
  constructor(private readonly registry: PluginRegistry) {}

  async fetch(ctx: CallerContext, invocation: Invocation): Promise<RawData> {
    const result = await this.registry.invoke(
      invocation.source,
      invocation.operation,
      invocation.params,
      { tenantId: ctx.tenantId, actorId: ctx.actorId },
    );
    // RawResult is structurally a RawData — return as-is (raw, un-normalized).
    return result as RawData;
  }
}
