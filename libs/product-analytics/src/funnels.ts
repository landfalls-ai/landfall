// funnels.ts — the `golden-path` funnel definition (data-model.md §3, FR-003).
// One funnel spans both surfaces (marketing → app) so a visit and the account
// activity it leads to resolve as ONE continuous conversion path, not two
// disconnected datasets.
import type { EventName } from './events';

export const GOLDEN_PATH_FUNNEL_ID = 'golden-path';

/** The 7 ordered steps of the golden path (data-model.md §3). */
export const GOLDEN_PATH_STEPS: readonly EventName[] = [
  'landing.viewed',
  'landing.cta_clicked',
  'signup.completed',
  'org.created',
  'onboarding.completed',
  'incident.created',
  'agent_action.approved',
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
