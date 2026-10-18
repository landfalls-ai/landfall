// SectionHeader — the in-body heading under a PageHeader (specs/20261018-ui-overhaul,
// T028). The page has one `h1` (the PageHeader bar); every heading inside the body
// is this `h2`, with the page's help as an InfoTip beside it and at most one
// action pinned to the right. Replaces the per-card `h1`s and the section intro
// paragraphs that restated the heading.
import React from 'react';
import './layout.css';

interface SectionHeaderProps {
  title: React.ReactNode;
  /** A quiet word or two after the title: what the count in it leaves out ("2 invited"). */
  meta?: React.ReactNode;
  /** Help beside the title, typically an InfoTip. */
  info?: React.ReactNode;
  /** One action pinned to the right end. */
  action?: React.ReactNode;
  /** Lets the section be labelled by its heading (`aria-labelledby`). */
  id?: string;
}

export function SectionHeader({ title, meta, info, action, id }: SectionHeaderProps): React.ReactElement {
  return (
    <div className="sh-root">
      <h2 className="sh-title" id={id}>
        {title}
      </h2>
      {meta !== undefined && meta !== null && meta !== '' && <span className="sh-meta">{meta}</span>}
      {info !== undefined && info !== null && <span className="sh-info">{info}</span>}
      {action !== undefined && action !== null && <div className="sh-action">{action}</div>}
    </div>
  );
}
