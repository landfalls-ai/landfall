// emptyState.ts — what a card with nothing on it offers to do next
// (feature 20260921-180000).
//
// A pure function so the decision is testable in a runner that CI actually runs: this
// library's tests run in node with `react-dom/server` and no jsdom, and the end-to-end
// suite runs on no branch. A rule expressed only inside a component would have no cover
// at all.
import type { WidgetVM } from './types';

/** One thing a responder can do from a card that is showing them nothing. */
export type EmptyAction = 'widen' | 'ask-beacon' | 'refresh';

export interface EmptyStateInput {
  /** The card's own status. */
  status: WidgetVM['status'];
  /**
   * Is the canvas already showing the incident window? The incident window is the
   * DEFAULT, so on a canvas nobody has narrowed, offering to widen to it would be
   * offering to change nothing — which reads as a broken button rather than a choice.
   */
  windowIsIncident: boolean;
  /** Whether the source could not be read, as opposed to the window being empty. */
  unavailable: boolean;
  /** Whether the host wired an action at all. An offer that cannot fire is worse than none. */
  canWiden: boolean;
  canAsk: boolean;
  canRefresh: boolean;
}

/**
 * The offers, in the order a responder would reach for them.
 *
 * The shape of the rule: widening answers "maybe I am looking at the wrong minutes",
 * which is only a question when the window is narrowed AND the read succeeded. A source
 * that could not be read will not be reached by a wider window, so that card is offered
 * a retry instead. Asking Beacon is always sensible, because "why is this empty" is a
 * real question whatever the reason.
 */
export function emptyStateActions(input: EmptyStateInput): EmptyAction[] {
  const out: EmptyAction[] = [];
  if (input.status === 'failed') {
    // A failure is not an empty window. Widening it would change nothing about why it
    // failed, so it is never offered here.
    if (input.canRefresh) out.push('refresh');
    if (input.canAsk) out.push('ask-beacon');
    return out;
  }
  if (input.unavailable) {
    if (input.canRefresh) out.push('refresh');
    if (input.canAsk) out.push('ask-beacon');
    return out;
  }
  if (input.canWiden && !input.windowIsIncident) out.push('widen');
  if (input.canAsk) out.push('ask-beacon');
  return out;
}

/** The words on each offer. Kept beside the rule so the two cannot drift. */
export const EMPTY_ACTION_LABEL: Record<EmptyAction, string> = {
  widen: 'Widen to the incident window',
  'ask-beacon': 'Ask Beacon why',
  refresh: 'Try again',
};
