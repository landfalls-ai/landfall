// Demo controller proving the edge wiring: path-based `/o/:slug` tenant
// resolution + JWT auth together (FR-010, FR-021). Not the full API surface —
// downstream proxying/composition is added when those endpoints land.
import { Controller, Get, UseGuards } from '@nestjs/common';
import {
  CurrentTenant,
  CurrentUser,
  JwtAuthGuard,
  TenantContext,
} from '@landfall/auth';
import type { AuthenticatedUser } from '@landfall/auth';

/** Shape returned by {@link WhoAmIController.whoami}. */
interface WhoAmIResponse {
  slug?: string;
  tenantId?: string;
  userId?: string;
  roles: string[];
}

@Controller('o/:slug')
export class WhoAmIController {
  /**
   * Returns the resolved tenant + authenticated caller for the request. The
   * tenant is resolved by TenantContextMiddleware from the `/o/:slug` path; the
   * user is filled in by JwtAuthGuard after verifying the Keycloak JWT.
   */
  @Get('whoami')
  @UseGuards(JwtAuthGuard)
  whoami(
    @CurrentTenant() tenant: TenantContext | undefined,
    @CurrentUser() user: AuthenticatedUser | undefined,
  ): WhoAmIResponse {
    return {
      slug: tenant?.slug,
      tenantId: tenant?.tenantId,
      userId: user?.sub,
      roles: user?.roles ?? [],
    };
  }
}
