import { z } from 'zod';

export const SubscriptionStateSchema = z.enum([
  'trialing',
  'trial_expired',
  'active',
  'past_due',
  'canceled',
]);
export type SubscriptionState = z.infer<typeof SubscriptionStateSchema>;

/** A plan tier: seat limit + feature flags (FR-015..FR-020). */
export const PlanSchema = z.object({
  key: z.string().optional(),
  isDefaultStarter: z.boolean().optional(),
  seatLimit: z.number().int().nullable().optional(),
  featureFlags: z.array(z.string()).optional(),
});
export type Plan = z.infer<typeof PlanSchema>;

export const EntitlementsSchema = z.object({
  seatLimit: z.number().int().nullable().optional(),
  featureFlags: z.array(z.string()).optional(),
});
export type Entitlements = z.infer<typeof EntitlementsSchema>;

export const SubscriptionSchema = z.object({
  planKey: z.string().optional(),
  state: SubscriptionStateSchema.optional(),
  trialEndsAt: z.string().datetime().nullable().optional(),
  entitlements: EntitlementsSchema.optional(),
});
export type Subscription = z.infer<typeof SubscriptionSchema>;

/** Upgrade/downgrade plan (billing-admin only, FR-020). */
export const ChangePlanSchema = z.object({
  planKey: z.string(),
});
export type ChangePlan = z.infer<typeof ChangePlanSchema>;
