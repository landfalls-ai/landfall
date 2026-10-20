import {
  Body,
  Controller,
  HttpCode,
  Param,
  Post,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import type { ServerResponse } from 'node:http';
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
import { ReadOnlyRoleGuard } from '../organizations/read-only-role.guard';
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

  // 20260904-090804 (alert dedup and recovery): 201 only when a room was
  // OPENED; a repeat that attached, a recovery that was recorded and an
  // ignored delivery answer 200 — the `pagerduty.controller.ts` passthrough
  // pattern, since the status depends on the decision.
  @Post()
  @HttpCode(200)
  @UseGuards(IngestTokenGuard)
  async ingest(
    @Body() body: unknown,
    @Req() req: TriggerIngestRequest,
    @Res({ passthrough: true }) response: ServerResponse,
  ): Promise<TriggerResult> {
    // IngestTokenGuard guarantees req.triggerOrg is populated.
    const normalized = normalizeAutomated(body);
    const result = await this.triggers.ingestAutomated(normalized, req.triggerOrg!);
    response.statusCode = result.outcome === 'opened' ? 201 : 200;
    return result;
  }
}

/**
 * Session-authenticated trigger endpoints (feature 002, T017) under a workspace:
 * a manual trigger (any member) and per-tenant ingest-token (re)issue (admin).
 *
 * Guards run in order like the other admin routes: {@link SessionAuthGuard}
 * verifies the native session JWT, then {@link PoliciesGuard} evaluates the
 * per-method {@link RequirePermission} against OpenFGA (tenant resolved from the
 * `:slug` param). {@link ReadOnlyRoleGuard} follows them because the manual
 * trigger opens an incident, which a viewer may not (issue #2408); it does
 * nothing on the admin routes, which a viewer never reaches.
 */
@Controller('o/:slug/triggers')
@UseGuards(SessionAuthGuard, PoliciesGuard, ReadOnlyRoleGuard)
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

  /**
   * (Re)issue this org's Opsgenie webhook shared secret (owner/admin only —
   * story #207, task #382).
   *
   * Same guard/permission shape as `ingest-token` above, and for the same
   * reason: issuing this hands out a credential that can open an incident in
   * this tenant, so it sits at the same trust level as issuing the ingest
   * token, never at member level.
   *
   * The response body is the ONE delivery of the raw secret — it is not stored
   * in recoverable form, so a lost value is re-issued, never retrieved.
   */
  @Post('opsgenie-secret')
  @HttpCode(200)
  @RequirePermission('admin', { objectType: 'organization', param: 'slug' })
  async issueOpsgenieWebhookSecret(
    @Param('slug') slug: string,
    @Req() req: SessionRequest,
  ): Promise<{ secret: string }> {
    return this.triggers.issueOpsgenieWebhookSecret(req.user!.sub, slug);
  }

  /**
   * (Re)issue this org's Buzz trigger shared secret (owner/admin only — feature
   * 20260905-104436-buzz-acp-integration, US4). Same guard/permission shape as
   * `opsgenie-secret` above and for the same reason: this hands out a credential
   * that can open an incident in this tenant. The raw value is returned exactly
   * once; the team pastes it into their Buzz workflow's `call_webhook` header.
   */
  @Post('buzz-secret')
  @HttpCode(200)
  @RequirePermission('admin', { objectType: 'organization', param: 'slug' })
  async issueBuzzWebhookSecret(
    @Param('slug') slug: string,
    @Req() req: SessionRequest,
  ): Promise<{ secret: string }> {
    return this.triggers.issueBuzzWebhookSecret(req.user!.sub, slug);
  }

  /**
   * (Re)issue this org's Alertmanager webhook shared secret (owner/admin only —
   * 20260824-otel-collector, US3, FR-008b). Same guard/permission shape as `opsgenie-secret`
   * above, and for the same reason: issuing this hands out a credential that can open an
   * incident in this tenant.
   *
   * The raw value returned here is what an operator threads into
   * `deploy/aws/modules/observability/variables.tf`'s `alertmanager_webhook_secret` (via a tfvar,
   * never committed) so the rendered `alertmanager.yml`'s `http_config` header matches this
   * organization's stored hash — see that variable's own comment for the two-step bootstrap this
   * implies (issue first, then thread the value into Terraform).
   */
  @Post('alertmanager-secret')
  @HttpCode(200)
  @RequirePermission('admin', { objectType: 'organization', param: 'slug' })
  async issueAlertmanagerWebhookSecret(
    @Param('slug') slug: string,
    @Req() req: SessionRequest,
  ): Promise<{ secret: string }> {
    return this.triggers.issueAlertmanagerWebhookSecret(req.user!.sub, slug);
  }
}
