// flags.module.ts — OpenFeature wiring (pluggable-core T116, research R23).
// Resolves the one provider per process from FEATURE_FLAGS_PROVIDER and sets
// it on the global `OpenFeature` API in a lifecycle hook (not at construction:
// `Test.createTestingModule(...).compile()` builds the graph without running
// `onModuleInit`, so the graph check never touches the global singleton).
// @Global so a feature module injects `FlagsService` without importing this.
import { Global, Inject, Module, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import { AppConfigService } from '@landfall/config';
import { OpenFeature, type Provider } from '@openfeature/server-sdk';
import { FlagsService } from './flags.service';
import { resolveFlagProvider } from './resolve-flag-provider';

export const FLAG_PROVIDER = Symbol('FLAG_PROVIDER');

@Global()
@Module({
  providers: [{ provide: FLAG_PROVIDER, useFactory: resolveFlagProvider, inject: [AppConfigService] }, FlagsService],
  exports: [FlagsService],
})
export class FlagsModule implements OnModuleInit, OnModuleDestroy {
  constructor(@Inject(FLAG_PROVIDER) private readonly provider: Provider) {}

  async onModuleInit(): Promise<void> {
    await OpenFeature.setProviderAndWait(this.provider);
  }

  async onModuleDestroy(): Promise<void> {
    await OpenFeature.clearProviders();
  }
}
