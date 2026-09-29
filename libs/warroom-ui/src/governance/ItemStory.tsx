// Story.tsx — one item's history as one list (spec 20260929-201526, FR-010,
// FR-011): time, a dot shaped by what happened, who, what, and why. Nothing in
// it expands further.
import React from 'react';

import { actorLabel } from './format';
import { Actor } from './ActorMark';
import { hhmm } from './itemView';
import { channelText, type StoryStep } from './story';

function dotClass(s: StoryStep): string {
  const base = 'gov-step-dot';
  if (s.kind === 'accepted' || s.kind === 'restored') return `${base} gov-step-dot--for gov-step-dot--key`;
  if (s.kind === 'removed' || s.kind === 'marked-invalid') return `${base} gov-step-dot--against gov-step-dot--key`;
  if (s.kind === 'evidence') return `${base} gov-step-dot--evidence`;
  if (s.kind === 'verification') return `${base} ${s.ok ? 'gov-step-dot--for' : 'gov-step-dot--against'}`;
  if (s.stance === 'for') return `${base} gov-step-dot--for`;
  if (s.stance === 'against') return `${base} gov-step-dot--against`;
  return base;
}

function stepClass(s: StoryStep): string {
  if (s.kind === 'accepted') return 'gov-step gov-step--key gov-step--accepted';
  if (s.kind === 'restored') return 'gov-step gov-step--accepted';
  if (s.kind === 'removed' || s.kind === 'marked-invalid') return 'gov-step gov-step--key gov-step--removed';
  if (s.kind === 'still-needed') return 'gov-step gov-step--key';
  return 'gov-step';
}

/** A rule or reason that follows the sentence rather than quoting a person. */
const RULE_KINDS = new Set<StoryStep['kind']>(['accepted', 'removed', 'verification', 'evidence']);

function StepBody({ s }: { s: StoryStep }): React.ReactElement {
  if (s.kind === 'synced' && s.syncs) {
    return (
      <span className="gov-step-body">
        <span>{s.text}:</span>
        {s.syncs.map((x, i) => (
          <span key={i}>
            {i > 0 ? '· ' : ''}
            {x.agentLabel ? `${actorLabel(x.member)}’s ${x.agentLabel}` : `${actorLabel(x.member)}’s ${channelText(x.channel)}`} {hhmm(x.at)}
          </span>
        ))}
      </span>
    );
  }
  return (
    <span className="gov-step-body">
      {s.actor && <Actor actor={s.actor} small />}
      <span>{s.text}</span>
      {s.counts === false && <span className="gov-nc">not counted</span>}
      {s.kind === 'posting' && <span className="gov-nc">counts</span>}
      {s.channel && s.kind === 'vote' && <span className="gov-step-rule">via {s.channel}</span>}
      {s.detail && RULE_KINDS.has(s.kind) && <span className="gov-step-rule">· {s.detail}</span>}
      {s.detail && !RULE_KINDS.has(s.kind) && <span className="gov-step-quote">“{s.detail}”</span>}
    </span>
  );
}

export function Story({ steps }: { steps: readonly StoryStep[]; now?: string }): React.ReactElement {
  return (
    <ol className="gov-story" data-testid="item-story">
      {steps.map((s) => (
        <li key={s.key} className={stepClass(s)} data-step={s.kind}>
          {/* A step with no time (what is still needed) is not an event. */}
          <span className="gov-time">{s.at ? hhmm(s.at) : ''}</span>
          <span className="gov-step-dot-cell" aria-hidden="true">
            <span className={dotClass(s)} />
          </span>
          <StepBody s={s} />
        </li>
      ))}
    </ol>
  );
}
