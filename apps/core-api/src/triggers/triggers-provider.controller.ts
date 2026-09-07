// triggers-provider.controller.ts — `POST /triggers/<provider>[/<slug>]`, the
// ONE public route for every registered `TriggerProvider` (pluggable-core US4,
// research.md R17). Guarded by `TriggerWebhookGuard` (dispatching on the
// provider's `auth.mode`) and capped by `trigger-body-limit.ts` (reading the
// provider's `maxBodyBytes`). Adding a provider to the registry makes its
// route exist; nothing here names one.
//
// THE PATHS ARE ENUMERATED, NOT `:provider`. A `triggers/:provider` pattern
// would also claim `/triggers/slack/interactivity` — the Slack INTERACTIVITY
// route, served by core-api through `EdgeModule`, which casts a vote rather
// than opening an incident (review F6) — and answer it 404 from a process
// that has no such route. Listing `triggers/<id>` for each registered id is
// exact: `slack` is not a provider, so it is not a path here.
//
// THE OLD PER-PROVIDER ROUTES KEEP WORKING FOR ONE RELEASE. `POST
// /triggers/pagerduty/:slug`, `/triggers/opsgenie`, `/triggers/github`,
// `/triggers/alertmanager` and `/triggers/buzz/:slug` are still declared by
// their own controllers, registered BEFORE this one, so Express matches them
// first; they authenticate through thin subclasses of the same guard and
// normalize through the same provider functions. For the three whose response
// contract is bespoke (PagerDuty's event routing, Opsgenie's action dispatch
// and link table, GitHub's tenant curation) this route DELEGATES to that
// controller's handler through `ModuleRef` rather than duplicating it — the
// same code answers both URLs, byte for byte. Every other provider takes the
// uniform path below: `provider.normalize` → the identity-bearing ingest.

import {
  Body,
  Controller,
  HttpCode,
  Logger,
  Post,
  Req,
  Res,
  ServiceUnavailableException,
  UnauthorizedException,
  UnprocessableEntityException,
  UseGuards,
} from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { Throttle } from '@nestjs/throttler';
import type { ServerResponse } from 'node:http';
import { TRIGGER_PROVIDER_IDS } from '@landfall/contracts';
import type { TriggerResult } from '@landfall/contracts';
import type { TriggerProvider } from '@landfall/triggers';
import { AlertmanagerWebhookController } from './alertmanager-webhook.controller';
import { BuzzWebhookController } from './buzz-webhook.controller';
import { GithubWebhookController } from './github-webhook.controller';
import { OpsgenieWebhookController } from './opsgenie-webhook.controller';
import { PagerDutyWebhookController } from './pagerduty.controller';
import type { PagerDutyIngestRequest } from './pagerduty-signature.guard';
import { TriggerProviderRegistry } from './registry';
import { TriggerWebhookGuard, type TriggerWebhookRequest } from './trigger-webhook.guard';
import { TriggersService } from './triggers.service';

/** `triggers/<id>` and `triggers/<id>/:slug` for every registered provider id. */
export const TRIGGER_PROVIDER_ROUTES: readonly string[] = TRIGGER_PROVIDER_IDS.flatMap((id) => [
  `triggers/${id}`,
  `triggers/${id}/:slug`,
]);

@Controller()
export class TriggerProviderController {
  private readonly logger = new Logger(TriggerProviderController.name);

  constructor(
    private readonly registry: TriggerProviderRegistry,
    private readonly triggers: TriggersService,
    private readonly moduleRef: ModuleRef,
  ) {}

  /**
   * Rate-limited at 120/min per the global throttler's keying — the figure
   * `pagerduty.controller.ts` and `github-webhook.controller.ts` use (the
   * shared-header routes carry 60/min on their own paths; the generic path
   * takes the looser of the two, since Caddy's per-IP limit and the global
   * throttler sit in front of it either way).
   */
  @Post([...TRIGGER_PROVIDER_ROUTES])
  @Throttle({ default: { limit: 120, ttl: 60_000 } })
  @UseGuards(TriggerWebhookGuard)
  @HttpCode(200)
  async ingest(
    @Req() request: TriggerWebhookRequest,
    @Body() body: unknown,
    @Res({ passthrough: true }) response: ServerResponse,
  ): Promise<Record<string, unknown>> {
    const providerId = request.triggerProvider;
    const provider = providerId ? this.registry.get(providerId) : undefined;
    const org = request.triggerOrg;
    if (!provider || !org) {
      // Unreachable: the guard attaches both or throws. Defensive, and it fails
      // CLOSED rather than treating an unverified body as trusted.
      throw new UnauthorizedException({ error: 'unauthorized' });
    }

    switch (provider.id) {
      // --- bespoke response contracts: the same handler answers both URLs ----
      case 'pagerduty':
        return this.moduleRef
          .get(PagerDutyWebhookController, { strict: false })
          .ingest(request as unknown as PagerDutyIngestRequest, response);
      case 'opsgenie':
        response.statusCode = 202;
        return plain(await this.moduleRef.get(OpsgenieWebhookController, { strict: false }).ingest(request, body));
      case 'github':
        return this.moduleRef.get(GithubWebhookController, { strict: false }).ingest(request);
      case 'alertmanager':
        response.statusCode = 202;
        return plain(await this.moduleRef.get(AlertmanagerWebhookController, { strict: false }).ingest(request, body));
      case 'buzz':
        return plain(await this.moduleRef.get(BuzzWebhookController, { strict: false }).ingest(request, body));
      default:
        return this.ingestUniform(provider, org, body, response);
    }
  }

  /**
   * The uniform path: the provider recognizes and maps the body, and the
   * identity-bearing ingest decides open / attach / repeat / recovery. 201
   * only when a room was OPENED; everything else answers 200 — the
   * `triggers.controller.ts` passthrough pattern, since the status depends on
   * the decision. An unrecognized body is 422 with no incident created.
   */
  private async ingestUniform(
    provider: TriggerProvider,
    org: { id: string; slug: string },
    body: unknown,
    response: ServerResponse,
  ): Promise<Record<string, unknown>> {
    if (provider.capabilities().detection && !provider.detects(body)) {
      throw new UnprocessableEntityException(
        `Unrecognized trigger payload: expected a ${provider.id} delivery`,
      );
    }
    const normalized = provider.normalize(body, new Date());

    let result: TriggerResult;
    try {
      result =
        provider.id === 'grafana'
          ? await this.triggers.ingestGrafana(normalized, org)
          : await this.triggers.ingestAutomated(normalized, org);
    } catch (error) {
      if (error instanceof UnprocessableEntityException) throw error;
      this.logger.error(
        `${provider.id} ingest failed — org=${org.slug}: ${(error as Error).message}`,
      );
      throw new ServiceUnavailableException({ error: 'unavailable' });
    }
    response.statusCode = result.outcome === 'opened' ? 201 : 200;
    return result as unknown as Record<string, unknown>;
  }
}

/** A typed response object as the plain record Nest serializes. */
function plain(value: object): Record<string, unknown> {
  return { ...(value as Record<string, unknown>) };
}
