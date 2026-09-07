// fake-plugin.ts — feature 051 (T011) test fixture for US3 / SC-004.
//
// A `SourcePlugin` for a provider that DOES NOT EXIST. That is the whole point:
// SC-004 claims "a plugin registered after this feature ships is reachable with
// no further diagnosis-agent code change", and the only honest way to test a
// claim about a *future* provider is with one the tree has never heard of.
// `'fake-provider'` is deliberately not a name under `libs/signals/src/plugins/`,
// so nothing in `live-data.ts` — and nothing in the structural guard that reads
// that directory (`diagnosis-scope.structural.spec.ts`) — could be
// accommodating it by accident.
//
// Shaped after `libs/signals/src/plugins/datadog/datadog.plugin.ts`: same
// read-only `SourcePlugin` contract, same `rawResult` passthrough envelope, no
// mutation method. It just answers from a canned map instead of an API client,
// so it holds no credential and performs no I/O.
//
// TEST-ONLY. It lives under `test-fixtures/` and is imported by specs; no
// production module registers it.

import {
  rawResult,
  type OperationDescriptor,
  type RawResult,
  type SourceKind,
  type SourcePlugin,
  type TenantContext,
} from '@landfall/signals';

/** One recorded call, so a test can assert the plugin itself was reached. */
export interface FakePluginCall {
  operation: string;
  params: Record<string, unknown>;
  ctx: TenantContext;
}

export interface FakePluginOptions {
  /** The invented source name. Defaults to `'fake-provider'`. */
  source?: string;
  /** Advertised read operations → the raw payload each answers with. */
  responses?: Record<string, unknown>;
  /** 20260906-204144-data-source-sdk: the kind every advertised operation carries. Defaults to `metrics`. */
  kind?: SourceKind;
}

/**
 * A read-only plugin for an invented source.
 *
 * `operations()` is derived from the `responses` map rather than hardcoded, so a
 * test adding an operation gets it advertised in `PluginRegistry.list()` — and
 * therefore in `buildLiveScope`'s operation vocabulary — with no second list to
 * keep in step. Same reason `live-data.ts` derives its scope from the registry.
 */
export class FakeSourcePlugin implements SourcePlugin {
  readonly source: string;

  /** Every `invoke()` this plugin received, in order. */
  readonly calls: FakePluginCall[] = [];

  private readonly responses: Record<string, unknown>;
  private readonly kind: SourceKind;

  constructor(options: FakePluginOptions = {}) {
    this.source = options.source ?? 'fake-provider';
    this.kind = options.kind ?? 'metrics';
    this.responses = options.responses ?? {
      fetchWidgets: { widgets: ['widget-a', 'widget-b'] },
      searchEntries: { entries: [{ message: 'fake entry' }] },
    };
  }

  operations(): OperationDescriptor[] {
    return Object.keys(this.responses).map((operation) => ({
      operation,
      kind: this.kind,
      description: `${operation} (fake provider, test fixture)`,
      params: {},
    }));
  }

  /**
   * Record the call, then answer verbatim from the canned map.
   *
   * Throws on an unknown operation exactly as the real plugins do — the registry
   * catches that into a `partial` envelope, so a test can exercise the
   * graceful-degradation path against a fake as faithfully as against Datadog.
   */
  async invoke(
    operation: string,
    params: Record<string, unknown>,
    ctx: TenantContext,
  ): Promise<RawResult> {
    this.calls.push({ operation, params, ctx });
    if (!(operation in this.responses)) {
      throw new Error(`Unknown ${this.source} operation: ${operation}`);
    }
    return rawResult(this.source, operation, params, this.responses[operation]);
  }
}
