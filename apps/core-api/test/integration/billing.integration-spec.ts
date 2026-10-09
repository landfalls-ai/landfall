// T052 / T053 — billing (US5) integration: a tenant starts on the starter plan
// with its entitlements, an owner can change plans (and a non-billing-admin
// cannot), and verified Stripe webhooks drive the subscription lifecycle
// (trial expiry → starter/trial_expired, payment failure → past_due). Also
// asserts the platform stores NO raw card data — only opaque Stripe references.

import request from 'supertest';
import type { Server } from 'node:http';
import Stripe from 'stripe';
import {
  startStack,
  STRIPE_TEST_WEBHOOK_SECRET,
  type IntegrationStack,
} from './bootstrap';
import { onboardUser } from './flows';
import { readTokenFromEmail } from './mailhog';

/** A Stripe client used only to sign test webhook payloads (no network). */
const stripe = new Stripe('sk_test_billing_spec');

/** Build a signed webhook request body + header for `event`. */
function signEvent(event: Record<string, unknown>): {
  payload: string;
  header: string;
} {
  const payload = JSON.stringify(event);
  const header = stripe.webhooks.generateTestHeaderString({
    payload,
    secret: STRIPE_TEST_WEBHOOK_SECRET,
  });
  return { payload, header };
}

describe('billing (US5) integration', () => {
  let stack: IntegrationStack;
  let server: Server;
  let ownerToken: string;
  let tenantId: string;
  const slug = 'billing-org';

  beforeAll(async () => {
    stack = await startStack();
    server = stack.app.getHttpServer();

    ownerToken = await onboardUser(stack.app, 'owner@billing.example.com');
    await request(server)
      .post('/onboarding/organizations')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ name: 'Billing Org', slug })
      .expect(201);

    const org = await stack.prisma.organization.findUnique({
      where: { slug },
      select: { id: true },
    });
    tenantId = org!.id;
  }, 180_000);

  afterAll(async () => {
    await stack?.stop();
  }, 60_000);

  it('starts on the starter plan with starter entitlements (no member limit)', async () => {
    const res = await request(server)
      .get(`/o/${slug}/billing/subscription`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .expect(200);

    expect(res.body.planKey).toBe('starter');
    expect(res.body.state).toBe('trialing');
    // 2026-10-06 (plan language D4): the starter plan has no member limit.
    expect(res.body.entitlements.seatLimit).toBeNull();
    expect(res.body.entitlements.featureFlags).toEqual([]);
  });

  it('lets an owner change to the team plan (seatLimit 25, sso enabled)', async () => {
    const change = await request(server)
      .post(`/o/${slug}/billing/subscription`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ planKey: 'team' })
      .expect(200);

    expect(change.body.planKey).toBe('team');
    expect(change.body.entitlements.seatLimit).toBe(25);
    expect(change.body.entitlements.featureFlags).toContain('sso');

    const res = await request(server)
      .get(`/o/${slug}/billing/subscription`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .expect(200);
    expect(res.body.planKey).toBe('team');
    expect(res.body.entitlements.seatLimit).toBe(25);
    expect(res.body.entitlements.featureFlags).toContain('sso');
  });

  it('forbids a non-billing-admin member from changing the plan (403)', async () => {
    // Invite + accept a plain responder (not owner/billing_admin).
    const memberEmail = 'member@billing.example.com';
    await request(server)
      .post(`/o/${slug}/invitations`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ email: memberEmail, role: 'responder' })
      .expect(201);

    const token = await readTokenFromEmail(stack.mailhogApiUrl, memberEmail);
    const accept = await request(server)
      .post('/invitations/accept')
      .send({ token })
      .expect(200);
    const memberToken = accept.body.accessToken as string;

    await request(server)
      .post(`/o/${slug}/billing/subscription`)
      .set('Authorization', `Bearer ${memberToken}`)
      .send({ planKey: 'starter' })
      .expect(403);
  });

  it('reverts to starter/trial_expired on a verified trial-ended webhook', async () => {
    const { payload, header } = signEvent({
      id: 'evt_trial_end_1',
      object: 'event',
      type: 'customer.subscription.trial_will_end',
      data: {
        object: {
          id: 'sub_test_billing',
          object: 'subscription',
          customer: 'cus_test_billing',
          status: 'active',
          metadata: { tenantId },
        },
      },
    });

    await request(server)
      .post('/billing/webhook')
      .set('Content-Type', 'application/json')
      .set('stripe-signature', header)
      .send(payload)
      .expect(200);

    const res = await request(server)
      .get(`/o/${slug}/billing/subscription`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .expect(200);
    expect(res.body.planKey).toBe('starter');
    expect(res.body.state).toBe('trial_expired');
  });

  it('moves the subscription to past_due on invoice.payment_failed', async () => {
    const { payload, header } = signEvent({
      id: 'evt_payment_failed_1',
      object: 'event',
      type: 'invoice.payment_failed',
      data: {
        object: {
          id: 'in_test_billing',
          object: 'invoice',
          customer: 'cus_test_billing',
          metadata: { tenantId },
        },
      },
    });

    await request(server)
      .post('/billing/webhook')
      .set('Content-Type', 'application/json')
      .set('stripe-signature', header)
      .send(payload)
      .expect(200);

    const res = await request(server)
      .get(`/o/${slug}/billing/subscription`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .expect(200);
    expect(res.body.state).toBe('past_due');
  });

  it('rejects a webhook with an invalid signature (400)', async () => {
    await request(server)
      .post('/billing/webhook')
      .set('Content-Type', 'application/json')
      .set('stripe-signature', 't=1,v1=deadbeef')
      .send(JSON.stringify({ id: 'evt_bad', type: 'invoice.payment_failed' }))
      .expect(400);
  });

  it('stores NO raw card data — only opaque Stripe references', async () => {
    const sub = await stack.prisma.subscription.findUnique({
      where: { tenantId },
    });
    expect(sub).not.toBeNull();

    const keys = Object.keys(sub!);
    // The only Stripe-related columns are opaque references.
    expect(keys).toContain('stripeCustomerId');
    expect(keys).toContain('stripeSubscriptionId');
    // No column may hold PAN / CVC / expiry / raw card material.
    const forbidden = /card|cvc|cvv|pan|expiry|number|cardholder/i;
    expect(keys.filter((k) => forbidden.test(k))).toEqual([]);
  });
});
