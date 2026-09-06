import {
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { AppConfigService } from '@landfall/config';
import { PrismaService, withTenant } from '@landfall/persistence';
import { AuditService } from '@landfall/observability';
import { resolveEntitlements, type Entitlements } from '@landfall/entitlements';
import type { Plan, Subscription } from '@landfall/contracts';
import { BillingProvider, type BillingWebhookEvent } from './billing-provider.port';

/** The seeded default plan a trial reverts to when it expires. */
const STARTER_PLAN_KEY = 'starter';

/** Role keys permitted to change the plan / open the billing portal (FR-020). */
const BILLING_ROLE_KEYS = new Set(['owner', 'billing_admin']);

/** A tenant's subscription with its resolved entitlements. */
export interface SubscriptionView {
  planKey: string;
  state: Subscription['state'];
  entitlements: Entitlements;
  trialEndsAt: string | null;
}

/**
 * Billing & entitlements (US5). The LOCAL Plan/Subscription rows are the source
 * of truth for what a tenant is entitled to; Stripe is synced best-effort for
 * payment collection only. No card data is ever stored — payment happens on
 * Stripe-hosted pages and the platform keeps only opaque Stripe references.
 */
@Injectable()
export class BillingService {
  private readonly logger = new Logger(BillingService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly config: AppConfigService,
    private readonly stripe: BillingProvider,
  ) {}

  /** Lists all configured plan tiers with their entitlements. */
  async listPlans(): Promise<Plan[]> {
    const plans = await this.prisma.plan.findMany({ orderBy: { key: 'asc' } });
    return plans.map((p) => {
      const entitlements = resolveEntitlements(p);
      return {
        key: p.key,
        isDefaultStarter: p.isDefaultStarter,
        seatLimit: entitlements.seatLimit,
        featureFlags: entitlements.featureFlags,
      };
    });
  }

  /**
   * Returns the tenant's current subscription: its plan key, lifecycle state and
   * the entitlements resolved from the current plan.
   */
  async getSubscription(tenantId: string): Promise<SubscriptionView> {
    const sub = await withTenant(this.prisma, tenantId, (tx) =>
      tx.subscription.findUnique({
        where: { tenantId },
        include: { plan: true },
      }),
    );
    if (!sub) {
      throw new NotFoundException('No subscription for this organization');
    }
    return {
      planKey: sub.plan.key,
      state: sub.state,
      entitlements: resolveEntitlements(sub.plan),
      trialEndsAt: sub.trialEndsAt ? sub.trialEndsAt.toISOString() : null,
    };
  }

  /**
   * Change the tenant's plan (FR-020). Requires the caller to hold an active
   * `owner`/`billing_admin` membership (403 + denied audit otherwise). The local
   * Subscription is updated authoritatively; Stripe is synced best-effort.
   */
  async changePlan(
    callerUserId: string,
    tenantId: string,
    planKey: string,
  ): Promise<SubscriptionView> {
    await this.requireBillingAdmin(tenantId, callerUserId, 'billing.plan_changed');

    const plan = await this.prisma.plan.findUnique({ where: { key: planKey } });
    if (!plan) {
      throw new NotFoundException(`Unknown plan: ${planKey}`);
    }

    const org = await withTenant(this.prisma, tenantId, (tx) =>
      tx.organization.findUnique({ where: { id: tenantId }, select: { name: true } }),
    );

    const view = await withTenant(this.prisma, tenantId, async (tx) => {
      const current = await tx.subscription.findUnique({
        where: { tenantId },
        include: { plan: true },
      });
      if (!current) {
        throw new NotFoundException('No subscription for this organization');
      }

      // Best-effort Stripe sync — never blocks the local (authoritative) change.
      const stripeCustomerId = await this.stripe.ensureCustomer(
        { tenantId, name: org?.name ?? tenantId },
        current.stripeCustomerId,
      );
      const stripeSubscriptionId = await this.stripe.changeSubscription(
        {
          stripeCustomerId,
          stripeSubscriptionId: current.stripeSubscriptionId,
        },
        { key: plan.key, stripePriceId: plan.stripePriceId },
      );

      const updated = await tx.subscription.update({
        where: { tenantId },
        data: {
          planId: plan.id,
          state: 'active',
          stripeCustomerId: stripeCustomerId ?? current.stripeCustomerId,
          stripeSubscriptionId:
            stripeSubscriptionId ?? current.stripeSubscriptionId,
        },
        include: { plan: true },
      });

      return {
        planKey: updated.plan.key,
        state: updated.state,
        entitlements: resolveEntitlements(updated.plan),
        trialEndsAt: updated.trialEndsAt
          ? updated.trialEndsAt.toISOString()
          : null,
      } satisfies SubscriptionView;
    });

    await this.audit.record({
      tenantId,
      actorType: 'human',
      actorId: callerUserId,
      action: 'billing.plan_changed',
      targetType: 'subscription',
      targetId: tenantId,
      outcome: 'allowed',
      metadata: { planKey },
    });

    return view;
  }

  /**
   * Create a Stripe Billing Portal session URL (billing-admin/owner only). The
   * portal is Stripe-hosted, so no card data touches Landfall.
   */
  async createPortalSession(
    callerUserId: string,
    tenantId: string,
  ): Promise<{ url: string | null }> {
    await this.requireBillingAdmin(
      tenantId,
      callerUserId,
      'billing.portal_opened',
    );

    const org = await withTenant(this.prisma, tenantId, (tx) =>
      tx.organization.findUnique({ where: { id: tenantId }, select: { name: true } }),
    );
    const sub = await withTenant(this.prisma, tenantId, (tx) =>
      tx.subscription.findUnique({ where: { tenantId } }),
    );
    if (!sub) {
      throw new NotFoundException('No subscription for this organization');
    }

    const customerId = await this.stripe.ensureCustomer(
      { tenantId, name: org?.name ?? tenantId },
      sub.stripeCustomerId,
    );
    if (customerId && customerId !== sub.stripeCustomerId) {
      await withTenant(this.prisma, tenantId, (tx) =>
        tx.subscription.update({
          where: { tenantId },
          data: { stripeCustomerId: customerId },
        }),
      );
    }

    const returnUrl = `${this.config.publicBaseUrl}/o`;
    const url = customerId
      ? await this.stripe.createPortalSession(customerId, returnUrl)
      : undefined;

    await this.audit.record({
      tenantId,
      actorType: 'human',
      actorId: callerUserId,
      action: 'billing.portal_opened',
      targetType: 'subscription',
      targetId: tenantId,
      outcome: 'allowed',
    });

    return { url: url ?? null };
  }

  /**
   * Apply a verified Stripe webhook event to the local subscription lifecycle
   * (T058). Maps:
   *   - trial ended (`customer.subscription.trial_will_end`, or an `updated`
   *     whose trial has lapsed) → revert to the starter plan + `trial_expired`.
   *   - `invoice.payment_failed` → `past_due` (dunning; data retained).
   *   - `customer.subscription.deleted` → `canceled`.
   * Each transition is audited (T059).
   */
  async handleWebhookEvent(event: BillingWebhookEvent): Promise<void> {
    const obj = event.data.object as {
      id?: string;
      customer?: string | null;
      status?: string;
      trial_end?: number | null;
      metadata?: Record<string, string> | null;
    };

    const tenantId = await this.resolveTenantId(obj);
    if (!tenantId) {
      this.logger.warn(
        `Webhook ${event.type} (${event.id}) matched no local subscription; ignoring`,
      );
      return;
    }

    switch (event.type) {
      case 'customer.subscription.trial_will_end':
        await this.expireTrial(tenantId, event);
        break;
      case 'customer.subscription.updated':
        if (this.trialHasLapsed(obj)) {
          await this.expireTrial(tenantId, event);
        }
        break;
      case 'invoice.payment_failed':
        await this.setState(tenantId, 'past_due', event);
        break;
      case 'customer.subscription.deleted':
        await this.setState(tenantId, 'canceled', event);
        break;
      default:
        this.logger.debug(`Ignoring unhandled webhook type: ${event.type}`);
    }
  }

  /** A subscription's trial has lapsed when it's no longer trialing / trial_end is past. */
  private trialHasLapsed(obj: { status?: string; trial_end?: number | null }): boolean {
    if (obj.trial_end && obj.trial_end * 1000 <= Date.now()) {
      return true;
    }
    return obj.status !== undefined && obj.status !== 'trialing';
  }

  /** Revert the tenant to the starter plan in the `trial_expired` state. */
  private async expireTrial(tenantId: string, event: BillingWebhookEvent): Promise<void> {
    const starter = await this.prisma.plan.findUnique({
      where: { key: STARTER_PLAN_KEY },
    });
    if (!starter) {
      this.logger.error('Cannot expire trial: starter plan is not seeded');
      return;
    }
    await withTenant(this.prisma, tenantId, (tx) =>
      tx.subscription.update({
        where: { tenantId },
        data: { planId: starter.id, state: 'trial_expired' },
      }),
    );
    await this.auditLifecycle(tenantId, 'billing.trial_expired', event);
  }

  /** Move the tenant's subscription to `state` (dunning / cancellation). */
  private async setState(
    tenantId: string,
    state: 'past_due' | 'canceled',
    event: BillingWebhookEvent,
  ): Promise<void> {
    await withTenant(this.prisma, tenantId, (tx) =>
      tx.subscription.update({ where: { tenantId }, data: { state } }),
    );
    await this.auditLifecycle(
      tenantId,
      state === 'past_due' ? 'billing.payment_failed' : 'billing.canceled',
      event,
    );
  }

  private async auditLifecycle(
    tenantId: string,
    action: string,
    event: BillingWebhookEvent,
  ): Promise<void> {
    await this.audit.record({
      tenantId,
      actorType: 'system',
      actorId: 'stripe-webhook',
      action,
      targetType: 'subscription',
      targetId: tenantId,
      outcome: 'allowed',
      metadata: { eventId: event.id, eventType: event.type },
    });
  }

  /**
   * Resolve the local tenant a webhook event belongs to. Prefers the
   * `tenantId` stamped on the Stripe object's metadata (we set it on customer /
   * subscription creation); falls back to matching by stored Stripe references.
   */
  private async resolveTenantId(obj: {
    id?: string;
    customer?: string | null;
    metadata?: Record<string, string> | null;
  }): Promise<string | undefined> {
    const metaTenant = obj.metadata?.['tenantId'];
    if (metaTenant) {
      const byMeta = await this.prisma.subscription.findUnique({
        where: { tenantId: metaTenant },
        select: { tenantId: true },
      });
      if (byMeta) {
        return byMeta.tenantId;
      }
    }
    if (obj.id) {
      const bySub = await this.prisma.subscription.findFirst({
        where: { stripeSubscriptionId: obj.id },
        select: { tenantId: true },
      });
      if (bySub) {
        return bySub.tenantId;
      }
    }
    if (obj.customer) {
      const byCustomer = await this.prisma.subscription.findFirst({
        where: { stripeCustomerId: obj.customer },
        select: { tenantId: true },
      });
      if (byCustomer) {
        return byCustomer.tenantId;
      }
    }
    return undefined;
  }

  /**
   * Requires `userId` to hold an active `owner`/`billing_admin` membership in
   * `tenantId`. Records a denied audit entry and throws 403 when the check
   * fails.
   */
  private async requireBillingAdmin(
    tenantId: string,
    userId: string,
    action: string,
  ): Promise<void> {
    const membership = await withTenant(this.prisma, tenantId, (tx) =>
      tx.membership.findUnique({
        where: { tenantId_userId: { tenantId, userId } },
        include: { role: { select: { key: true } } },
      }),
    );

    const roleKey = membership?.role?.key;
    const authorized =
      membership?.status === 'active' &&
      roleKey !== undefined &&
      BILLING_ROLE_KEYS.has(roleKey);

    if (!authorized) {
      await this.audit.record({
        tenantId,
        actorType: 'human',
        actorId: userId,
        action,
        targetType: 'subscription',
        outcome: 'denied',
      });
      throw new ForbiddenException(
        'You must be an owner or billing admin to manage billing',
      );
    }
  }
}
