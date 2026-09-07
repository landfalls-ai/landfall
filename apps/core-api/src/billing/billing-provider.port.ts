// billing-provider.port.ts — the BillingProvider port (pluggable-core T025,
// contracts/phase-0-ports.md, research.md R6).
//
// An abstract class doubles as the Nest DI token (the same rule as
// `SecretsBackend` and `ObjectStore`). The four operations are EXACTLY the four
// public methods `StripeService` already has, with the same signatures — this
// port adds no capability. Billing work is FROZEN by standing directive
// (.specify/memory/constitution.md); this file is a refactor of shipped code
// so that the Stripe SDK is reachable only through a token, nothing more.
//
// Semantics every implementation must keep (mirroring StripeService's posture):
//   * `ensureCustomer`, `changeSubscription`, `createPortalSession` are
//     BEST-EFFORT — they resolve (possibly to `undefined`) and never reject;
//     the local Plan/Subscription rows are the entitlement source of truth.
//   * `constructWebhookEvent` is the one exception: it is synchronous, and it
//     THROWS when the payload's signature does not verify, so the caller can
//     reject the call with 400.

/** Minimal org shape needed to create/associate a billing customer. */
export interface CustomerInput {
  tenantId: string;
  name: string;
  email?: string | null;
}

/** Minimal subscription shape needed to sync a plan change to the provider. */
export interface SubscriptionInput {
  stripeCustomerId?: string | null;
  stripeSubscriptionId?: string | null;
}

/** Minimal plan shape needed to sync a plan change to the provider. */
export interface PlanInput {
  key: string;
  stripePriceId?: string | null;
}

/**
 * The provider-neutral shape of a verified webhook event — the three members
 * `BillingService.handleWebhookEvent` actually reads. `Stripe.Event` satisfies
 * it structurally, so the Stripe implementation returns its own typed event.
 */
export interface BillingWebhookEvent {
  id: string;
  type: string;
  data: { object: unknown };
}

export interface BillingProviderCapabilities {
  /** Can `createPortalSession` return a hosted self-service URL. */
  portal: boolean;
  /** Can `constructWebhookEvent` verify a provider-signed payload. */
  webhooks: boolean;
}

export abstract class BillingProvider {
  abstract readonly name: string;

  abstract capabilities(): BillingProviderCapabilities;

  /**
   * Ensure a customer exists for the org, returning its id (or `undefined`
   * when the provider is unreachable). Best-effort; never rejects.
   */
  abstract ensureCustomer(
    org: CustomerInput,
    existingCustomerId?: string | null,
  ): Promise<string | undefined>;

  /**
   * Best-effort sync of a local plan change. Returns the (possibly new)
   * provider subscription id, or `undefined` if the call could not complete.
   */
  abstract changeSubscription(
    sub: SubscriptionInput,
    plan: PlanInput,
  ): Promise<string | undefined>;

  /**
   * Create a hosted portal session URL for the customer. Best-effort — returns
   * `undefined` if the provider is unreachable or has no portal.
   */
  abstract createPortalSession(
    customerId: string,
    returnUrl: string,
  ): Promise<string | undefined>;

  /**
   * Verify a webhook payload's signature and return the typed event. Throws
   * when the signature does not verify.
   */
  abstract constructWebhookEvent(
    rawBody: Buffer | string,
    signature: string,
  ): BillingWebhookEvent;
}

/** Thrown by `constructWebhookEvent` when a payload cannot be verified. */
export class BillingWebhookRejectedError extends Error {
  constructor(reason: string) {
    super(`Webhook rejected: ${reason}`);
    this.name = 'BillingWebhookRejectedError';
  }
}
