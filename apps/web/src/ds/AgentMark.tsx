import React from 'react';
import beaconMascot from '../assets/sprites/beacon-mascot.svg';

/**
 * The mark for agent-generated content.
 *
 * Two distinct jobs, deliberately kept in one component because they name the
 * same thing:
 *
 * - **inline** (default) — a ✦ sitting inside a sentence ("✦ Auto-created &
 *   maintained by the Comms Agent"). Stays a glyph: it has to sit on the text
 *   baseline at the surrounding font size, which an image does badly, and at
 *   ~13px inline a portrait would not read anyway.
 * - **`avatar`** — the 26px circular chat avatar beside an agent message
 *   (`messageRenderers.tsx`'s `AgentBubble`). This one is a *speaker
 *   identity*, in the one place the product shows who is talking — and the
 *   speaker is Beacon. It now shows him rather than an abstract glyph, using
 *   the sprite already vendored for the sign-in header
 *   (`AuthBrandHeader.tsx:20`); no new asset, no cross-app import.
 *
 * `messageRenderers.tsx` is the only `avatar` caller; the other seven call
 * sites are all inline and are untouched by this.
 */
export function AgentMark({ avatar }: { avatar?: boolean }): React.ReactElement {
  if (avatar) {
    return (
      <span className="ds-agentmark ds-agentmark--avatar" aria-hidden="true">
        <img src={beaconMascot} alt="" className="ds-agentmark-figure" />
      </span>
    );
  }
  return (
    <i className="ds-agentmark" aria-hidden="true">
      ✦
    </i>
  );
}
