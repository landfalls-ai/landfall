import {
  Body,
  Controller,
  HttpCode,
  Param,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import { PoliciesGuard, RequirePermission } from '@landfall/auth';
import {
  ManualTriggerSchema,
  type ManualTrigger,
  type TriggerResult,
} from '@landfall/contracts';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import {
  SessionAuthGuard,
  type SessionRequest,
} from '../onboarding/session-auth.guard';
import {
  IngestTokenGuard,
  type TriggerIngestRequest,
} from './ingest-token.guard';
import { normalizeAutomated } from './normalize';
import { TriggersService } from './triggers.service';

/**
 * Automated trigger ingest (feature 002, T017): `POST /triggers`, authenticated
 * by the per-tenant ingest token (the tenant is resolved from the token by
 * {@link IngestTokenGuard}). Accepts a Datadog-webhook- or CloudWatch-alarm-
 * shaped body; an unparseable payload is rejected 422 with no incident created.
 */
@Controller('triggers')
export class TriggerIngestController {
  constructor(private readonly triggers: TriggersService) {}

  @Post()
  @HttpCode(201)
  @UseGuards(IngestTokenGuard)
  async ingest(
    @Body() body: unknown,
    @Req() req: TriggerIngestRequest,
  ): Promise<TriggerResult> {
    // IngestTokenGuard guarantees req.triggerOrg is populated.
    const normalized = normalizeAutomated(body);
    return this.triggers.ingestAutomated(normalized, req.triggerOrg!);
  }
}

/**
 * Session-authenticated trigger endpoints (feature 002, T017) under a workspace:
 * a manual trigger (any member) and per-tenant ingest-token (re)issue (admin).
 *
 * Guards run in order like the other admin routes: {@link SessionAuthGuard}
 * verifies the native session JWT, then {@link PoliciesGuard} evaluates the
 * per-method {@link RequirePermission} against OpenFGA (tenant resolved from the
 * `:slug` param).
 */
@Controller('o/:slug/triggers')
@UseGuards(SessionAuthGuard, PoliciesGuard)
export class TriggersController {
  constructor(private readonly triggers: TriggersService) {}

  /** Manual trigger (any active member of the org). */
  @Post()
  @HttpCode(201)
  @RequirePermission('member', { objectType: 'organization', param: 'slug' })
  async manual(
    @Param('slug') slug: string,
    @Body(new ZodValidationPipe(ManualTriggerSchema)) body: ManualTrigger,
    @Req() req: SessionRequest,
  ): Promise<TriggerResult> {
    return this.triggers.ingestManual(body, slug, req.user!.sub);
  }

  /** (Re)issue the per-tenant ingest token (owner/admin only). */
  @Post('ingest-token')
  @HttpCode(200)
  @RequirePermission('admin', { objectType: 'organization', param: 'slug' })
  async issueIngestToken(
    @Param('slug') slug: string,
    @Req() req: SessionRequest,
  ): Promise<{ token: string }> {
    return this.triggers.issueIngestToken(req.user!.sub, slug);
  }
}
