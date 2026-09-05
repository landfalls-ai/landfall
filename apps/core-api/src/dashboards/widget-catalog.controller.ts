// widget-catalog.controller.ts — feature 20260904-130050 (canvas widgets v3). The
// widget catalog over REST for the organization's members (the web app's docs
// links, the local CLI's `describe_widget_types` with examples). Static per build;
// its own controller because the dashboards controller is mounted under
// `o/:slug/incidents/:incidentId` (review finding 8).
import { Controller, Get, Param, UseGuards } from '@nestjs/common';
import { PoliciesGuard, RequirePermission } from '@landfall/auth';
import { WIDGET_CATALOG, WIDGET_TYPES } from '@landfall/widget-catalog';
import { SessionAuthGuard } from '../onboarding/session-auth.guard';

@Controller('o/:slug/widgets')
@UseGuards(SessionAuthGuard, PoliciesGuard)
@RequirePermission('member', { objectType: 'organization', param: 'slug' })
export class WidgetCatalogController {
  @Get('catalog')
  catalog(@Param('slug') _slug: string) {
    void _slug;
    return { types: WIDGET_TYPES.map((t) => WIDGET_CATALOG[t]) };
  }
}
