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
   * Would widening to the incident window actually show MORE than the canvas already
   * shows? The incident window is the default, so on a canvas nobody has narrowed the
   * offer would change nothing — a broken button rather than a choice. And it is not
   * merely "the viewer picked some other preset": the incident window of a ten-minute-old
   * incident is about forty minutes long, so offering it to somebody on "Last 24 hours"
   * would NARROW their view while the button promised the opposite. The caller answers
   * this by comparing the resolved ranges (`widensToIncident` in `state/canvasView.ts`).
   */
  wideningWidens: boolean;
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
 * a retry instead. On an EMPTY card, asking Beacon is always sensible, because "why is this
 * empty" is a real question; on an unreadable one it lives in the card's menu.
 */
export function emptyStateActions(input: EmptyStateInput): EmptyAction[] {
  const out: EmptyAction[] = [];
  // specs/20261018-ui-overhaul (T040): a card that could not be read offers ONE button, "Try
  // again". "Ask Beacon why" is in the card's ⋯ menu (`WidgetMenu`), which every card has, so a
  // second button here only repeated it.
  if (input.status === 'failed') {
    // A failure is not an empty window. Widening it would change nothing about why it
    // failed, so it is never offered here.
    if (input.canRefresh) out.push('refresh');
    return out;
  }
  if (input.unavailable) {
    if (input.canRefresh) out.push('refresh');
    return out;
  }
  if (input.canWiden && input.wideningWidens) out.push('widen');
  if (input.canAsk) out.push('ask-beacon');
  return out;
}

/** The words on each offer. Kept beside the rule so the two cannot drift. */
export const EMPTY_ACTION_LABEL: Record<EmptyAction, string> = {
  widen: 'Widen to the incident window',
  'ask-beacon': 'Ask Beacon why',
  refresh: 'Try again',
};
