// EmptyState, specs/20261018-ui-overhaul (T023, contracts/ui-components.md).
// What a list, table or panel says when it has nothing to show: a short title,
// at most one sentence of hint, one action. Replaces `.od-empty`,
// `.wr-wall-empty`, `.sb-note` and the grey "No x yet" lines. The hint is capped
// at EMPTY_STATE_HINT_MAX characters; a longer one warns in development and a
// unit test pins the constant.
import React from 'react';

/** The longest hint, in characters. Longer text belongs in an InfoTip or the docs. */
export const EMPTY_STATE_HINT_MAX = 120;

export interface EmptyStateProps {
  title: string;
  hint?: string;
  action?: React.ReactNode;
  /** Tighter padding, for a card or a table body. */
  compact?: boolean;
}

function inDevelopment(): boolean {
  try {
    return process.env.NODE_ENV !== 'production';
  } catch {
    return false; // no `process` and no bundler replacement: say nothing
  }
}

export function EmptyState({ title, hint, action, compact }: EmptyStateProps): React.ReactElement {
  if (hint && hint.length > EMPTY_STATE_HINT_MAX && inDevelopment()) {
    console.warn(
      `EmptyState: the hint is ${hint.length} characters, the limit is ${EMPTY_STATE_HINT_MAX}. Shorten it or move it to an InfoTip.`,
    );
  }
  return (
    <div className={`ds-empty${compact ? ' ds-empty--compact' : ''}`}>
      <p className="ds-empty-title">{title}</p>
      {hint && <p className="ds-empty-hint">{hint}</p>}
      {action && <div className="ds-empty-action">{action}</div>}
    </div>
  );
}
