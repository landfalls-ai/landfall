// github-webhook.controller.ts — `POST /triggers/github` (feature 20260818,
// US6). One route, platform-wide, no `:slug` — see
// `github-webhook-signature.guard.ts`'s header comment for why.
//
// WHICH STATUS CODES MATTER TO GITHUB: any non-2xx is retried with backoff
// and can eventually disable the webhook, same as PagerDuty. So a
// non-qualifying event, a duplicate, and a `ping` are all 200s — only a
// signature/resolution failure (handled entirely inside the guard) is a 401.

import { Controller, HttpCode, Post, Req, UseGuards } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { Inject } from '@nestjs/common';
import type { ConfigStore } from '@landfall/integrations';
import { GithubAppAuth } from '@landfall/integrations';
import { CONFIG_STORE } from '../integrations/config-store.token';
import {
  GithubWebhookSignatureGuard,
  type GithubWebhookRequest,
} from './github-webhook-signature.guard';
import { GithubTriggerService } from './github.service';
import type { GithubTriggerEventType } from './github-webhook.types';

/** Non-secret config shape read off the `github` connection's `ConfigStore`
 * row (data-model.md §1/§7) — read defensively, since this is the same
 * opaque JSON `IntegrationConfigValues` bag every provider's config lives in. */
interface GithubConnectionConfig {
  repoMappings?: Array<{ service: string; owner: string; repo: string }>;
  enabledEventTypes?: GithubTriggerEventType[];
  deployCriticalWorkflows?: Array<{ owner: string; repo: string; workflowFile: string }>;
}

@Controller()
export class GithubWebhookController {
  constructor(
    @Inject(CONFIG_STORE) private readonly store: ConfigStore,
    private readonly triggers: GithubTriggerService,
    private readonly githubAppAuth: GithubAppAuth,
  ) {}

  /**
   * Rate-limited at 120/min per the global throttler's keying — same figure
   * `pagerduty.controller.ts` uses, for the same reasoning (generous next to
   * real traffic, bounded pre-authentication cost for a flood).
   */
  @Post('triggers/github')
  @Throttle({ default: { limit: 120, ttl: 60_000 } })
  @UseGuards(GithubWebhookSignatureGuard)
  @HttpCode(200)
  async ingest(@Req() request: GithubWebhookRequest): Promise<Record<string, unknown>> {
    if (request.githubPing) {
      return { status: 'ok', event: 'ping' };
    }

    const org = request.githubOrg;
    const body = request.githubBody;
    const eventType = request.githubEventType;
    const deliveryId = request.githubDeliveryId ?? '';
    if (!org || !body || !eventType) {
      // Unreachable: the guard attaches all three or throws before returning
      // true. Defensive, and fails CLOSED rather than treating an unverified
      // body as trusted (same posture `pagerduty.controller.ts` documents).
      return { status: 'ignored', reason: 'unverified' };
    }

    const config = await this.connectionConfig(org.id, org.connectionId);

    // installation.deleted / installation_repositories.removed — a
    // connection-state transition, never an incident trigger (research D8).
    if (eventType === 'installation' || eventType === 'installation_repositories') {
      return this.handleConnectionState(org, eventType, body, config);
    }

    const trigger = this.routedEventType(eventType, body, config);
    if (!trigger) {
      // Not one of the four curated types, not enabled, or (for workflow_run)
      // not on a workflow the tenant marked deploy-critical. Accepted and
      // ignored — GitHub did nothing wrong; a non-2xx here would make it
      // retry forever (FR-017's curation, contracts/github-incident-trigger.md).
      return { status: 'ignored', reason: 'not_routed', eventType };
    }

    const entityService = this.mappedService(body, config);
    const outcome = await this.triggers.ingest(org, trigger, deliveryId, body, entityService);
    return outcome.status === 'created'
      ? { status: 'created', incidentId: outcome.incidentId, workspaceUrl: outcome.workspaceUrl }
      : { status: 'duplicate' };
  }

  /**
   * Which curated trigger type (if any) this delivery routes to, per
   * `contracts/github-incident-trigger.md`'s routing table — gated on the
   * connection's own `enabledEventTypes`, and for `workflow_run` additionally
   * on the workflow being one the tenant marked deploy-critical.
   */
  private routedEventType(
    eventType: string,
    body: Record<string, unknown>,
    config: GithubConnectionConfig,
  ): GithubTriggerEventType | undefined {
    const enabled = new Set(config.enabledEventTypes ?? []);

    if (eventType === 'code_scanning_alert' && enabled.has('code_scanning_alert')) {
      return this.qualifyingAction(body) ? 'code_scanning_alert' : undefined;
    }
    if (eventType === 'secret_scanning_alert' && enabled.has('secret_scanning_alert')) {
      return this.qualifyingAction(body) ? 'secret_scanning_alert' : undefined;
    }
    if (eventType === 'dependabot_alert' && enabled.has('dependabot_alert')) {
      return this.qualifyingAction(body) ? 'dependabot_alert' : undefined;
    }
    if (eventType === 'workflow_run' && enabled.has('workflow_run_failed')) {
      const action = String(body.action ?? '');
      const run = (body.workflow_run ?? {}) as Record<string, unknown>;
      const repository = (body.repository ?? {}) as Record<string, unknown>;
      if (action !== 'completed' || run.conclusion !== 'failure') return undefined;
      const path = typeof run.path === 'string' ? run.path : '';
      const workflowFile = path.split('/').pop() ?? path;
      const owner = String((repository.owner as Record<string, unknown> | undefined)?.login ?? '');
      const repo = String(repository.name ?? '');
      const isDeployCritical = (config.deployCriticalWorkflows ?? []).some(
        (w) => w.owner === owner && w.repo === repo && w.workflowFile === workflowFile,
      );
      return isDeployCritical ? 'workflow_run_failed' : undefined;
    }
    return undefined;
  }

  /** `created`/`reopened` only — an alert's other actions (`fixed`, `dismissed`,
   * `resolved`) are not incident-worthy on their own (FR-017's curation). */
  private qualifyingAction(body: Record<string, unknown>): boolean {
    const action = String(body.action ?? '');
    return action === 'created' || action === 'reopened';
  }

  /** The `repoMappings` entry for this event's repo, if the tenant configured one. */
  private mappedService(body: Record<string, unknown>, config: GithubConnectionConfig): string | undefined {
    const repository = (body.repository ?? {}) as Record<string, unknown>;
    const owner = String((repository.owner as Record<string, unknown> | undefined)?.login ?? '');
    const repo = String(repository.name ?? '');
    return (config.repoMappings ?? []).find((m) => m.owner === owner && m.repo === repo)?.service;
  }

  private async connectionConfig(tenantId: string, connectionId: string): Promise<GithubConnectionConfig> {
    const entry = await this.store.get(tenantId, 'github', connectionId);
    return (entry?.nonSecrets as GithubConnectionConfig | undefined) ?? {};
  }

  /**
   * `installation.deleted` / `installation_repositories.removed` — evicts the
   * cached token immediately (research D8) rather than waiting for the next
   * health check. Does not itself flip the connection's `status` in
   * `ConfigStore` here — that write belongs to `IntegrationsService`, which
   * owns every other transition of that field; this only clears the
   * in-memory credential cache so no further call is served a token GitHub
   * may have already invalidated.
   */
  private handleConnectionState(
    org: { connectionId: string },
    eventType: string,
    body: Record<string, unknown>,
    _config: GithubConnectionConfig,
  ): Record<string, unknown> {
    const installation = (body.installation ?? {}) as Record<string, unknown>;
    const installationId = String(installation.id ?? '');
    if (installationId) {
      this.githubAppAuth.evict(installationId);
    }
    return { status: 'acknowledged', eventType, connectionId: org.connectionId };
  }
}
