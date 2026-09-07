import { DynamicModule, Global, Module } from '@nestjs/common';
import { AppConfigModule, AppConfigService } from '@landfall/config';
import { PersistenceModule } from '@landfall/persistence';
import { AUTHORIZER } from './authorizer';
import { JwtAuthGuard } from './jwt-auth.guard';
import { OpenFgaService } from './openfga.service';
import { PoliciesGuard } from './policies.guard';
import { resolveAuthorizer } from './resolve-authorizer';
import { RolesGuard } from './roles.guard';
import { TenantContext } from './tenant-context';

/**
 * Global auth module (T017/T018). Provides the request-scoped
 * {@link TenantContext} and the {@link JwtAuthGuard} / {@link RolesGuard}
 * guards, and imports {@link AppConfigModule} (Keycloak config) and
 * {@link PersistenceModule} (tenant lookup). Everything is exported so consuming
 * apps can wire the guards globally (e.g. via `APP_GUARD`) or per-route.
 *
 * Pluggable-core T111 (research.md R21): fine-grained authorization is resolved
 * by {@link resolveAuthorizer} from the `AUTHORIZER` selector and injected as
 * {@link AUTHORIZER}. `OpenFgaService` connects eagerly in `onModuleInit`, so
 * it is constructed ONLY when the selector says `openfga` — under `memory` the
 * class token resolves to `null` and no OpenFGA call is ever attempted (the
 * same shape `EventsModule` uses for NATS). The class token stays exported for
 * anything that still reaches it directly.
 */
@Global()
@Module({
  imports: [AppConfigModule, PersistenceModule],
  providers: [
    TenantContext,
    JwtAuthGuard,
    RolesGuard,
    {
      provide: OpenFgaService,
      useFactory: (config: AppConfigService): OpenFgaService | null =>
        config.authorizer === 'openfga' ? new OpenFgaService(config) : null,
      inject: [AppConfigService],
    },
    { provide: AUTHORIZER, useFactory: resolveAuthorizer, inject: [AppConfigService, OpenFgaService] },
    PoliciesGuard,
  ],
  exports: [
    TenantContext,
    JwtAuthGuard,
    RolesGuard,
    OpenFgaService,
    AUTHORIZER,
    PoliciesGuard,
  ],
})
export class AuthModule {
  /** Convenience factory; the module currently needs no runtime options. */
  static forRoot(): DynamicModule {
    return {
      module: AuthModule,
      global: true,
    };
  }
}
