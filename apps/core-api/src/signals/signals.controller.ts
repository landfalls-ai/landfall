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
  /** Feature 046 (FR-023): which of the organization's connections for this
   * source to read. Required when the organization has more than one — omitting
   * it is refused as `ambiguous` rather than guessed, and naming one that does
   * not exist is an error rather than a fallback. */
  connectionId?: string;
  /** Feature 079 (FR-013): which declared member account of a management
   * connection to read. An undeclared account is refused (`unknown-account`),
   * never served from the management account instead. */
  accountId?: string;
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
    // Resolve (and thereby validate) the tenant for the slug, then list only what
    // THIS organization has configured (FR-033) — not whatever the process
    // happens to be connected to, which is what this used to return.
    const { tenantId } = await this.signals.resolveTenant(slug, req.user!.sub);
    return { plugins: await this.signals.listPlugins(tenantId) };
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
      // The connection (and, 079, the member account) ride on the CONTEXT,
      // never in `params` — params are passed verbatim to the provider SDK, so
      // a scoping decision must not travel in them (research D2).
      {
        ...ctx,
        ...(body.connectionId ? { connectionId: body.connectionId } : {}),
        ...(body.accountId ? { accountId: body.accountId } : {}),
      },
      id,
    );
  }
}
