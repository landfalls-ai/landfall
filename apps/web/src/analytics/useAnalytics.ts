// useAnalytics.ts — resolves `analyticsId` from `useCurrentUser` and calls
// `identify()` exactly once per session (contracts/analytics-events.md §4).
//
// This single mechanism also covers T040's "call identify(analyticsId) on
// signup.completed" requirement: `useCurrentUser`'s query only resolves once
// a session token exists, so the FIRST time this hook's effect fires
// `analyticsId` truthy is exactly the moment a fresh registration/login makes
// it available — merging the pre-signup `lfv_…` distinct id (adopted from
// `?lf_v=` in client.ts) into the pseudonymous `lf_…` one. No separate call
// site is needed at the registration form itself.
import { useEffect, useRef } from 'react';
import { useCurrentUser } from '../app/useCurrentUser';
import { identify } from './client';
import { shouldIdentify } from './identifyDecision';

export { shouldIdentify, type IdentifyDecisionInput } from './identifyDecision';

/** Identifies the session's PostHog distinct id exactly once, as soon as
 * `useCurrentUser` resolves a real `analyticsId`. Never called with a raw id
 * (the guard in identifyDecision.ts refuses anything UUID-shaped) or while unresolved. */
export function useAnalytics(): void {
  const { available, analyticsId } = useCurrentUser();
  const identifiedRef = useRef(false);

  useEffect(() => {
    if (shouldIdentify({ available, analyticsId, alreadyIdentified: identifiedRef.current })) {
      identify(analyticsId);
      identifiedRef.current = true;
    }
  }, [available, analyticsId]);
}
