// selfmon.controller.ts — the public SNS ingest endpoint (T024) and the
// member-scoped coverage read (T045).
//
// TWO SURFACES, DELIBERATELY DIFFERENT POSTURES:
//
//   POST /triggers/aws-sns          — public, no bearer token, authenticated by
//                                     `SnsSignatureGuard` (proof of origin).
//   GET  /o/:slug/self-monitoring/coverage — ordinary session + policy guards,
//                                     exactly like every other org-scoped read.

import {
  Controller,
  Get,
  HttpCode,
  Param,
  Post,
  Req,
  Res,
  UnauthorizedException,
  ServiceUnavailableException,
  UseGuards,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import type { ServerResponse } from 'node:http';
import { PoliciesGuard, RequirePermission } from '@landfall/auth';
import { AppConfigService } from '@landfall/config';
import { PrismaService, resolveTenantIdBySlug } from '@landfall/persistence';
import { NotFoundException } from '@nestjs/common';
import { SessionAuthGuard } from '../onboarding/session-auth.guard';
import { SnsSignatureGuard, type SnsIngestRequest } from './sns-signature.guard';
import {
  OrgNotConfigured,
  SelfMonService,
  SubscribeUrlRejected,
} from './selfmon.service';
import {
  RECONCILE_INTERVAL_MS,
  SelfMonReconcileService,
} from './selfmon-reconcile.service';
import { SelfMonRejectionAudit } from './rejection-audit';

@Controller()
export class SelfMonController {
  constructor(
    private readonly service: SelfMonService,
    private readonly reconcile: SelfMonReconcileService,
    private readonly rejections: SelfMonRejectionAudit,
    private readonly config: AppConfigService,
    private readonly prisma: PrismaService,
  ) {}

  /**
   * `POST /triggers/aws-sns` — contracts/sns-ingest.md.
   *
   * Rate-limited at 30/min (FR-007). Generous: real traffic is at most two
   * subscription confirmations plus a handful of alarms per month. Two further
   * layers already sit in front — Caddy's per-IP 60/10s and the global 300/60s
   * throttler — so this one exists to make the endpoint's own budget explicit.
   *
   * SNS sends JSON with `Content-Type: text/plain`, which Express's JSON parser
   * will not touch; the guard reads `req.rawBody` (already enabled in `main.ts`)
   * and parses it itself. Getting this wrong yields an empty body and a
   * confusing "malformed payload" for every genuine message.
   *
   * NEVER 5xx FOR AN AUTHENTIC-BUT-UNPROCESSABLE MESSAGE. A 5xx makes SNS retry
   * indefinitely, so an unrecognized shape, a non-allow-listed alarm and a
   * replayed delivery all return 200. Only genuine misconfiguration returns 503,
   * and that is a state a human has to fix anyway.
   */
  @Post('triggers/aws-sns')
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @UseGuards(SnsSignatureGuard)
  async ingest(
    @Req() request: SnsIngestRequest,
    @Res({ passthrough: true }) response: ServerResponse,
  ): Promise<Record<string, unknown>> {
    const envelope = request.snsEnvelope;
    if (!envelope) {
      // Unreachable: the guard attaches it or throws. Defensive, and it fails
      // CLOSED rather than treating an unverified body as trusted.
      throw new UnauthorizedException({ error: 'unauthorized' });
    }

    try {
      const outcome = await this.service.handle(envelope);
      response.statusCode = outcome.httpStatus;
      const { httpStatus: _ignored, ...body } = outcome;
      return body as Record<string, unknown>;
    } catch (error) {
      if (error instanceof SubscribeUrlRejected) {
        // §8: an off-host or unreachable SubscribeURL is an authentication-class
        // failure and gets the SAME uniform 401 as every other one.
        await this.rejections.record('subscribe_url_rejected', 'sns', {
          reason: error.reason,
          topicArn: envelope.TopicArn,
        });
        throw new UnauthorizedException({ error: 'unauthorized' });
      }
      if (error instanceof OrgNotConfigured) {
        await this.rejections.record('not_configured', 'sns', { slug: error.slug });
        throw new ServiceUnavailableException({ error: 'unavailable' });
      }
      throw error;
    }
  }

  /**
   * `GET /o/:slug/self-monitoring/coverage` — contracts/coverage-api.md.
   *
   * The surface that makes SILENCE DISTINGUISHABLE FROM HEALTH. Mounted whenever
   * the module is registered and NOT gated on `SELFMON_ENABLED`: reporting that
   * ingest is off is precisely its job.
   */
  @Get('o/:slug/self-monitoring/coverage')
  @HttpCode(200)
  @UseGuards(SessionAuthGuard, PoliciesGuard)
  @RequirePermission('member', { objectType: 'organization', param: 'slug' })
  async coverage(@Param('slug') slug: string): Promise<Record<string, unknown>> {
    // A direct organization.findUnique matches zero rows under landfall_app's
    // FORCE ROW LEVEL SECURITY, regardless of whether the org exists — see
    // selfmon.service.ts's resolveOrg() for the full story of this bug.
    const orgId = await resolveTenantIdBySlug(this.prisma, slug);
    if (!orgId) {
      // Safe behind the session guard: unlike the ingest endpoint, this cannot
      // be used as an unauthenticated slug-existence oracle.
      throw new NotFoundException(`Organization not found: ${slug}`);
    }
    const org = { id: orgId };

    const selfmon = this.config.selfMonitoring;
    const lastSweepAt = await this.reconcile.getLastSweepAt();
    const lastGapDetectedAt = await this.reconcile.getLastGapDetectedAt();

    return {
      ingestEnabled: selfmon.enabled,
      reconcileEnabled: selfmon.reconcileEnabled,
      // A BOOLEAN, never the ARN: the ARN embeds the AWS account id and there is
      // no reason to hand that to every org member.
      topicArnConfigured: selfmon.topicArn !== '',
      lastSweepAt: lastSweepAt ? lastSweepAt.toISOString() : null,
      sweepStale: await this.reconcile.isSweepStale(),
      lastGapDetectedAt: lastGapDetectedAt ? lastGapDetectedAt.toISOString() : null,
      gapsLast24h: await this.reconcile.countGapsLast24h(org.id),
      allowlistedAlarms: await this.reconcile.describeCoverage(org.id),
      reconcileIntervalMs: RECONCILE_INTERVAL_MS,
      independentChannel: {
        kind: 'email-on-sns-topic',
        // A CONSTANT `true`, and that honesty is the point. This is not a health
        // check: Landfall cannot confirm the email subscription still exists,
        // that the address still receives, or that the mail is not in spam.
        // Pretending otherwise would manufacture exactly the false confidence
        // US3 exists to prevent. The note ships in the payload so no UI can
        // silently render this as a green tick.
        assumedActive: true,
        note:
          'Landfall cannot verify this channel — it is deliberately outside Landfall. ' +
          'Verified by the operator receiving mail, not by this endpoint.',
      },
    };
  }
}
