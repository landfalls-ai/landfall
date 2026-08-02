import { Module } from '@nestjs/common';
import { AuditModule } from '@landfall/observability';
import {
  BillingController,
  BillingWebhookController,
} from './billing.controller';
import { BillingService } from './billing.service';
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
  providers: [BillingService, StripeService, SessionAuthGuard],
  exports: [BillingService],
})
export class BillingModule {}
