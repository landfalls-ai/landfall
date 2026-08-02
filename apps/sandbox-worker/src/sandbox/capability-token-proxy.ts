// capability-token-proxy.ts — feature 046, FR-014/FR-030/FR-040.
//
// The sandbox worker's ONLY data capability, and the reason it holds no
// credentials at all.
//
// Before this feature the worker built its own `PluginRegistry` from process-wide
// AWS/Datadog config — the third of three global construction sites, and the one
// that made the tenancy question hardest ("which tenant is it acting for, and how
// does it learn?"). The answer the operator's design gives is that IT NEVER NEEDS
// TO KNOW: the worker does not resolve credentials, it presents a capability
// token to Landfall and Landfall — which does have the organization context —
// makes the provider call.
//
// FR-040 is therefore satisfied STRUCTURALLY, which is what SC-021 asks for:
// after this change there is no AWS SDK, no Datadog SDK, no PluginRegistry, no
// Prisma and no secret-store client anywhere in this app. Its only egress is
// outbound HTTPS to Landfall — there is nothing here that could reach a cloud
// provider even if it tried.

import type { CallerContext, DataProxy, Invocation, RawData } from '@landfall/dashboard-engine';

/** Where the token for the current render comes from. Supplied per render by the
 * caller, never stored: a token baked into a module would be a bearer credential
 * that works forever if it leaks (FR-035). */
export type TokenSupplier = (ctx: CallerContext) => string | undefined;

export class CapabilityTokenDataProxy implements DataProxy {
  constructor(
    private readonly endpoint: string,
    private readonly tokenFor: TokenSupplier,
    private readonly fetchImpl: typeof fetch = globalThis.fetch,
  ) {}

  async fetch(ctx: CallerContext, invocation: Invocation): Promise<RawData> {
    const token = this.tokenFor(ctx);
    if (!token) {
      // Fail closed and say so. There is deliberately no fallback path — the
      // absence of a fallback IS the security property.
      return this.degraded(invocation, 'no capability token was issued for this render');
    }
    try {
      const res = await this.fetchImpl(this.endpoint, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
        // Note what is NOT sent: no tenant id, no connection id, no organization.
        // Those are CLAIMS inside the token, verified server-side, so widget code
        // cannot influence them (FR-036). Sending them would create exactly the
        // parameter this design refuses to have.
        body: JSON.stringify({
          source: invocation.source,
          operation: invocation.operation,
          params: invocation.params,
        }),
      });
      if (!res.ok) {
        return this.degraded(invocation, `widget-data responded ${res.status}`);
      }
      return (await res.json()) as RawData;
    } catch (e) {
      return this.degraded(invocation, (e as Error).message);
    }
  }

  /** The established `partial` + `error` envelope, so a failure here degrades
   * exactly as a provider failure always has (FR-019). */
  private degraded(invocation: Invocation, error: string): RawData {
    return {
      source: invocation.source,
      operation: invocation.operation,
      params: invocation.params,
      fetchedAt: new Date().toISOString(),
      raw: undefined,
      partial: true,
      error,
    };
  }
}
