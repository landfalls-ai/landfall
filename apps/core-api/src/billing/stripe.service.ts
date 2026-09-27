import { Injectable, Logger } from '@nestjs/common';
import { AppConfigService } from '@landfall/config';
import Stripe from 'stripe';
import {
  BillingProvider,
  type BillingProviderCapabilities,
  type CustomerInput,
  type PlanInput,
  type SubscriptionInput,
} from './billing-provider.port';
import { errorMessage } from '../common/error-message';

/** Minimal org shape needed to create/associate a Stripe customer. */
export type StripeCustomerInput = CustomerInput;

/** Minimal subscription shape needed to sync a plan change to Stripe. */
export type StripeSubscriptionInput = SubscriptionInput;

/** Minimal plan shape needed to sync a plan change to Stripe. */
export type StripePlanInput = PlanInput;

/**
 * Thin wrapper over the `stripe` SDK (US5). The client is pointed at
 * `stripe.apiBase` so local/integration environments can target stripe-mock
 * (host/protocol/port derived from the configured base URL).
 *
 * Every network call is best-effort and guarded: the LOCAL Plan/Subscription is
 * the entitlement source of truth, and stripe-mock is limited, so a Stripe
 * failure must never break a billing operation. `constructWebhookEvent` is the
 * one exception — it is pure local crypto (signature verification) and is
 * expected to throw on an invalid signature so the caller can reject the call.
 */
@Injectable()
export class StripeService extends BillingProvider {
  readonly name = 'stripe';
  private readonly logger = new Logger(StripeService.name);
  private readonly stripe: Stripe;
  private readonly webhookSecret: string;

  constructor(private readonly config: AppConfigService) {
    super();
    const { apiBase, secretKey, webhookSecret } = this.config.stripe;
    this.webhookSecret = webhookSecret;

    const url = new URL(apiBase);
    const protocol = url.protocol.replace(':', '') as 'http' | 'https';
    const port = url.port
      ? Number(url.port)
      : protocol === 'https'
        ? 443
        : 80;

    this.stripe = new Stripe(secretKey, {
      host: url.hostname,
      protocol,
      port,
      // Fail fast against a limited/absent stripe-mock: no retries, short
      // timeout — every call is best-effort anyway.
      maxNetworkRetries: 0,
      timeout: 3000,
    });
  }

  capabilities(): BillingProviderCapabilities {
    return { portal: true, webhooks: true };
  }

  /**
   * Ensure a Stripe customer exists for the org, returning its id (or
   * `undefined` if Stripe is unreachable). Best-effort.
   */
  async ensureCustomer(
    org: StripeCustomerInput,
    existingCustomerId?: string | null,
  ): Promise<string | undefined> {
    if (existingCustomerId) {
      return existingCustomerId;
    }
    try {
      const customer = await this.stripe.customers.create({
        name: org.name,
        email: org.email ?? undefined,
        metadata: { tenantId: org.tenantId },
      });
      return customer.id;
    } catch (error) {
      this.warn('ensureCustomer', error);
      return undefined;
    }
  }

  /**
   * Best-effort sync of a local plan change to Stripe. Returns the (possibly
   * new) Stripe subscription id, or `undefined` if the call could not complete.
   */
  async changeSubscription(
    sub: StripeSubscriptionInput,
    plan: StripePlanInput,
  ): Promise<string | undefined> {
    if (!plan.stripePriceId || !sub.stripeCustomerId) {
      // Nothing to sync (e.g. trial-only plans with no Stripe price). The local
      // subscription remains authoritative.
      return sub.stripeSubscriptionId ?? undefined;
    }
    try {
      if (sub.stripeSubscriptionId) {
        const updated = await this.stripe.subscriptions.update(
          sub.stripeSubscriptionId,
          { items: [{ price: plan.stripePriceId }] },
        );
        return updated.id;
      }
      const created = await this.stripe.subscriptions.create({
        customer: sub.stripeCustomerId,
        items: [{ price: plan.stripePriceId }],
      });
      return created.id;
    } catch (error) {
      this.warn('changeSubscription', error);
      return sub.stripeSubscriptionId ?? undefined;
    }
  }

  /**
   * Create a Stripe Billing Portal session so the customer can manage payment
   * methods on Stripe-hosted pages (no card data ever touches Landfall). Best-effort
   * — returns `undefined` if Stripe is unreachable.
   */
  async createPortalSession(
    customerId: string,
    returnUrl: string,
  ): Promise<string | undefined> {
    try {
      const session = await this.stripe.billingPortal.sessions.create({
        customer: customerId,
        return_url: returnUrl,
      });
      return session.url;
    } catch (error) {
      this.warn('createPortalSession', error);
      return undefined;
    }
  }

  /**
   * Verify a webhook payload's signature and return the typed event. Throws
   * (via the Stripe SDK) when the signature does not match `webhookSecret`.
   */
  constructWebhookEvent(rawBody: Buffer | string, signature: string): Stripe.Event {
    return this.stripe.webhooks.constructEvent(
      rawBody,
      signature,
      this.webhookSecret,
    );
  }

  private warn(op: string, error: unknown): void {
    this.logger.warn(
      `Stripe ${op} failed (best-effort, ignored): ${
        errorMessage(error)
      }`,
    );
  }
}
