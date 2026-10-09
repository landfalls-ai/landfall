// Plugin registry (feature 002, US2).
//
// A read-only router over the registered source plugins. `list()` enumerates the
// connected plugins + their operations (so a caller / feature 003's agent can
// pick relevant ones by context); `get()` resolves one plugin; `invoke()` routes
// a read to a plugin and returns its `RawResult`.
//
// Graceful degradation (FR-010): `invoke()` NEVER throws for a source failure —
// an unknown source, unknown operation, or a provider/transport error is caught
// and returned as a `RawResult` with `partial: true` + `error`. It is never a
// silent empty "healthy" result. This is what lets one dead source degrade while
// the others still return.

import { Injectable } from '@nestjs/common';
import type {
  OperationDescriptor,
  RawResult,
  SourceKind,
  TenantContext,
} from '../model/raw';
import type { SourcePlugin } from '../plugins/plugin';

/** One entry in the registry listing: a connected plugin + its operations.
 *
 * Feature 079: the listing is per (source, connection [, member account]) — an
 * organization with N configured connections for a source sees N entries, and a
 * management-account connection contributes one entry per declared member
 * account. The three new fields are ADDITIVE and optional: `source` and
 * `operations` keep their exact meaning, so existing consumers that only ask
 * "is this source connected?" (`.some((p) => p.source === s)`) are unaffected.
 */
export interface ConnectedPlugin {
  source: string;
  operations: OperationDescriptor[];
  /**
   * 20260906-204144-data-source-sdk: the distinct kinds of this entry's descriptors, in
   * first-seen order. DERIVED in `list()` from `operations`, never declared separately,
   * so the two cannot disagree.
   */
  kinds: SourceKind[];
  /** Which of the organization's connections this entry is (e.g. `default`, `landfall-aws`). */
  connectionId?: string;
  /** The connection's human label, when one was configured. */
  label?: string;
  /** For a management-account connection: the member account this entry reaches. */
  accountId?: string;
  /**
   * Feature 20260818-202035 (US5, T035, closing research D15/T044): a
   * short, TRUSTED, server-computed plain-text hint about this connection —
   * e.g. GitHub's known service→repo mappings — folded into the diagnosis
   * agent's opening prompt NARRATIVE only (`opening-context.ts`'s
   * `deriveOpeningNarrative`), never into `ctx.scope` itself. Generic by
   * design (not GitHub-specific) so any future plugin can populate the same
   * slot. Assembled per-connection in `TenantPluginRegistry.listFor()`, not
   * the base `PluginRegistry.list()` (which has no per-tenant config to draw
   * a hint from).
   */
  contextHint?: string;
  /**
   * Demo sandbox (specs/20261002-124029-practice-rooms): true when this entry is a
   * connection that exists for ONE incident room (a demo room's sandbox). Set only
   * by `TenantPluginRegistry.listFor(tenantId, incidentId)`; absent on every
   * organization-level entry.
   */
  roomScoped?: boolean;
}

/** 20260906-204144-data-source-sdk: the distinct kinds a descriptor list advertises, in first-seen order. */
export function kindsOf(operations: readonly OperationDescriptor[]): SourceKind[] {
  const seen: SourceKind[] = [];
  for (const descriptor of operations) {
    if (!seen.includes(descriptor.kind)) seen.push(descriptor.kind);
  }
  return seen;
}

/** Extract a human-readable message from an unknown thrown value. */
function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * In-memory registry of {@link SourcePlugin}s keyed by source. Owns no
 * credentials itself — the plugins (built by the credential-proxy) hold the
 * clients internally. Read-only: there is no mutating method.
 */
@Injectable()
export class PluginRegistry {
  private readonly plugins = new Map<string, SourcePlugin>();

  /** Register (or replace) the plugin serving a source. */
  register(plugin: SourcePlugin): void {
    this.plugins.set(plugin.source, plugin);
  }

  /** Enumerate the connected plugins and the operations each exposes. */
  list(): ConnectedPlugin[] {
    return [...this.plugins.values()].map((plugin) => {
      const operations = plugin.operations();
      return {
        source: plugin.source,
        operations,
        kinds: kindsOf(operations),
      };
    });
  }

  /** Resolve the plugin for a source, or `undefined` if none is connected. */
  get(source: string): SourcePlugin | undefined {
    return this.plugins.get(source);
  }

  /**
   * Route a read to the named plugin and return its `RawResult`. Failures are
   * caught into a `partial` envelope (graceful degradation) rather than thrown,
   * so a single dead/unavailable source never fails a broader read.
   */
  async invoke(
    source: string,
    operation: string,
    params: Record<string, unknown>,
    ctx: TenantContext,
  ): Promise<RawResult> {
    const plugin = this.plugins.get(source);
    if (!plugin) {
      return {
        source,
        operation,
        params,
        fetchedAt: new Date().toISOString(),
        raw: undefined,
        partial: true,
        error: `No plugin connected for source: ${source}`,
      };
    }
    try {
      return await plugin.invoke(operation, params, ctx);
    } catch (error) {
      return {
        source,
        operation,
        params,
        fetchedAt: new Date().toISOString(),
        raw: undefined,
        partial: true,
        error: errorMessage(error),
      };
    }
  }
}
