// slo.controller.ts — SLO Definition CRUD + latest burn-rate read (feature 032,
// Slice A+B of GitHub issue #107). Same /o/:slug guard posture as every other
// tenant-scoped surface; mutating routes are admin-gated (defining what counts
// as a service's SLO is an admin-level decision, mirrors guest-join.controller.ts).
import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  NotFoundException,
  Param,
  Post,
  UseGuards,
} from '@nestjs/common';
import { PoliciesGuard, RequirePermission } from '@landfall/auth';
import { CreateSloDefinitionSchema, type CreateSloDefinition } from '@landfall/contracts';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import { privateCache } from '../common/private-cache';
import { SessionAuthGuard } from '../onboarding/session-auth.guard';
import { SloDefinitionsService } from './slo-definitions.service';
import { SloEvaluatorService } from './slo-evaluator.service';

@Controller('o/:slug/slo')
@UseGuards(SessionAuthGuard, PoliciesGuard)
export class SloController {
  constructor(
    private readonly definitions: SloDefinitionsService,
    private readonly evaluator: SloEvaluatorService,
  ) {}

  @Post()
  @RequirePermission('admin', { objectType: 'organization', param: 'slug' })
  create(
    @Param('slug') slug: string,
    @Body(new ZodValidationPipe(CreateSloDefinitionSchema)) body: CreateSloDefinition,
  ) {
    return this.definitions.create(slug, body);
  }

  @Get()
  @RequirePermission('member', { objectType: 'organization', param: 'slug' })
  @privateCache(30, 60)
  list(@Param('slug') slug: string) {
    return this.definitions.list(slug);
  }

  @Get(':id')
  @RequirePermission('member', { objectType: 'organization', param: 'slug' })
  get(@Param('slug') slug: string, @Param('id') id: string) {
    return this.definitions.get(slug, id);
  }

  @Delete(':id')
  @RequirePermission('admin', { objectType: 'organization', param: 'slug' })
  @HttpCode(204)
  async delete(@Param('slug') slug: string, @Param('id') id: string) {
    await this.definitions.delete(slug, id);
  }

  /** The evaluator's latest cached result, or 404 if this SLO hasn't been
   * evaluated yet (contracts/slo-error-budget.md). */
  @Get(':id/burn-rate')
  @RequirePermission('member', { objectType: 'organization', param: 'slug' })
  async burnRate(@Param('slug') slug: string, @Param('id') id: string) {
    // Confirms the SLO exists (and is this tenant's) before reading the cache,
    // and yields the tenantId the shared cache is keyed by.
    await this.definitions.get(slug, id);
    const tenantId = await this.definitions.resolveTenantId(slug);
    const result = await this.evaluator.getLatest(tenantId, id);
    if (!result) {
      throw new NotFoundException('SLO has not been evaluated recently');
    }
    return result;
  }
}
