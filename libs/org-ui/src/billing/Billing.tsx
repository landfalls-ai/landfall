import React, { useCallback, useEffect, useState } from 'react';
import {
  listPlans,
  getSubscription,
  changePlan,
  createPortalSession,
  type Plan,
  type Subscription,
} from '../api';
// Feature 048 (task 8): no raw API error code ever reaches this screen —
// `billingError`'s own 403 copy (api/billing.ts) already reads as a sentence
// and passes through unchanged; this only catches what that mapper doesn't.
import { humanizeApiError } from '../features/org/apiErrors';

interface BillingProps {
  slug: string;
}

/**
 * 2026-10-06 (operator decision, plan language D4): the self-serve plan switch
 * is not rendered. It wrote a plan locally with no price behind it, which no
 * organization can buy. `changePlan` and its route are kept; flip this to show
 * the list again. The whole Billing section is also absent from the settings
 * rail (`pages/OrgDashboardPage.tsx`).
 */
export const SELF_SERVE_PLAN_SWITCH = false;

/** The API sends `null` for no limit (`resolveEntitlements`); a negative value
 * was the older spelling of the same thing. */
export function formatSeatLimit(seatLimit: number | null | undefined): string {
  return seatLimit === null || seatLimit === undefined || seatLimit < 0 ? 'No member limit' : `${seatLimit} seats`;
}

export function Billing({ slug }: BillingProps): React.ReactElement {
  const [plans, setPlans] = useState<Plan[]>([]);
  const [subscription, setSubscription] = useState<Subscription | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [changingKey, setChangingKey] = useState<string | null>(null);
  const [changeError, setChangeError] = useState<string | null>(null);
  const [changed, setChanged] = useState(false);

  const [portalLoading, setPortalLoading] = useState(false);
  const [portalError, setPortalError] = useState<string | null>(null);

  const load = useCallback(async (): Promise<void> => {
    setLoading(true);
    setLoadError(null);
    try {
      const [planList, sub] = await Promise.all([
        listPlans(slug),
        getSubscription(slug),
      ]);
      setPlans(planList);
      setSubscription(sub);
    } catch (err) {
      setLoadError(humanizeApiError(err, 'Could not load billing details.'));
    } finally {
      setLoading(false);
    }
  }, [slug]);

  useEffect(() => {
    void load();
  }, [load]);

  async function onChangePlan(planKey: string): Promise<void> {
    setChangeError(null);
    setChanged(false);
    setChangingKey(planKey);
    try {
      const updated = await changePlan(slug, planKey);
      setSubscription(updated);
      setChanged(true);
    } catch (err) {
      setChangeError(humanizeApiError(err, 'Could not change plan.'));
    } finally {
      setChangingKey(null);
    }
  }

  async function onManageBilling(): Promise<void> {
    setPortalError(null);
    setPortalLoading(true);
    try {
      const session = await createPortalSession(slug);
      if (session.url) {
        window.open(session.url, '_blank', 'noopener,noreferrer');
      } else {
        setPortalError('No billing portal URL was returned.');
      }
    } catch (err) {
      setPortalError(humanizeApiError(err, 'Could not open billing portal.'));
    } finally {
      setPortalLoading(false);
    }
  }

  return (
    <div className="card">
      <h1>Billing &amp; plan</h1>
      <p className="muted">Your organization&apos;s current plan.</p>

      {loading ? (
        <p className="muted small">Loading billing details…</p>
      ) : loadError ? (
        <p className="error">{loadError}</p>
      ) : (
        <>
          {subscription && (
            <div className="billing-current">
              <div className="billing-current-head">
                <span className="billing-plan-key">{subscription.planKey}</span>
                <span className={`status status-${subscription.state}`}>
                  {subscription.state}
                </span>
              </div>
              <dl className="billing-details">
                <div className="billing-detail">
                  <dt>Member limit</dt>
                  <dd>{formatSeatLimit(subscription.entitlements.seatLimit)}</dd>
                </div>
                <div className="billing-detail">
                  <dt>Features</dt>
                  <dd>
                    {subscription.entitlements.featureFlags.length > 0
                      ? subscription.entitlements.featureFlags.join(', ')
                      : 'None'}
                  </dd>
                </div>
              </dl>
            </div>
          )}

          {SELF_SERVE_PLAN_SWITCH && (
            <div className="billing-plans">
              <h2 className="section-title">Available plans</h2>
              {changeError && <p className="error">{changeError}</p>}
              {changed && !changeError && (
                <p className="success">Plan updated.</p>
              )}
              {plans.length === 0 ? (
                <p className="muted small">No plans available.</p>
              ) : (
                <ul className="billing-plan-items">
                  {plans.map((plan) => {
                    const isCurrent = subscription?.planKey === plan.key;
                    const isChanging = changingKey === plan.key;
                    return (
                      <li key={plan.key} className="billing-plan-item">
                        <div className="billing-plan-info">
                          <span className="billing-plan-name">
                            {plan.key}
                            {plan.isDefaultStarter && (
                              <span className="billing-plan-tag"> · Starter</span>
                            )}
                          </span>
                          <span className="billing-plan-meta">
                            {formatSeatLimit(plan.seatLimit)}
                            {plan.featureFlags.length > 0 &&
                              ` · ${plan.featureFlags.join(', ')}`}
                          </span>
                        </div>
                        <button
                          type="button"
                          className="button billing-plan-action"
                          disabled={isCurrent || changingKey !== null}
                          onClick={() => void onChangePlan(plan.key)}
                        >
                          {isCurrent
                            ? 'Current'
                            : isChanging
                              ? 'Switching…'
                              : 'Switch'}
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          )}

          <div className="billing-manage">
            {portalError && <p className="error">{portalError}</p>}
            <button
              type="button"
              className="button"
              disabled={portalLoading}
              onClick={() => void onManageBilling()}
            >
              {portalLoading ? 'Opening…' : 'Manage billing'}
            </button>
          </div>
        </>
      )}
    </div>
  );
}
