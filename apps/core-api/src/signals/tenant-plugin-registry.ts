// tenant-plugin-registry.ts — feature 046. THE substitution.
//
// This class is the whole design in one file. `PluginRegistry.invoke()` already
// took a `TenantContext`, and every production read path already passed a real
// tenant id — so making telemetry per-organization is a matter of changing WHAT
// IS BOUND to the `PluginRegistry` DI token, not of threading a new argument
// through the tree.
//
// That is what makes SC-010 hold. The five read paths the superseded approach
// missed —
//     apps/core-api/src/vetting/verification.service.ts
//     apps/core-api/src/diagnosis/chat-reaction.service.ts
//     apps/core-api/src/live-metrics/live-metrics.service.ts
//     apps/core-api/src/incidents/watcher/watcher.service.ts
//     libs/dashboard-engine/src/proxy/signals-data-proxy.ts
// — all reach a provider through `invoke(source, operation, params, ctx)` with a
// real `ctx.tenantId`, and NONE of them constructs a registry. They were handed
// one. Change what is handed to them and all five become per-organization with
// zero edits. A new DI token, or a `resolveRegistry(tenantId)` call at each site,
// would have needed five bespoke changes — which is the spec's own definition of
// "the design has not actually removed the duplication".
//
// Subclassing `PluginRegistry` (rather than merely satisfying its shape) is
// deliberate: consumers inject it by CLASS, which is the Nest DI token.

import { Inject, Injectable, Logger } from '@nestjs/common';
import {
  PluginRegistry,
  type ConnectedPlugin,
  type RawResult,
  type SourcePlugin,
  type TenantContext,
} from '@landfall/signals';
import type { ConfigStore } from '@landfall/integrations';
import { CONFIG_STORE } from '../integrations/config-store.token';
import { TenantCredentialResolver } from './tenant-credential-resolver';

@Injectable()
export class TenantPluginRegistry extends PluginRegistry {
  private readonly logger = new Logger(TenantPluginRegistry.name);

  constructor(
    private readonly resolver: TenantCredentialResolver,
    @Inject(CONFIG_STORE) private readonly store: ConfigStore,
  ) {
    super();
  }

  /**
   * NOT AVAILABLE per-process. Inherited from a base class whose `list()` meant
   * "what this process is connected to" — a question that no longer has an
   * answer, because connections are per organization.
   *
   * This THROWS rather than returning `[]` on purpose. An empty array is a
   * plausible-looking answer ("this organization has configured nothing") and
   * would let a forgotten non-tenant caller silently report an empty capability
   * set forever. A throw is loud, and there is exactly one call site in the tree
   * (`SloDefinitionsService.create`), migrated to `listFor`.
   */
  override list(): ConnectedPlugin[] {
    throw new Error(
      'PluginRegistry.list() is not available per-process: telemetry sources are per organization (feature 046). Use listFor(tenantId).',
    );
  }

  /**
   * Same reasoning as `list()`. `get()` returned a credentialed plugin without a
   * tenant, which is the exact shape of the bug this feature fixes.
   */
  override get(_source: string): SourcePlugin | undefined {
    throw new Error(
      'PluginRegistry.get() is not available per-process: telemetry plugins are per organization (feature 046). Use invoke(), which resolves from ctx.tenantId.',
    );
  }

  /**
   * FR-033: the sources THIS organization has configured, and only those. An
   * unconfigured source is not offered as a capability, so the agent is never
   * told it exists — cheaper and more truthful than letting the call fail well.
   * Follows configuration changes within FR-010's cache bound, with no restart
   * (FR-034).
   *
   * 079 (FR-009/FR-010): enumeration is per (source, CONNECTION), resolved BY
   * NAME. The previous shape resolved each source unnamed, so an organization's
   * SECOND connection made `resolveConnection` return `ambiguous` and the whole
   * source silently vanished from the listing — adding an account SUBTRACTED
   * capability. Each connection now lists independently; one failing connection
   * is skipped on its own and never hides a healthy one (FR-014); an org with
   * one connection per source resolves exactly as before (FR-015). A
   * management-account connection additionally fans out one entry per declared
   * member account (FR-013).
   */
  async listFor(tenantId: string, incidentId?: string): Promise<ConnectedPlugin[]> {
    // Demo sandbox: with an incident, a room that has its own scoped connections
    // (a demo room's sandbox) lists those and nothing else, each marked
    // `roomScoped`. Every other incident, and every call without one, gets the
    // organization's listing exactly as before.
    const connections = incidentId
      ? await this.resolver.configuredConnections(tenantId, incidentId)
      : await this.resolver.configuredConnections(tenantId);
    const listed: ConnectedPlugin[] = [];
    for (const connection of connections) {
      const resolved = await this.resolver.resolve(tenantId, connection.source, connection.connectionId);
      if (resolved.status !== 'ok') continue;
      // Feature 20260818-202035 (US5, T035): assembled ONCE per connection
      // (not per plugin/member-account fan-out below) — a plain, best-effort
      // read; any failure degrades to no hint, never a thrown error, matching
      // this method's existing graceful-degradation posture for everything
      // else in it.
      const contextHint = await this.contextHintFor(tenantId, connection.source, connection.connectionId);
      const roomScoped = (connection as { roomScoped?: boolean }).roomScoped === true;
      for (const plugin of resolved.registry.list()) {
        listed.push({
          ...plugin,
          connectionId: connection.connectionId,
          ...(connection.label ? { label: connection.label } : {}),
          ...(contextHint ? { contextHint } : {}),
          ...(roomScoped ? { roomScoped: true } : {}),
        });
        for (const member of resolved.memberAccounts ?? []) {
          listed.push({
            ...plugin,
            connectionId: connection.connectionId,
            accountId: member.accountId,
            ...(member.label ? { label: member.label } : connection.label ? { label: connection.label } : {}),
            ...(contextHint ? { contextHint } : {}),
            ...(roomScoped ? { roomScoped: true } : {}),
          });
        }
      }
    }
    return listed;
  }

  /**
   * Source id → integration id over the factories THIS registry's resolver was
   * given (never the default-registry-only `SOURCE_TO_INTEGRATION`, for the same
   * reason `TenantCredentialResolver.invalidate` uses its own map). Names only.
   * The room's catalog scope reads it: a `source` attachment names an
   * integration (`aws`) while each catalog entry names a plugin source
   * (`cloudwatch`), so the two are only comparable through this map.
   */
  sourceToIntegration(): Record<string, string> {
    return this.resolver.factories.sourceToIntegration();
  }

  /** specs/20261003-020000-k8s-cluster-agent (S8): the sources gated by incident involvement,
   * from the factories' own `requiresInvolvement` flag (never a source id written here). */
  involvementGated(): Set<string> {
    return this.resolver.factories.involvementGated();
  }

  /**
   * Feature 20260818-202035 (US5, T035): the per-connection hint. pluggable-core US4
   * moved the per-source text into each source factory's optional `contextHint`
   * (GitHub's service→repository mapping, Buzz's channel scope, the MCP source's
   * read-only framing); this method only looks the factory up and hands it the
   * connection's NON-SECRET config. Read-only, best-effort: any failure
   * (unconfigured, malformed config, store error) degrades to no hint, never a
   * thrown error.
   */
  private async contextHintFor(tenantId: string, source: string, connectionId: string): Promise<string | undefined> {
    const factory = this.resolver.factories.get(source);
    if (!factory?.contextHint) return undefined;
    try {
      const entry = await this.store.get(tenantId, factory.integrationId, connectionId);
      return factory.contextHint((entry?.nonSecrets ?? {}) as Record<string, unknown>) || undefined;
    } catch (e) {
      this.logger.debug(`contextHint unavailable for ${source}/${connectionId}: ${(e as Error).message}`);
      return undefined;
    }
  }

  /**
   * The one resolution `pluginFor` and `invoke` share. The incident rides along
   * only when the context carries one (demo sandbox, R2), so a read made without
   * one reaches the resolver with exactly the arguments it always did.
   */
  private resolveFor(ctx: TenantContext, source: string) {
    return ctx.incidentId
      ? this.resolver.resolve(ctx.tenantId, source, ctx.connectionId, ctx.accountId, ctx.incidentId)
      : this.resolver.resolve(ctx.tenantId, source, ctx.connectionId, ctx.accountId);
  }

  /**
   * 20260906-204144-data-source-sdk (T034): the calling ORGANIZATION's plugin INSTANCE for
   * this source, or the resolver's refusal reason. Resolved the same way `invoke()` resolves
   * (connection and member account off the context), so a canonical capability call made on
   * the returned plugin reaches the same credentialed instance a raw `invoke()` would. The
   * instance is handed out for its capability objects and shape adapters only; it holds no
   * write method and never exposes its credential.
   */
  async pluginFor(ctx: TenantContext, source: string): Promise<{ plugin: SourcePlugin } | { reason: string }> {
    const resolved = await this.resolveFor(ctx, source);
    if (resolved.status !== 'ok') {
      this.logger.debug(`signals plugin lookup refused for tenant ${ctx.tenantId}: ${resolved.reason}`);
      return { reason: resolved.reason };
    }
    const plugin = resolved.registry.get(source);
    return plugin ? { plugin } : { reason: `unknown-source: the resolved registry serves no "${source}" plugin` };
  }

  /**
   * Route a read to the calling ORGANIZATION's plugin for this source.
   *
   * Graceful degradation is preserved exactly (FR-019): this never throws for a
   * source failure, and a configuration failure lands in the same `partial` +
   * `error` envelope the platform has always used for a degraded read. The three
   * refusal reasons are carried through verbatim so `not-configured` stays
   * distinguishable from "the provider is down" (FR-004).
   */
  override async invoke(
    source: string,
    operation: string,
    params: Record<string, unknown>,
    ctx: TenantContext,
  ): Promise<RawResult> {
    const resolved = await this.resolveFor(ctx, source);
    if (resolved.status !== 'ok') {
      // Not a warning-level event: an organization that has not connected AWS is
      // a normal state, not a fault. Logged at debug with no credential material
      // and no tenant-identifying detail beyond the tenant id already in scope.
      this.logger.debug(`signals read refused for tenant ${ctx.tenantId}: ${resolved.reason}`);
      return {
        source,
        operation,
        params,
        fetchedAt: new Date().toISOString(),
        raw: undefined,
        partial: true,
        error: resolved.reason,
      };
    }
    return resolved.registry.invoke(source, operation, params, ctx);
  }
}
