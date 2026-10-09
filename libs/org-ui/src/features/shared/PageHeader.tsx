// PageHeader — the one top bar for every in-shell page (2026-09-21 layout
// alignment). Before this, the dashboard, Your settings and Security each
// laid out their own bar (or none: Security used the centred auth column),
// with different padding, heights and title sizes. The bar is `.ds-page-header`
// from the design system so the war room's own header (`.wr-header`, which
// cannot use this component because its title is a live incident id with
// badges and controls) reads the same tokens and lands on the same metrics.
import React from 'react';

interface PageHeaderProps {
  /** Where you are. Rendered as the page's `h1`. */
  title: React.ReactNode;
  /** Optional one-line context beside the title (who / which org / role). */
  meta?: React.ReactNode;
  metaTestId?: string;
  /** Actions pinned to the right end of the bar. */
  actions?: React.ReactNode;
}

export function PageHeader({ title, meta, metaTestId, actions }: PageHeaderProps): React.ReactElement {
  return (
    <header className="ds-page-header">
      <h1 className="ds-page-title">{title}</h1>
      {meta !== undefined && meta !== null && (
        <p className="ds-page-meta" data-testid={metaTestId}>
          {meta}
        </p>
      )}
      {actions && <div className="ds-page-actions">{actions}</div>}
    </header>
  );
}
