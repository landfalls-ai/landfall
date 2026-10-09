// resources.controller.ts — specs/20260921-112107-widget-resource-identity
// (T011, contracts/resources-api.md): `GET /o/:slug/resources?key=<entityKey>`.
// Guards mirror the incidents controller: SessionAuthGuard attaches the
// session user, PoliciesGuard asks OpenFGA for `member` on the organization
// resolved from `:slug`. Read-only; 400 on a malformed key; 404 never for an
// unreferenced entity (empty lists instead).
import { BadRequestException, Controller, Get, Param, Query, UseGuards } from '@nestjs/common';
import { PoliciesGuard, RequirePermission } from '@landfall/auth';
import { parseEntityKey, type ResourcePageView } from '@landfall/contracts';
import { SessionAuthGuard } from '../onboarding/session-auth.guard';
import { ResourcesService } from './resources.service';

@Controller('o/:slug/resources')
@UseGuards(SessionAuthGuard, PoliciesGuard)
@RequirePermission('member', { objectType: 'organization', param: 'slug' })
export class ResourcesController {
  constructor(private readonly resources: ResourcesService) {}

  @Get()
  async getResourcePage(@Param('slug') slug: string, @Query('key') key: string | undefined): Promise<ResourcePageView> {
    if (typeof key !== 'string' || !parseEntityKey(key)) {
      throw new BadRequestException('key must be an entity key of the form <kind>:<id>');
    }
    return this.resources.getResourcePage(slug, key);
  }
}
