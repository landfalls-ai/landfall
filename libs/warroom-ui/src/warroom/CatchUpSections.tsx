// CatchUpSections: the presentational Known / Tried / Pending list, shared by
// the late-join card (CatchUpCard) and the "Resolved: catch-up" room post
// (messageRenderers, `catchup.sent`). Item text is untrusted: it is rendered
// as a React text node only, never as markup.
import React from 'react';
import type { CatchUpItem, CatchUpSection, CatchUpView } from '../api/catchUp';
import './cards.css';

function Section({ title, section }: { title: string; section: CatchUpSection }): React.ReactElement {
  return (
    <div className="wr-catchup-section">
      <div className="wr-catchup-heading">{title}</div>
      {section.items.length === 0 ? (
        <div className="wr-catchup-empty">Nothing recorded yet.</div>
      ) : (
        <ul className="wr-catchup-list">
          {section.items.map((it: CatchUpItem, i) => (
            <li key={`${it.seq ?? 'p'}-${i}`} className="wr-catchup-item">
              {it.text}
              {it.by ? <span className="wr-catchup-by"> · {it.by}</span> : null}
              {it.kind === 'unconfirmed' ? <span className="wr-catchup-tag"> unconfirmed</span> : null}
            </li>
          ))}
        </ul>
      )}
      {section.more > 0 ? <div className="wr-catchup-more">and {section.more} more</div> : null}
    </div>
  );
}

export function CatchUpSections({
  view,
  pendingTitle = 'Pending',
}: {
  view: CatchUpView;
  pendingTitle?: string;
}): React.ReactElement {
  return (
    <div className="wr-catchup-sections">
      <Section title="Known" section={view.known} />
      <Section title="Tried" section={view.tried} />
      <Section title={pendingTitle} section={view.pending} />
    </div>
  );
}
