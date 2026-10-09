import {
  BadRequestException,
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import {
  ChangePlanSchema,
  type ChangePlan,
  type Plan,
} from '@landfall/contracts';
import { PrismaService, resolveTenantIdBySlug } from '@landfall/persistence';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import {
  SessionAuthGuard,
  type SessionRequest,
} from '../onboarding/session-auth.guard';
import { BillingService, type SubscriptionView } from './billing.service';
import { BillingProvider } from './billing-provider.port';
import { errorMessage } from '../common/error-message';

/**
 * Minimal structural request shape for the webhook: Nest populates `rawBody`
 * (app created with `{ rawBody: true }`) so the exact bytes are available for
 * Stripe signature verification.
 */
interface RawWebhookRequest {
  rawBody?: Buffer;
  body?: unknown;
  headers: Record<string, string | string[] | undefined>;
}

/**
 * Tenant-scoped billing endpoints (US5), addressed by the workspace slug.
 * Guarded by the native session; plan changes / portal require owner or
 * billing_admin (enforced in the service).
 */
@Controller('o/:slug/billing')
export class BillingController {
  constructor(
    private readonly billing: BillingService,
    private readonly prisma: PrismaService,
  ) {}

  /** List all plan tiers with their entitlements. */
  @Get('plans')
  @UseGuards(SessionAuthGuard)
  async listPlans(): Promise<Plan[]> {
    return this.billing.listPlans();
  }

  /** The tenant's current subscription: plan, state and resolved entitlements. */
  @Get('subscription')
  @UseGuards(SessionAuthGuard)
  async getSubscription(
    @Param('slug') slug: string,
  ): Promise<SubscriptionView> {
    const tenantId = await this.resolveTenantId(slug);
    return this.billing.getSubscription(tenantId);
  }

  /** Change the tenant's plan (owner / billing_admin only). */
  @Post('subscription')
  @HttpCode(200)
  @UseGuards(SessionAuthGuard)
  async changePlan(
    @Param('slug') slug: string,
    @Body(new ZodValidationPipe(ChangePlanSchema)) body: ChangePlan,
    @Req() req: SessionRequest,
  ): Promise<SubscriptionView> {
    const tenantId = await this.resolveTenantId(slug);
    return this.billing.changePlan(req.user!.sub, tenantId, body.planKey);
  }

  /** Open a Stripe-hosted billing portal session (owner / billing_admin only). */
  @Post('portal-session')
  @HttpCode(200)
  @UseGuards(SessionAuthGuard)
  async portalSession(
    @Param('slug') slug: string,
    @Req() req: SessionRequest,
  ): Promise<{ url: string | null }> {
    const tenantId = await this.resolveTenantId(slug);
    return this.billing.createPortalSession(req.user!.sub, tenantId);
  }

  private async resolveTenantId(slug: string): Promise<string> {
    const org = await resolveTenantIdBySlug(this.prisma, slug).then((id) =>
      id ? { id } : null,
    );
    if (!org) {
      throw new BadRequestException(`Organization not found: ${slug}`);
    }
    return org.id;
  }
}

/**
 * Top-level Stripe webhook receiver (US5). No auth — authenticity is proven by
 * the `stripe-signature` header verified against the webhook secret over the
 * raw request body. Always ACKs 200 on a valid signature so Stripe stops
 * retrying; an invalid signature is rejected with 400.
 */
@Controller('billing')
export class BillingWebhookController {
  constructor(
    private readonly billing: BillingService,
    private readonly stripe: BillingProvider,
  ) {}

  @Post('webhook')
  @HttpCode(200)
  async webhook(@Req() req: RawWebhookRequest): Promise<{ received: true }> {
    const header = req.headers['stripe-signature'];
    const signature = Array.isArray(header) ? header[0] : header;
    if (!signature) {
      throw new BadRequestException('Missing stripe-signature header');
    }

    const raw =
      req.rawBody ??
      (Buffer.isBuffer(req.body)
        ? req.body
        : Buffer.from(typeof req.body === 'string' ? req.body : ''));

    let event;
    try {
      event = this.stripe.constructWebhookEvent(raw, signature);
    } catch (error) {
      throw new BadRequestException(
        `Invalid webhook signature: ${
          errorMessage(error)
        }`,
      );
    }

    await this.billing.handleWebhookEvent(event);
    return { received: true };
  }
}
