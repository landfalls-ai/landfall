// ItemHistory — the ordered trail behind one main-context item
// (Main-Context Governance, feature 20260903-101046, US2 / FR-011–FR-013,
// US3 scenario 4, US4 / FR-020; tasks T032, T041, T043).
//
// One list, in the order things happened: proposed → each human position →
// each agent signal → each verification → the entry (with its reason in plain
// words) → each removal (flag, votes with reasons, quarantine, restoration) →
// who pulled it. A withdrawn item is ONE line with no content (FR-012).
//
// Pure over the `ContextItem` it is given, no hook and no fetch, so a trail
// renders the same in the room, in a test and in the post-incident record.
// Every string it prints from the item is participant- or agent-authored DATA;
// nothing here reads it as an instruction.
import React from 'react';

import { Badge } from '../ds';
import type { ContextItem, EntryTrail, FindingBar, ProposalBar } from '../api/governance';
import { actorName, clockTime, confidenceText, proposerLabel } from './format';

export function barText(bar: FindingBar | ProposalBar): string {
  if (bar.kind === 'majority') return `${bar.required} of ${bar.joinedHumans} joined human${bar.joinedHumans === 1 ? '' : 's'}`;
  const parts = [`needs ${bar.corroborators} corroboration${bar.corroborators === 1 ? '' : 's'}`];
  if (bar.requireMember) parts.push('one an org member');
  if (bar.requireHuman) parts.push('a human in the chain');
  return parts.join(', ');
}

/** The entry reason as a sentence a member can read without knowing the
 * admission engine's vocabulary (US2 scenario 3, FR-028). */
export function entryReasonText(entry: EntryTrail): string {
  switch (entry.reason) {
    case 'bar-met':
      return `met the corroboration bar (${barText(entry.requiredBar)})`;
    case 'auto-verified':
      return 'auto-verified by the platform';
    case 'human-override':
      // Feature 20260904-095747 (D2 / FR-008): an admin's direct admission
      // carries its reason — "admitted by <name>: <reason>" — the same line the
      // postmortem's main-context section prints (`libs/scribe/src/export.ts`).
      return `admitted by ${entry.overriddenBy ? actorName(entry.overriddenBy) : 'a human override'}${entry.overrideReason ? `: ${entry.overrideReason}` : ''}`;
    case 'grandfathered':
      return 'entered before the gate was switched on';
    case 'autonomous-mode':
      // Feature 20260920-132909 (US2/FR-010): deliberately distinct from
      // 'bar-met' — an admission agents accepted alone while a human had
      // explicitly enabled autonomous mode, never presented identically to a
      // human-corroborated one.
      return `accepted by agents alone (autonomous mode was on, ${barText(entry.requiredBar)})`;
    case 'majority': {
      const s = entry.snapshot;
      return s
        ? `accepted by a majority of ${s.joinedHumanCount} joined human${s.joinedHumanCount === 1 ? '' : 's'} (${s.humanFor} for, ${s.humanAgainst} against, ${s.required} required)`
        : 'accepted by a majority of the joined humans';
    }
    case 'gate-off':
      return 'entered automatically; the gate was off';
    case 'gate-shadow':
      return 'entered automatically; the gate was report-only';
    default:
      return String(entry.reason);
  }
}

function Line({ children, tone }: { children: React.ReactNode; tone?: 'ok' | 'bad' | 'muted' }): React.ReactElement {
  const color = tone === 'ok' ? 'var(--ok, #1a7f37)' : tone === 'bad' ? 'var(--danger, #b42318)' : 'var(--t2)';
  return (
    <li style={{ color, fontSize: 12 }}>
      {children}
    </li>
  );
}

export function ItemHistory({ item }: { item: ContextItem }): React.ReactElement {
  if (item.state === 'withdrawn') {
    return (
      <ul className="gov-history" data-testid="item-history" style={{ margin: 0, paddingLeft: 16 }}>
        <Line tone="muted">
          withdrawn by {actorName(item.proposer)} at {clockTime(item.proposedAt)}
        </Line>
      </ul>
    );
  }

  return (
    <ul className="gov-history" data-testid="item-history" style={{ margin: 0, paddingLeft: 16, display: 'flex', flexDirection: 'column', gap: 2 }}>
      <Line>
        proposed by <b>{proposerLabel(item.proposer)}</b> at {clockTime(item.proposedAt)}
        {item.statedConfidence !== undefined ? ` · stated confidence ${confidenceText(item.statedConfidence)}` : ''}
        {item.claimClass ? ` · class “${item.claimClass}”` : ''}
      </Line>

      {item.positions.map((p, i) => (
        <Line key={`pos-${i}`} tone={p.position === 'support' ? 'ok' : 'bad'}>
          {p.position === 'support' ? '+' : '−'} {actorName(p.by)} <Badge small tone="neutral">{p.by.kind}</Badge>{' '}
          {p.byPosting ? 'posted it, which counts as a vote for, at' : p.position === 'support' ? 'supported at' : 'opposed at'}{' '}
          {clockTime(p.at)}
          {p.castVia ? ` via ${p.castVia}` : ''}
          {p.reason && !p.byPosting ? ` — “${p.reason}”` : ''}
        </Line>
      ))}

      {item.signals.map((s, i) => (
        <Line key={`sig-${i}`} tone="muted">
          ✦ evidence from {actorName(s.by)}: {s.position === 'support' ? 'supports' : 'opposes'} · confidence {confidenceText(s.confidence)} ·{' '}
          {s.examinedArtifacts.length} artifact{s.examinedArtifacts.length === 1 ? '' : 's'} examined · not counted
          {s.reason ? ` — “${s.reason}”` : ''} · {clockTime(s.at)}
        </Line>
      ))}

      {item.verifications.map((v, i) => (
        <Line key={`ver-${i}`} tone={v.outcome === 'succeeded' ? 'ok' : 'bad'}>
          ⟳ verification {v.outcome} by {v.by} against {v.descriptorRef} at {clockTime(v.at)}
          {v.detail ? ` — ${v.detail}` : ''}
        </Line>
      ))}

      {item.entry && (
        <Line tone="ok">
          ● entered the main context at {clockTime(item.entry.at)} (#{item.entry.atSeq}): {entryReasonText(item.entry)}
          {item.entry.verifiedBy.length ? ` · verified by ${item.entry.verifiedBy.map((v) => v.by).join(', ')}` : ''}
        </Line>
      )}

      {item.removals.map((r, i) => (
        <React.Fragment key={`rem-${i}`}>
          <Line tone="bad">
            ⚑ flagged by {actorName(r.flaggedBy)} at {clockTime(r.flaggedAt)}
            {r.flagReason ? ` — “${r.flagReason}”` : ''}
          </Line>
          {r.votes.map((v, j) => (
            <Line key={`rem-${i}-v-${j}`} tone={v.stance === 'concur' ? 'bad' : 'ok'}>
              {v.stance === 'concur' ? '✕' : '✓'} {actorName(v.by)} voted {v.stance === 'concur' ? 'out' : 'keep'} at {clockTime(v.at)}
              {v.reason ? ` — “${v.reason}”` : ''}
            </Line>
          ))}
          <Line tone="bad">
            ✕ removed from the main context at {clockTime(r.quarantinedAt)} (#{r.quarantinedAtSeq}) · {r.trigger}
            {r.rejectionReason ? ` — “${r.rejectionReason}”` : ''}
          </Line>
          {r.restored && (
            <Line tone="ok">
              ↺ restored by {actorName(r.restored.by)} at {clockTime(r.restored.at)} — “{r.restored.reason}”
            </Line>
          )}
        </React.Fragment>
      ))}

      {item.pulls.map((p, i) => (
        <Line key={`pull-${i}`} tone="muted">
          ⇩ pulled by {actorName(p.member)} via {p.channel === 'edge-companion' ? 'edge companion' : p.channel === 'connector' ? 'Claude.ai connector' : 'agent session'} at {clockTime(p.at)}
        </Line>
      ))}
    </ul>
  );
}
