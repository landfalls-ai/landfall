// Disclosure: a collapsible settings block with a title row (specs/20261018-ui-overhaul,
// T062). Email domains, SCIM and Advanced are closed until there is something in
// them, so a page with nothing configured reads as a short list of named rows
// instead of five open forms. A native `<details>`: the browser supplies the
// keyboard and screen-reader behaviour, and the content stays in the document
// while closed (so a section can load its own data before it is opened).
//
// `open` is controlled so a section can open itself once its data shows it is in
// use; `useDisclosureState` keeps the person's own choice winning over that default.
import React, { useState } from 'react';
import './settings.css';

/** Open as `auto` says until the person opens or closes it themselves. */
export function useDisclosureState(auto: boolean): [boolean, (open: boolean) => void] {
  const [explicit, setExplicit] = useState<boolean | null>(null);
  return [explicit ?? auto, setExplicit];
}

interface DisclosureProps {
  title: string;
  /** An InfoTip after the title. */
  info?: React.ReactNode;
  /** A word or two at the right of the row ("2 verified", "Off"). */
  meta?: React.ReactNode;
  open: boolean;
  onToggle: (open: boolean) => void;
  testId?: string;
  /** The title's heading level: 2 for a section of the page, 3 inside another block. */
  headingLevel?: 2 | 3;
  children: React.ReactNode;
}

export function Disclosure({ title, info, meta, open, onToggle, testId, headingLevel = 2, children }: DisclosureProps): React.ReactElement {
  const Heading = headingLevel === 3 ? 'h3' : 'h2';
  return (
    <details className="st-disclosure" open={open} onToggle={(e) => onToggle(e.currentTarget.open)} data-testid={testId}>
      <summary>
        <Heading className="st-disclosure-title">{title}</Heading>
        {info}
        {meta !== undefined && meta !== null && <span className="st-disclosure-meta">{meta}</span>}
      </summary>
      <div className="st-disclosure-body">{children}</div>
    </details>
  );
}
