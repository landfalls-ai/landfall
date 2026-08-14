// ArtifactList — shared artifacts in the participants'/sub-investigation
// window (feature 025, US1; feature 115 US1 redesign). Folded live from
// `artifact.shared` timeline events the room already polls, so a newly
// shared artifact appears for everyone in realtime.
//
// Feature 115: each artifact now renders INLINE as an `ArtifactCard` in the
// SAME widget wall other content already lives in — no click-to-open modal
// step for the common case (research.md R3). This file is now a thin
// adapter: fold the shared artifacts into the wall, nothing more.
import React from 'react';
import { ArtifactCard, type ArtifactVM } from '../../widgets';

interface ArtifactListProps {
  artifacts: ArtifactVM[];
}

/** Renders each shared artifact as its own wall card. Returns null (no
 * section, no heading) when there is nothing to show — the wall's existing
 * empty-state handles "nothing here yet" for the canvas as a whole. */
export function ArtifactList({ artifacts }: ArtifactListProps): React.ReactElement | null {
  if (artifacts.length === 0) return null;
  return (
    <>
      {artifacts.map((a) => (
        <ArtifactCard key={a.artifactId} artifact={a} />
      ))}
    </>
  );
}
