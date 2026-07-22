import { DynamicModule, Global, Module } from '@nestjs/common';
import { AppConfigModule } from '@landfall/config';
import { PersistenceModule } from '@landfall/persistence';
import { JwtAuthGuard } from './jwt-auth.guard';
import { OpenFgaService } from './openfga.service';
import { PoliciesGuard } from './policies.guard';
import { RolesGuard } from './roles.guard';
import { TenantContext } from './tenant-context';

/**
 * Global auth module (T017/T018). Provides the request-scoped
 * {@link TenantContext} and the {@link JwtAuthGuard} / {@link RolesGuard}
 * guards, and imports {@link AppConfigModule} (Keycloak config) and
 * {@link PersistenceModule} (tenant lookup). Everything is exported so consuming
 * apps can wire the guards globally (e.g. via `APP_GUARD`) or per-route.
 */
@Global()
@Module({
  imports: [AppConfigModule, PersistenceModule],
  providers: [
    TenantContext,
    JwtAuthGuard,
    RolesGuard,
    OpenFgaService,
    PoliciesGuard,
  ],
  exports: [
    TenantContext,
    JwtAuthGuard,
    RolesGuard,
    OpenFgaService,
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
