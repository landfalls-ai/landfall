import {
  Body,
  Controller,
  Get,
  Param,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import { PoliciesGuard, RequirePermission } from '@landfall/auth';
import type { ConnectedPlugin, RawResult } from '@landfall/signals';
import {
  SessionAuthGuard,
  type SessionRequest,
} from '../onboarding/session-auth.guard';
import { SignalsService } from './signals.service';

/** Request body for a plugin invocation: a provider operation + provider-shaped params. */
interface InvokeBody {
  operation: string;
  params?: Record<string, unknown>;
}

/**
 * Read-only, tenant-scoped telemetry plugin endpoints (feature 002, US2 —
 * RAW-data plugins). Per contracts/signals-query.md:
 *
 *   GET  /o/:slug/plugins                                  — list connected plugins + ops
 *   POST /o/:slug/incidents/:id/plugins/:source/invoke     — { operation, params } → RawResult
 *
 * Guards run in order: {@link SessionAuthGuard} verifies the native session JWT,
 * then {@link PoliciesGuard} checks active `member` on the org (tenant resolved
 * from `:slug`). The invoke only *reads* from the provider — the POST verb is
 * transport, not a mutation of provider state (FR-007/FR-022). The response is
 * the `RawResult` envelope as-is; the platform does not reshape the payload.
 */
@Controller('o/:slug')
@UseGuards(SessionAuthGuard, PoliciesGuard)
@RequirePermission('member', { objectType: 'organization', param: 'slug' })
export class SignalsController {
  constructor(private readonly signals: SignalsService) {}

  @Get('plugins')
  async listPlugins(
    @Param('slug') slug: string,
    @Req() req: SessionRequest,
  ): Promise<{ plugins: ConnectedPlugin[] }> {
    // Resolve (and thereby validate) the tenant for the slug before listing.
    await this.signals.resolveTenant(slug, req.user!.sub);
    return { plugins: this.signals.listPlugins() };
  }

  @Post('incidents/:id/plugins/:source/invoke')
  async invoke(
    @Param('slug') slug: string,
    @Param('id') id: string,
    @Param('source') source: string,
    @Body() body: InvokeBody,
    @Req() req: SessionRequest,
  ): Promise<RawResult> {
    const { ctx } = await this.signals.resolveContext(slug, id, req.user!.sub);
    return this.signals.invoke(
      source,
      body.operation,
      body.params ?? {},
      ctx,
      id,
    );
  }
}
