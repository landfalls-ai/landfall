// resolve-billing-provider.ts — BILLING_PROVIDER -> BillingProvider
// (pluggable-core T026, contracts/plugin-contract.md §3). A plain function so
// it is unit-testable without the DI graph. `stripe` returns the EXISTING
// StripeService instance Nest already built (it stays a provider in
// BillingModule), so the default is byte-for-byte today's behaviour.
import type { AppConfigService } from '@landfall/config';
import type { BillingProvider } from './billing-provider.port';
import { InMemoryBillingProvider } from './in-memory-billing-provider';
import type { StripeService } from './stripe.service';

export const BILLING_PROVIDERS = ['stripe', 'memory'] as const;

export function resolveBillingProvider(
  config: Pick<AppConfigService, 'billingProvider' | 'nodeEnv'>,
  stripe: StripeService,
): BillingProvider {
  const selected: string = config.billingProvider;
  switch (selected) {
    case 'stripe':
      return stripe;
    case 'memory':
      return new InMemoryBillingProvider(config.nodeEnv);
    default:
      throw new Error(
        `BILLING_PROVIDER=${JSON.stringify(selected)} is not supported; accepted values: ${BILLING_PROVIDERS.join(', ')}`,
      );
  }
}
