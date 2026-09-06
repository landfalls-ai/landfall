// secrets.module.ts — provides SecretsBackend ONCE per process (pluggable-core
// T028/T029, research.md R7, senior review F16).
//
// Deliberately NOT `@Global()`: exactly two modules inject the backend
// (`IntegrationsModule` for PrismaConfigStore, `TenantIdpModule` for
// TenantIdpService), and both already declare their imports explicitly. A
// global module would let any future service reach tenant secret values with
// no visible import edge — the opposite of what feature 041's "only
// PrismaConfigStore reads secrets" posture wants. Two explicit `imports:
// [SecretsModule]` lines cost nothing and keep the dependency reviewable.
// Nest builds one instance per module class regardless of how many modules
// import it, so both consumers share the same store.
import { Module } from '@nestjs/common';
import { AppConfigService } from '@landfall/config';
import { SecretsBackend } from '../integrations/secrets-backend.port';
import { resolveSecretsBackend } from './resolve-secrets-backend';

@Module({
  providers: [
    { provide: SecretsBackend, useFactory: resolveSecretsBackend, inject: [AppConfigService] },
  ],
  exports: [SecretsBackend],
})
export class SecretsModule {}
