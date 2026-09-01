// AuthBrandHeader.tsx — feature 103, User Story 5 (FR-017/FR-018/FR-020).
//
// The sign-in page's header: Beacon (the brand's pixel lighthouse mascot)
// above the same storm-to-shore animation already used on the marketing
// site's "How it works" section, with a line drawn from the product's
// existing voyage vocabulary — reusing brand assets and copy that already
// exist in `apps/marketing` rather than inventing new ones (FR-018).
// `apps/web` cannot import across `apps/marketing`'s build boundary (each
// Vite app owns its own `src/`), so the two files are copied into
// `apps/web/src/assets/` — see research.md R5.
//
// FR-020: the animation is decorative and must never gate or delay signing
// in. A visitor with `prefers-reduced-motion` set sees Beacon and the line
// with no animation at all — not a static frame extracted from the GIF
// (nontrivial without new build tooling), just its honest absence. If the
// asset fails to load, the `<img>` collapses to nothing visible and the form
// below is completely unaffected either way, because this component owns no
// state the form depends on.
import React from 'react';
import beaconMascot from '@landfall/warroom-ui/src/ds/assets/sprites/beacon-mascot.svg';
import voyageAnimation from '../../assets/voyage-storm-to-shore.gif';

/** Reused verbatim from the marketing site's hero (FR-018) — not new copy. */
const PUNCHLINE = 'Every incident is a voyage.';

function prefersReducedMotion(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  );
}

export function AuthBrandHeader(): React.ReactElement {
  const [reducedMotion] = React.useState(prefersReducedMotion);

  return (
    <div className="auth-brand-header">
      <img
        src={beaconMascot}
        alt="Beacon, Landfall's pixel lighthouse mascot"
        className="auth-brand-beacon"
      />
      {!reducedMotion && (
        <img
          src={voyageAnimation}
          alt="Pixel-art loop of a ship riding out a storm, crossing calming water, and arriving at a sunlit shore"
          className="auth-brand-animation"
        />
      )}
      <p className="auth-brand-punchline">{PUNCHLINE}</p>
    </div>
  );
}
