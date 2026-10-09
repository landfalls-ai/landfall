// funnels.ts — the `golden-path` funnel definition (data-model.md §3, FR-003).
// One funnel spans both surfaces (marketing → app) so a visit and the account
// activity it leads to resolve as ONE continuous conversion path, not two
// disconnected datasets.
import type { EventName } from './events';

export const GOLDEN_PATH_FUNNEL_ID = 'golden-path';

/**
 * The 6 ordered steps of the golden path (data-model.md §3).
 *
 * Feature 102 removed a seventh, `onboarding.completed`, which sat between
 * `org.created` and `incident.created`. It was fired on the same line as
 * `org.created` with a total step count of one, so as a funnel step it always
 * showed 100% conversion and told nobody anything. Removing it makes
 * `org.created > incident.created` a real transition instead of two fake ones.
 *
 * The path now spans both halves of the canon: the first two steps are
 * browser-owned, the rest are server-owned (feature 102, research R4). That is
 * intentional and is why `EventName` is the union type.
 */
export const GOLDEN_PATH_STEPS: readonly EventName[] = [
  'landing.viewed',
  'landing.cta_clicked',
  'signup.completed',
  'org.created',
  'incident.created',
  'remediation.applied_externally',
] as const;

export interface StepTransition {
  funnelId: string;
  from: EventName;
  to: EventName;
}

/** The 6 step transitions derived from GOLDEN_PATH_STEPS — each is evaluated
 * independently by the watcher (data-model.md §3, §9). */
export const GOLDEN_PATH_TRANSITIONS: readonly StepTransition[] = GOLDEN_PATH_STEPS.slice(
  0,
  -1,
).map((from, i) => ({
  funnelId: GOLDEN_PATH_FUNNEL_ID,
  from,
  to: GOLDEN_PATH_STEPS[i + 1],
}));
