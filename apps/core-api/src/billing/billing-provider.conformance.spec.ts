// billing-provider.conformance.spec.ts — the BillingProvider conformance
// battery (pluggable-core T027, contracts/plugin-contract.md §7), run against
// InMemoryBillingProvider. One `it()` per behaviour. The semantics asserted are
// StripeService's own (read its header): the three sync operations are
// best-effort and always resolve; `constructWebhookEvent` is the one operation
// that throws, so the webhook controller can answer 400.
//
// The Stripe implementation is not run here: it needs a stripe-mock and
// belongs to the integration project. The battery is exported so a future
// spec can run it there with the same harness shape.
import { BillingProvider, BillingWebhookRejectedError } from './billing-provider.port';
import { InMemoryBillingProvider } from './in-memory-billing-provider';
import { resolveBillingProvider } from './resolve-billing-provider';
import type { StripeService } from './stripe.service';

export interface BillingConformanceHarness {
  readonly provider: BillingProvider;
  /** A body + signature `constructWebhookEvent` MUST accept for this provider. */
  validWebhook(): { rawBody: Buffer | string; signature: string };
}

export function runBillingProviderConformance(
  getHarness: () => BillingConformanceHarness | Promise<BillingConformanceHarness>,
): void {
  const harness = async (): Promise<BillingConformanceHarness> => getHarness();
  const org = { tenantId: '11111111-1111-4111-8111-111111111111', name: 'Acme' };

  describe('BillingProvider conformance', () => {
    it('declares a non-empty name and boolean capabilities', async () => {
      const { provider } = await harness();
      expect(provider.name.length).toBeGreaterThan(0);
      const caps = provider.capabilities();
      expect(typeof caps.portal).toBe('boolean');
      expect(typeof caps.webhooks).toBe('boolean');
    });

    it('ensureCustomer resolves to a customer id for a new org', async () => {
      const { provider } = await harness();
      const id = await provider.ensureCustomer(org);
      expect(typeof id).toBe('string');
      expect(id!.length).toBeGreaterThan(0);
    });

    it('ensureCustomer returns the existing id untouched when one is supplied', async () => {
      const { provider } = await harness();
      await expect(provider.ensureCustomer(org, 'cus_existing')).resolves.toBe('cus_existing');
    });

    it('changeSubscription with no price to sync resolves to the current subscription id', async () => {
      const { provider } = await harness();
      await expect(
        provider.changeSubscription(
          { stripeCustomerId: 'cus_1', stripeSubscriptionId: 'sub_1' },
          { key: 'trial', stripePriceId: null },
        ),
      ).resolves.toBe('sub_1');
      await expect(
        provider.changeSubscription({ stripeCustomerId: 'cus_1' }, { key: 'trial' }),
      ).resolves.toBeUndefined();
    });

    it('changeSubscription with a price and customer resolves to a subscription id', async () => {
      const { provider } = await harness();
      const id = await provider.changeSubscription(
        { stripeCustomerId: 'cus_1' },
        { key: 'team', stripePriceId: 'price_team' },
      );
      expect(typeof id).toBe('string');
    });

    it('createPortalSession resolves (to a URL when the portal capability is declared)', async () => {
      const { provider } = await harness();
      const url = await provider.createPortalSession('cus_1', 'https://app.example/o');
      if (provider.capabilities().portal) {
        expect(typeof url).toBe('string');
      } else {
        expect(url).toBeUndefined();
      }
    });

    it('constructWebhookEvent returns id/type/data for a valid payload', async () => {
      const { provider, validWebhook } = await harness();
      if (!provider.capabilities().webhooks) return;
      const { rawBody, signature } = validWebhook();
      const event = provider.constructWebhookEvent(rawBody, signature);
      expect(typeof event.id).toBe('string');
      expect(typeof event.type).toBe('string');
      expect(event.data).toHaveProperty('object');
    });

    it('constructWebhookEvent THROWS on garbage rather than returning a value', async () => {
      const { provider } = await harness();
      expect(() => provider.constructWebhookEvent(Buffer.from('not json'), 'sig')).toThrow();
      expect(() => provider.constructWebhookEvent('{}', 'sig')).toThrow();
    });

    it('constructWebhookEvent THROWS when the signature is missing', async () => {
      const { provider, validWebhook } = await harness();
      expect(() => provider.constructWebhookEvent(validWebhook().rawBody, '')).toThrow();
    });
  });
}

const validBody = JSON.stringify({
  id: 'evt_1',
  type: 'customer.subscription.updated',
  data: { object: { id: 'sub_1', status: 'active' } },
});

runBillingProviderConformance(() => ({
  provider: new InMemoryBillingProvider('test'),
  validWebhook: () => ({ rawBody: validBody, signature: 'memory' }),
}));

describe('InMemoryBillingProvider-specific behaviour', () => {
  it('refuses to construct with NODE_ENV=production (contract §5)', () => {
    expect(() => new InMemoryBillingProvider('production')).toThrow(/must never be used in production/);
  });

  it('records every call in order', async () => {
    const provider = new InMemoryBillingProvider('test');
    await provider.ensureCustomer({ tenantId: 't', name: 'n' });
    await provider.createPortalSession('cus_memory_1', 'https://x');
    expect(provider.calls.map((c) => c.op)).toEqual(['ensureCustomer', 'createPortalSession']);
  });

  it('rejects garbage webhooks with the typed BillingWebhookRejectedError', () => {
    const provider = new InMemoryBillingProvider('test');
    expect(() => provider.constructWebhookEvent('nope', 'sig')).toThrow(BillingWebhookRejectedError);
  });
});

describe('resolveBillingProvider', () => {
  const stripe = { name: 'stripe' } as unknown as StripeService;

  it('returns the existing StripeService instance for the default selector', () => {
    expect(resolveBillingProvider({ billingProvider: 'stripe', nodeEnv: 'test' }, stripe)).toBe(stripe);
  });

  it('returns an InMemoryBillingProvider for memory', () => {
    expect(resolveBillingProvider({ billingProvider: 'memory', nodeEnv: 'test' }, stripe)).toBeInstanceOf(
      InMemoryBillingProvider,
    );
  });

  it('fails closed on an unknown value, naming the variable and accepted values', () => {
    expect(() =>
      resolveBillingProvider({ billingProvider: 'paddle' as 'stripe', nodeEnv: 'test' }, stripe),
    ).toThrow(/BILLING_PROVIDER.*stripe, memory/);
  });
});
