// widget-module-store.ts — the engine state core-api owns regardless of WHERE
// widgets execute (pluggable-core T060, research.md R13).
//
// Before the WidgetExecutor port, `DashboardsEngine` held these three itself:
// the signing keys, the module registry and the feature-002 `SignalsDataProxy`.
// They are pulled out into one injectable so that the in-process executor
// (`resolve-widget-executor.ts`, WIDGET_EXECUTOR=inprocess) can be built OVER
// THE SAME INSTANCES the engine compiles and signs into — that is what keeps
// the default byte-identical: one registry, one key, one proxy, exactly as when
// `renderWidgetWith` constructed a `PanelHost` from them directly.
//
// codegen + `buildModule` stay here in core-api whichever executor is selected
// (the agent is here); an executor only ever receives the finished, signed
// publication.
import { Injectable } from '@nestjs/common';
import { PluginRegistry } from '@landfall/signals';
import { EphemeralKeyProvider, ModuleRegistry, SignalsDataProxy, type KeyProvider } from '@landfall/dashboard-engine';
import { buildLiveResourceResolver } from './live-resource-catalog';

@Injectable()
export class WidgetModuleStore {
  readonly keys: KeyProvider = new EphemeralKeyProvider(); // TODO(D4): Vault
  readonly registry = new ModuleRegistry(this.keys);
  readonly proxy: SignalsDataProxy;

  constructor(pluginRegistry: PluginRegistry) {
    // Feature 022: give the proxy the live resource catalog so an agent-built
    // widget's abstract resource key resolves to real CloudWatch data (LocalStack).
    this.proxy = new SignalsDataProxy(pluginRegistry, buildLiveResourceResolver());
  }
}
