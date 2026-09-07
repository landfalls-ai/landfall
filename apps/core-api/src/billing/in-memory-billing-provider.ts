// in-memory-billing-provider.ts — the test-only BillingProvider (pluggable-core
// T026, contracts/plugin-contract.md §5). Selected via BILLING_PROVIDER=memory.
// Records every call so a spec can assert what billing asked for, and refuses
// to construct in production (assertNotProduction) so a real deploy can never
// silently "bill" into a process array.
import { assertNotProduction } from '@landfall/config';
import {
  BillingProvider,
  BillingWebhookRejectedError,
  type BillingProviderCapabilities,
  type BillingWebhookEvent,
  type CustomerInput,
  type PlanInput,
  type SubscriptionInput,
} from './billing-provider.port';

export type RecordedBillingCall =
  | { op: 'ensureCustomer'; org: CustomerInput; existingCustomerId?: string | null }
  | { op: 'changeSubscription'; sub: SubscriptionInput; plan: PlanInput }
  | { op: 'createPortalSession'; customerId: string; returnUrl: string }
  | { op: 'constructWebhookEvent'; signature: string };

export class InMemoryBillingProvider extends BillingProvider {
  readonly name = 'memory';
  readonly calls: RecordedBillingCall[] = [];
  private customerSeq = 0;
  private subscriptionSeq = 0;

  constructor(nodeEnv: string | undefined = process.env.NODE_ENV) {
    super();
    assertNotProduction('InMemoryBillingProvider', nodeEnv);
  }

  capabilities(): BillingProviderCapabilities {
    return { portal: true, webhooks: true };
  }

  async ensureCustomer(
    org: CustomerInput,
    existingCustomerId?: string | null,
  ): Promise<string | undefined> {
    this.calls.push({ op: 'ensureCustomer', org, existingCustomerId });
    if (existingCustomerId) return existingCustomerId;
    this.customerSeq += 1;
    return `cus_memory_${this.customerSeq}`;
  }

  async changeSubscription(
    sub: SubscriptionInput,
    plan: PlanInput,
  ): Promise<string | undefined> {
    this.calls.push({ op: 'changeSubscription', sub, plan });
    // Same short-circuit as StripeService: nothing to sync without a price
    // and a customer — the local subscription remains authoritative.
    if (!plan.stripePriceId || !sub.stripeCustomerId) {
      return sub.stripeSubscriptionId ?? undefined;
    }
    if (sub.stripeSubscriptionId) return sub.stripeSubscriptionId;
    this.subscriptionSeq += 1;
    return `sub_memory_${this.subscriptionSeq}`;
  }

  async createPortalSession(
    customerId: string,
    returnUrl: string,
  ): Promise<string | undefined> {
    this.calls.push({ op: 'createPortalSession', customerId, returnUrl });
    return `memory://billing-portal/${encodeURIComponent(customerId)}?return_to=${encodeURIComponent(returnUrl)}`;
  }

  /**
   * "Verifies" by shape only: the body must be a JSON object carrying `id`,
   * `type` and `data.object`, and a signature must be present. Anything else
   * throws `BillingWebhookRejectedError` — the same posture as StripeService,
   * whose SDK throws on a signature mismatch so the controller answers 400.
   */
  constructWebhookEvent(rawBody: Buffer | string, signature: string): BillingWebhookEvent {
    this.calls.push({ op: 'constructWebhookEvent', signature });
    if (!signature) throw new BillingWebhookRejectedError('missing signature');
    let parsed: unknown;
    try {
      parsed = JSON.parse(typeof rawBody === 'string' ? rawBody : rawBody.toString('utf8'));
    } catch {
      throw new BillingWebhookRejectedError('body is not JSON');
    }
    if (!isWebhookEvent(parsed)) {
      throw new BillingWebhookRejectedError('body is not a webhook event');
    }
    return parsed;
  }
}

function isWebhookEvent(value: unknown): value is BillingWebhookEvent {
  if (typeof value !== 'object' || value === null) return false;
  const v = value as Record<string, unknown>;
  if (typeof v.id !== 'string' || typeof v.type !== 'string') return false;
  const data = v.data;
  return typeof data === 'object' && data !== null && 'object' in data;
}
