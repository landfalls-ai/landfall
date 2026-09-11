// mapping-passes.controller.ts — 20260825-architecture-auto-mapping (T014).
// contracts/on-demand-rescrape-api.md. Mirrors IntegrationsController's guard/permission
// stack exactly (apps/core-api/src/integrations/integrations.controller.ts): same
// SessionAuthGuard + PoliciesGuard, same 'admin' organization-scoped permission, same
// `o/:slug/...` controller-scoping convention. No new authz mechanism.
//
// Delegates ONLY to MappingPassReadService / MappingPassTriggerService — never to
// MappingPassService.runOne() directly (senior design review M6): the heavy pass only ever
// executes in background-worker.
import { Controller, Get, HttpCode, Param, Post, UseGuards } from '@nestjs/common';
import { PoliciesGuard, RequirePermission } from '@landfall/auth';
import { SessionAuthGuard } from '../onboarding/session-auth.guard';
import { MappingPassReadService } from './mapping-pass-read.service';
import { MappingPassTriggerService } from './mapping-pass-trigger.service';
import type { MappingPassView, ObservationView } from './mapping-pass.types';

@Controller('o/:slug/architecture/mapping-passes')
@UseGuards(SessionAuthGuard, PoliciesGuard)
@RequirePermission('admin', { objectType: 'organization', param: 'slug' })
export class MappingPassesController {
  constructor(
    private readonly reader: MappingPassReadService,
    private readonly trigger: MappingPassTriggerService,
  ) {}

  /** FR-014: trigger a re-derivation on demand. Enqueue-only (M6) — see
   * MappingPassTriggerService.enqueue's own doc comment for the full behavior. */
  @Post()
  @HttpCode(202)
  post(@Param('slug') slug: string): Promise<{ mappingPassId: string; status: string }> {
    return this.trigger.enqueue(slug, 'on-demand');
  }

  /** FR-008/FR-019: what a pass covered/skipped/cost, for an admin checking on a running or
   * finished pass without needing database access. */
  @Get(':id')
  get(@Param('slug') slug: string, @Param('id') id: string): Promise<MappingPassView> {
    return this.reader.getView(slug, id);
  }

  /** List recent passes for an org. */
  @Get()
  list(@Param('slug') slug: string): Promise<MappingPassView[]> {
    return this.reader.listRecent(slug);
  }

  /** SC-003: resolve one attestation's `observationId` back to what it actually observed —
   * added during this implementer's own `/speckit.analyze` self-review. `observations/:id` is
   * a two-segment path, `:id` above is one segment, so the two never collide regardless of
   * declaration order. */
  @Get('observations/:id')
  getObservation(@Param('slug') slug: string, @Param('id') id: string): Promise<ObservationView> {
    return this.reader.getObservation(slug, id);
  }
}
