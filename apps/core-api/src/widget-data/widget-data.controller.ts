// widget-data.controller.ts — feature 046, FR-030/FR-036/FR-041.
//
// The far side of the credential wall. Sandboxed widget code calls HERE with a
// capability token; Landfall — which has the organization context — performs the
// provider call and returns the raw envelope. The widget never calls the
// provider, never holds a credential, and cannot reach a cloud provider at all.
//
// The scoping property is structural, not a validation rule: `tenantId`,
// `integrationId` and `connectionId` are read from the VERIFIED TOKEN and from
// nowhere else. A body field of the same name is ignored, not merged. There is no
// assignment from request to scope to get wrong (FR-036).

import { Body, Controller, Headers, HttpCode, Post } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { AuditService } from '@landfall/observability';
import type { RawResult } from '@landfall/signals';
import { sourcesForIntegration, TenantCredentialResolver } from '../signals/tenant-credential-resolver';
import { TenantPluginRegistry } from '../signals/tenant-plugin-registry';
import { WidgetTokenService, withinScope } from './widget-token.service';

interface WidgetDataBody {
  source: string;
  operation: string;
  params?: Record<string, unknown>;
}

/** One shape for every authentication failure. Deliberately reason-free: a caller
 * must not be able to tell "expired" from "forged" from "wrong audience", or the
 * endpoint becomes an oracle. */
const INVALID_TOKEN = { error: 'invalid-token' } as const;

@Controller('widget-data')
export class WidgetDataController {
  constructor(
    private readonly tokens: WidgetTokenService,
    private readonly registry: TenantPluginRegistry,
    private readonly resolver: TenantCredentialResolver,
    private readonly audit: AuditService,
  ) {}

  /**
   * FR-041: rate-limited and audited server-side, identifying the organization,
   * connection, viewer and resource — the same guarantees the direct read path
   * has. The limit is per-IP by `@nestjs/throttler`'s default tracker; the token's
   * own short TTL bounds what a leaked one could do regardless.
   */
  @Post()
  @HttpCode(200)
  @Throttle({ default: { limit: 120, ttl: 60_000 } })
  async fetch(
    @Headers('authorization') authorization: string | undefined,
    @Body() body: WidgetDataBody,
  ): Promise<RawResult | { error: string } | { status: number; error: string }> {
    const raw = /^Bearer (.+)$/.exec(authorization ?? '')?.[1];
    if (!raw) return INVALID_TOKEN;

    const verified = this.tokens.verify(raw);
    if (!verified.ok) return INVALID_TOKEN;
    const claims = verified.claims;

    const source = String(body?.source ?? '');
    const operation = String(body?.operation ?? '');

    // The declared scope from the DURABLE descriptor, carried as a signed claim.
    if (!withinScope(claims, source, operation)) {
      return { status: 403, error: 'out-of-scope' };
    }

    // The source must be one the token's integration actually serves. Without this
    // a token minted for the organization's Datadog connection would authorize a
    // CloudWatch read, which is a different account entirely.
    //
    // Uses `sourcesForIntegration` (a one-to-many check), not an equality check
    // against a single "the" source: since 627-aws-security-signals an AWS-minted
    // token's `integrationId` ('aws') legitimately covers FOUR sources
    // (cloudwatch/guardduty/securityhub/wafv2), all backed by the same stored
    // connection/credential. The security property this line enforces is "this
    // token's integration may reach this source at all" — the actual per-operation
    // fine-grained gate is `withinScope` above, which checks the token's signed
    // `resources` allow-list. Narrowing this check to one arbitrary source would be
    // a live regression (senior design review M1), not a stricter boundary.
    if (!sourcesForIntegration(claims.integrationId).includes(source)) {
      return { status: 403, error: 'out-of-scope' };
    }

    // FR-024/FR-039: a connection that has been removed refuses here, plainly. It
    // is NOT repointed at a remaining account.
    const resolved = await this.resolver.resolve(claims.tenantId, source, claims.connectionId);
    if (resolved.status !== 'ok') {
      return { status: 409, error: resolved.status };
    }

    const result = await this.registry.invoke(
      source,
      operation,
      body.params ?? {},
      // Every scoping value comes from the token. Nothing from the body.
      {
        tenantId: claims.tenantId,
        actorId: claims.viewerActorId,
        connectionId: resolved.connectionId,
        ...(claims.incidentId ? { incidentId: claims.incidentId } : {}),
      },
    );

    await this.record(claims, source, operation, resolved.connectionId, result);
    return result;
  }

  /** One audit record per accepted fetch. Never the response body. */
  private async record(
    claims: { tenantId: string; viewerActorId: string; integrationId: string; moduleId: string },
    source: string,
    operation: string,
    connectionId: string,
    result: RawResult,
  ): Promise<void> {
    try {
      await this.audit.record({
        tenantId: claims.tenantId,
        actorType: 'human',
        actorId: claims.viewerActorId,
        action: 'widget.data.fetch',
        targetType: 'signal',
        targetId: `${source}:${operation}`,
        outcome: 'allowed',
        metadata: {
          source,
          operation,
          integrationId: claims.integrationId,
          connectionId,
          moduleId: claims.moduleId,
          partial: result.partial ?? false,
        },
      });
    } catch {
      // Auditing is best-effort and must never fail a read-only fetch — the same
      // rule SignalsService already applies to `signal.invoke`.
    }
  }
}
