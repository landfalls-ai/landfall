// Billing: plans, subscription, portal session.
import { fetchJson, orgPath } from '@landfall/warroom-ui';

export interface Plan {
  key: string;
  seatLimit: number;
  featureFlags: string[];
  isDefaultStarter: boolean;
}

export interface Entitlements {
  seatLimit: number;
  featureFlags: string[];
}

export interface Subscription {
  planKey: string;
  state: string;
  entitlements: Entitlements;
}

export interface PortalSession {
  url: string;
}

function billingError(status: number, message: string): string {
  return status === 403 && message.startsWith('Request failed')
    ? 'You must be a billing admin to manage billing.'
    : message;
}

export async function listPlans(slug: string): Promise<Plan[]> {
  return fetchJson(`${orgPath(slug)}/billing/plans`, { mapError: billingError });
}

export async function getSubscription(slug: string): Promise<Subscription> {
  return fetchJson(`${orgPath(slug)}/billing/subscription`, { mapError: billingError });
}

export async function changePlan(slug: string, planKey: string): Promise<Subscription> {
  return fetchJson(`${orgPath(slug)}/billing/subscription`, {
    method: 'POST',
    body: { planKey },
    mapError: billingError,
  });
}

export async function createPortalSession(slug: string): Promise<PortalSession> {
  return fetchJson(`${orgPath(slug)}/billing/portal-session`, {
    method: 'POST',
    mapError: billingError,
  });
}
