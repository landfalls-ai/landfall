// credential-invalidation.module.ts — feature 091 (GitHub issue #308, epic #307).
//
// @Global() so any module can inject CREDENTIAL_CACHE_INVALIDATOR without an
// explicit import — the same idiom as flags.module.ts/kv.module.ts/
// mail.module.ts/analytics.module.ts/worker-realtime.module.ts and the shared
// libs (libs/config, libs/auth, libs/persistence, libs/events).
//
// NO `imports` array: unlike the rejected `useExisting: TenantCredentialResolver`
// design (which needed `TenantSignalsModule` to reach the resolver), the hub
// bound here has zero dependencies of its own — see credential-invalidation-hub.ts
// for why that is the entire fix for the senior design review's M1 finding.
import { Global, Module } from '@nestjs/common';
import { CredentialInvalidationHub } from './credential-invalidation-hub';
import { CREDENTIAL_CACHE_INVALIDATOR } from './credential-cache-invalidator.token';

@Global()
@Module({
  providers: [{ provide: CREDENTIAL_CACHE_INVALIDATOR, useClass: CredentialInvalidationHub }],
  exports: [CREDENTIAL_CACHE_INVALIDATOR],
})
export class CredentialInvalidationModule {}
