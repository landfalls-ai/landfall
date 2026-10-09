// factory-registry.ts — SourcePluginFactoryRegistry (specs/20260906-202137-pluggable-core,
// US4, research R16). Keyed by source id; a duplicate registration THROWS rather than
// replacing, because two factories claiming one source is a wiring mistake and the
// second one silently winning is exactly the kind of drift the registry exists to end.

import type { SourcePluginFactory } from '../plugins/factory';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyFactory = SourcePluginFactory<any>;

export class SourcePluginFactoryRegistry {
  private readonly factories = new Map<string, AnyFactory>();

  register(factory: AnyFactory): this {
    if (this.factories.has(factory.sourceId)) {
      throw new Error(`SourcePluginFactoryRegistry: a factory for source "${factory.sourceId}" is already registered`);
    }
    this.factories.set(factory.sourceId, factory);
    return this;
  }

  get(sourceId: string): AnyFactory | undefined {
    return this.factories.get(sourceId);
  }

  has(sourceId: string): boolean {
    return this.factories.has(sourceId);
  }

  /** In registration order. */
  list(): AnyFactory[] {
    return [...this.factories.values()];
  }

  /** specs/20261003-020000-k8s-cluster-agent (S8): the source ids gated by incident involvement. */
  involvementGated(): Set<string> {
    return new Set(this.list().filter((f) => f.requiresInvolvement === true).map((f) => f.sourceId));
  }

  /** Source id → integration id, for every registered factory. */
  sourceToIntegration(): Record<string, string> {
    return Object.fromEntries(this.list().map((f) => [f.sourceId, f.integrationId]));
  }
}
