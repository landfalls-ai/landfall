import { Module } from '@nestjs/common';
import { AppConfigService } from '@landfall/config';
import { AuditModule } from '@landfall/observability';
import {
  BillingController,
  BillingWebhookController,
} from './billing.controller';
import { BillingService } from './billing.service';
import { BillingProvider } from './billing-provider.port';
import { resolveBillingProvider } from './resolve-billing-provider';
import { StripeService } from './stripe.service';
import { SessionAuthGuard } from '../onboarding/session-auth.guard';

/**
 * Billing & entitlements module (US5). Implemented as a module inside core-api
 * (rather than the standalone `apps/billing` service that feature 001 scaffolded)
 * to reuse the existing app + integration harness. That scaffold was never filled
 * in and has since been deleted — this module is the whole of Landfall's billing.
 * The PCI boundary still holds: payment happens on
 * Stripe-hosted pages and NO card data is ever stored — only opaque Stripe
 * references live on the Subscription.
 *
 * Relies on the global PersistenceModule (Prisma), AppConfigModule and imports
 * AuditModule for the audit writer.
 */
@Module({
  imports: [AuditModule],
  controllers: [BillingController, BillingWebhookController],
  providers: [
    BillingService,
    // StripeService stays a provider so the BillingProvider factory can hand
    // back the SAME instance Nest built (BILLING_PROVIDER=stripe, the default).
    // Nothing injects StripeService directly any more — the port is the token
    // (pluggable-core T026; billing behaviour itself is frozen).
    StripeService,
    {
      provide: BillingProvider,
      useFactory: resolveBillingProvider,
      inject: [AppConfigService, StripeService],
    },
    SessionAuthGuard,
  ],
  exports: [BillingService, BillingProvider],
})
export class BillingModule {}
