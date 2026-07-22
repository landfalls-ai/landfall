import {
  Controller,
  HttpCode,
  Param,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import { PoliciesGuard, RequirePermission } from '@landfall/auth';
import {
  SessionAuthGuard,
  type SessionRequest,
} from '../onboarding/session-auth.guard';
import { ScimService } from './scim.service';

/** Response of `POST /o/:slug/scim/enable` — the raw token, returned once. */
interface EnableScimResponse {
  token: string;
}

/**
 * Per-org SCIM administration (US6/T066). Owner/admin-only endpoints to enable
 * or disable inbound SCIM provisioning for a workspace.
 *
 * Guards run in order like the SSO admin routes: {@link SessionAuthGuard}
 * verifies the native session JWT, then {@link PoliciesGuard} asks OpenFGA
 * whether `user:<sub>` holds `admin` on `organization:<tenantId>` (resolved from
 * the `:slug` param). Only org admins may issue/rotate the SCIM token.
 */
@Controller('o/:slug/scim')
@UseGuards(SessionAuthGuard, PoliciesGuard)
@RequirePermission('admin', { objectType: 'organization', param: 'slug' })
export class ScimAdminController {
  constructor(private readonly scim: ScimService) {}

  /**
   * Enables SCIM and returns a freshly-generated per-org bearer token. The raw
   * token is shown exactly once (only its hash is stored); re-enabling rotates.
   */
  @Post('enable')
  @HttpCode(201)
  async enable(
    @Param('slug') slug: string,
    @Req() req: SessionRequest,
  ): Promise<EnableScimResponse> {
    return this.scim.enable(req.user!.sub, slug);
  }

  /** Disables SCIM for the org and clears the stored token hash. */
  @Post('disable')
  @HttpCode(204)
  async disable(
    @Param('slug') slug: string,
    @Req() req: SessionRequest,
  ): Promise<void> {
    await this.scim.disable(req.user!.sub, slug);
  }
}
