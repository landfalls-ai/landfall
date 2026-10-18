// StatusPage: the retired Status tab, kept as a thin component for one release
// (specs/20261018-ui-overhaul, T043, contracts/routes-and-aliases.md). The Status
// tab merged into Comms, whose Sent view holds what the Status page's "Updates"
// list held; the Edge panel imports `StatusPage` from here, and an old Status link
// lands on the same place. Its other contents went where they belong: the
// detected / lasted line is the room header's timer, the severity and status tiles
// repeated the header, the on-call join state is the people popover's, the
// "alert recovered" line is a notice at the top of the canvas, and the live
// investigation feed is the chat.
import React from 'react';
import { CommsPage } from './CommsPage';

export function StatusPage({ slug, incident }: { slug: string; incident: string }): React.ReactElement {
  return <CommsPage slug={slug} incident={incident} initialView="sent" />;
}
