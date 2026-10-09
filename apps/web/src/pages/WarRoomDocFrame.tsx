// WarRoomDocFrame — the web host's `docFrame` (see docTrailingSlot.ts).
//
// Inside the war room `App` keeps mounted, a document tab renders only its own
// content, and its note and actions are portaled into the tab strip's trailing
// slot. Anywhere else it builds the war room around the document, which is
// what `docFrame` always did.
import React from 'react';
import { createPortal } from 'react-dom';
import type { DocFrameProps } from '@landfall/org-ui';
import { WarRoomPage } from './WarRoomPage';
import { DocTrailingSlot } from './docTrailingSlot';

export function WarRoomDocFrame({ slug, incident, tab, doc }: DocFrameProps): React.ReactElement {
  const slot = React.useContext(DocTrailingSlot);
  if (slot === undefined) return <WarRoomPage slug={slug} incident={incident} view={tab} doc={doc} />;
  const trailing =
    doc.note || doc.actions ? (
      <>
        {doc.note && <span className="doc-note">{doc.note}</span>}
        {doc.actions}
      </>
    ) : null;
  return (
    <>
      {doc.children}
      {slot && trailing ? createPortal(trailing, slot) : null}
    </>
  );
}
