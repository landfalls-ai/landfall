// SetupDocsLink: the "Setup docs" link a provider's detail carries when the catalog knows its
// docs page (`docsPath`). Shared by the read-only member detail and the detail of a source an
// administrator turned off, which both used to be dead ends for someone who wants to know how the
// source is set up. The docs site's origin comes from the host (P3a).
import React from 'react';
import { LinkButton, warRoomHost } from '@landfall/warroom-ui';

function docsBase(): string {
  return (warRoomHost().docsBase ?? 'https://docs.landfalls.ai').replace(/\/+$/, '');
}

/** The docs address for a provider's `docsPath`, or null when it has none. */
export function docsHref(docsPath: string | undefined): string | null {
  return docsPath ? `${docsBase()}/${docsPath}` : null;
}

export function SetupDocsLink({ docsPath }: { docsPath: string | undefined }): React.ReactElement | null {
  const href = docsHref(docsPath);
  if (!href) return null;
  return (
    <LinkButton href={href} target="_blank" rel="noopener" variant="ghost" small>
      Setup docs ↗
    </LinkButton>
  );
}
