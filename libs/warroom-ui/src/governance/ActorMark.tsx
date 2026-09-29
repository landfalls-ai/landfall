// ActorMark.tsx — people and agents, drawn the way the war-room chat draws
// them (spec 20260929-201526, FR-003; `warroom/messageRenderers.tsx`): a
// person is round initials in their participant colour, Beacon is its square
// mark, any other agent is a square ◆ tinted in its owner's colour.
import React from 'react';

import { AgentMark } from '../ds';
import type { ActorDisplay } from '../api/governance';
import { initials } from '../lib/format';
import { agentColor } from '../warroom/agentColor';
import { actorLabel, isBeacon } from './format';

export type MarkStance = 'for' | 'against';

export function ActorMark({ actor, small = false, stance }: { actor: ActorDisplay; small?: boolean; stance?: MarkStance }): React.ReactElement {
  const size = small ? ' gov-av--sm' : '';
  const ring = stance ? ` gov-av--${stance}` : '';
  const label = actorLabel(actor) + (stance === 'for' ? ', voted for' : stance === 'against' ? ', voted against' : '');
  if (isBeacon(actor)) {
    return (
      <span className={`gov-av gov-av--beacon${size}${ring}`} title={label} aria-hidden="true">
        <AgentMark avatar />
      </span>
    );
  }
  const hue = agentColor(actor.humanActorId || actor.displayName);
  if (actor.kind === 'agent') {
    return (
      <span
        className={`gov-av gov-av--agent${size}${ring}`}
        style={{ background: `color-mix(in srgb, ${hue} 14%, transparent)`, borderColor: hue, color: hue }}
        title={label}
        aria-hidden="true"
      >
        ◆
      </span>
    );
  }
  return (
    <span className={`gov-av gov-av--person${size}${ring}`} style={{ background: hue }} title={label} aria-hidden="true">
      {initials(actor.displayName || '?')}
    </span>
  );
}

/** Mark and name together, for sentences ("<mark> pickjonathan’s Codex confirmed it"). */
export function Actor({ actor, small = false }: { actor: ActorDisplay; small?: boolean }): React.ReactElement {
  return (
    <span className="gov-actor">
      <ActorMark actor={actor} small={small} />
      <span className="gov-actor-name">{actorLabel(actor)}</span>
    </span>
  );
}
