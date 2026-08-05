// declared-intent.service.ts — the trust boundary for story #192 (task #231).
//
// An engineer starts poking at production from their own laptop; their local
// bridge classifies that (#233) and, once they confirm the prompt, reports the
// CLASSIFICATION here. This service decides whether that report is allowed to
// exist at all, records it, and hands it to the resolver (#235) that decides
// what to do about it.
//
// Four properties, in the order they are enforced:
//
//   1. OPT-IN, AS A 404. An org that has not enabled this gets the same
//      NotFoundException as an org that does not exist. Not 403: a refusal that
//      says "you're not allowed" also says "this exists and your org could turn
//      it on", and this is a workplace-monitoring surface where the difference
//      matters to the person being monitored, not just to an attacker.
//   2. CLASSIFIED-ONLY. `DeclaredIntentSchema` is `.strict()` and its hints
//      cannot hold whitespace, so a raw command line is a 400 at the pipe and
//      never reaches this file. Nothing here re-derives or relaxes that.
//   3. AUDITED BEFORE RESOLVED. The audit entry is written before the resolver
//      runs, so a declaration is on the record even if resolution fails. What
//      is recorded is exactly the validated intent — the same bytes the member
//      confirmed sending, and nothing more.
//   4. ACTOR IS THE SESSION. `humanActorId` is always `req.user.sub`. There is
//      deliberately no body field that could name someone else.
//
// The rate limit is a controller concern (`SessionThrottlerGuard`), because it
// has to reject before any of this runs.
import { Inject, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { PrismaService, resolveTenantIdBySlug, withTenant } from '@landfall/persistence';
import { AuditService } from '@landfall/observability';
import type { DeclaredIntent, EdgeAutoAttachView, IntentOutcome } from '@landfall/contracts';
import {
  DECLARED_INTENT_RESOLVER,
  type DeclaredIntentResolver,
} from './declared-intent.resolver';

@Injectable()
export class DeclaredIntentService {
  private readonly logger = new Logger(DeclaredIntentService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    @Inject(DECLARED_INTENT_RESOLVER)
    private readonly resolver: DeclaredIntentResolver,
  ) {}

  /**
   * Accept a declared investigation intent and return the decision.
   *
   * Throws NotFoundException when the org is unknown OR has not enabled the
   * feature — deliberately the same exception, from the same code path, so the
   * two are indistinguishable to the caller.
   */
  async declare(
    slug: string,
    humanActorId: string,
    intent: DeclaredIntent,
  ): Promise<IntentOutcome> {
    const tenantId = await this.requireEnabledTenant(slug);

    // Recorded BEFORE the resolver runs, and recorded whatever the resolver
    // then decides. `entityHints` and `category` are the whole of what the
    // member agreed to send; there is no raw text to redact because the schema
    // never let any in.
    await this.audit.record({
      tenantId,
      actorType: 'human',
      actorId: humanActorId,
      action: 'edge.intent.declared',
      targetType: 'organization',
      targetId: tenantId,
      outcome: 'allowed',
      metadata: {
        category: intent.category,
        entityHints: intent.entityHints,
        startedAt: intent.startedAt,
      },
    });

    const outcome = await this.resolver.resolve({
      tenantId,
      slug,
      humanActorId,
      intent,
    });

    this.logger.debug(
      `declared intent (${intent.category}, ${intent.entityHints.length} hint(s)) → ${outcome.decision} for tenant ${tenantId}`,
    );
    return outcome;
  }

  /** Read the org-wide auto-attach setting (admin-gated at the controller). */
  async getAutoAttach(slug: string): Promise<EdgeAutoAttachView> {
    const tenantId = await this.requireTenant(slug);
    const org = await withTenant(this.prisma, tenantId, (tx) =>
      tx.organization.findUnique({
        where: { id: tenantId },
        select: { edgeAutoAttachEnabled: true },
      }),
    );
    if (!org) throw new NotFoundException(`Organization not found: ${slug}`);
    return { edgeAutoAttachEnabled: org.edgeAutoAttachEnabled };
  }

  /**
   * Turn the org-wide setting on/off (admin-gated at the controller; the global
   * AuditInterceptor records the change, exactly as it does for guest-join).
   */
  async setAutoAttach(slug: string, enabled: boolean): Promise<EdgeAutoAttachView> {
    const tenantId = await this.requireTenant(slug);
    await withTenant(this.prisma, tenantId, (tx) =>
      tx.organization.update({
        where: { id: tenantId },
        data: { edgeAutoAttachEnabled: enabled },
      }),
    );
    return { edgeAutoAttachEnabled: enabled };
  }

  /** slug → tenant id, 404 when unknown. */
  private async requireTenant(slug: string): Promise<string> {
    const tenantId = await resolveTenantIdBySlug(this.prisma, slug);
    if (!tenantId) throw new NotFoundException(`Organization not found: ${slug}`);
    return tenantId;
  }

  /**
   * slug → tenant id, 404 when unknown OR not opted in.
   *
   * The message is the same in both cases on purpose. The setting is read
   * inside `withTenant`, so an RLS default-deny surfaces as the same 404 too
   * rather than as a 500 that would confirm the org exists.
   */
  private async requireEnabledTenant(slug: string): Promise<string> {
    const tenantId = await this.requireTenant(slug);
    const org = await withTenant(this.prisma, tenantId, (tx) =>
      tx.organization.findUnique({
        where: { id: tenantId },
        select: { edgeAutoAttachEnabled: true },
      }),
    );
    if (!org?.edgeAutoAttachEnabled) {
      throw new NotFoundException(`Organization not found: ${slug}`);
    }
    return tenantId;
  }
}
