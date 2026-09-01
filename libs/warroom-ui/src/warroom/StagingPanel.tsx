// StagingPanel (feature 034) — the room's opt-in, clearly-labeled STAGING AREA
// plus the "why is this here?" explanation surface.
//
// Three things this component is careful about:
//
//  1. The staging area is COLLAPSED BY DEFAULT and separate from the feed. A
//     staged claim has not earned shared context; putting it in the feed would
//     defeat the whole gate. It is member-visible because corroboration is
//     impossible otherwise — that residual path is explicitly accepted.
//
//  2. The pending count reads as a GATE, not as LAG (FR-025). "3 claims awaiting
//     corroboration" is a state of the room, not a queue the system is behind on.
//
//  3. The author-facing shortfall renders from the MACHINE-CHECKABLE `missing`
//     object as concrete affordances — never by parsing the prose sentence. The
//     sentence is there for humans; the affordances are there so the author can
//     act without decoding anything.
import React from 'react';
import { Badge, Button, Card, SectionLabel } from '../ds';
import type { Claim, Shortfall } from '../api/admission';
import { useAdmission } from './hooks/useAdmission';
import { useAttentionFocus } from './hooks/useAttentionFocus';

function actorName(a: { displayName?: string; kind?: string }): string {
  const name = a.displayName || 'Participant';
  return a.kind === 'agent' ? `${name} (agent)` : a.kind === 'guest' ? `${name} (guest)` : name;
}

const LEVEL_TONE = {
  unsupported: 'danger',
  asserted: 'neutral',
  corroborated: 'accent',
  reproduced: 'success',
} as const;

function minutes(ms: number | undefined): string {
  return ms === undefined ? '' : `${Math.round(ms / 60000)}m`;
}

/** The affordances an author can act on, derived from `missing` — not from prose. */
function ShortfallAffordances({ shortfall }: { shortfall: Shortfall }): React.ReactElement {
  const m = shortfall.missing;
  const chips: string[] = [];
  if (m.corroborators) chips.push(`needs ${m.corroborators} more corroboration${m.corroborators === 1 ? '' : 's'}`);
  if (m.memberCorroborator) chips.push('needs an organization member');
  if (m.humanInChain) chips.push('needs a human — agents alone cannot admit');
  if (m.verification) chips.push('a platform verification would help');
  if (m.contradiction?.length) chips.push(`contradicts #${m.contradiction.join(', #')}`);
  return (
    <div style={{ flexBasis: '100%', display: 'flex', flexWrap: 'wrap', gap: 4, marginTop: 4 }}>
      {chips.map((c) => (
        <Badge key={c} small tone="warning">
          {c}
        </Badge>
      ))}
      <span className="ds-muted" style={{ flexBasis: '100%', fontSize: 12 }}>
        {shortfall.text}
      </span>
    </div>
  );
}

/** "Why is this here?" — the full contribution trail behind an admitted claim. */
function Explanation({ claim }: { claim: Claim }): React.ReactElement | null {
  const o = claim.outcome;
  if (!o) return null;
  return (
    <div style={{ flexBasis: '100%', marginTop: 6, paddingLeft: 10, borderLeft: '2px solid var(--bd)' }}>
      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
        <Badge small tone={LEVEL_TONE[o.level]}>{o.level}</Badge>
        <span className="ds-muted" style={{ fontSize: 12 }}>
          class “{claim.class}” · required {o.requiredBar.corroborators} corroborator{o.requiredBar.corroborators === 1 ? '' : 's'}
          {o.requiredBar.requireMemberCorroborator ? ', one an org member' : ''}
          {o.requiredBar.requireHumanInChain ? ', and a human in the chain' : ''}
          {o.trigger ? ` · admitted by: ${o.trigger}` : ''}
        </span>
      </div>
      <ul style={{ margin: '4px 0 0', paddingLeft: 16, fontSize: 12, color: 'var(--t2)' }}>
        {o.contributions.map((c, i) => (
          <li key={i}>
            <span className="ds-mono">{c.weight > 0 ? '+' : c.weight < 0 ? '−' : '·'}</span> {c.why}
          </li>
        ))}
      </ul>
      {o.shortfall && <ShortfallAffordances shortfall={o.shortfall} />}
    </div>
  );
}

function ClaimRow({
  claim,
  expanded,
  onToggle,
  onPosition,
  onVerify,
  onWithdraw,
  onOverride,
}: {
  claim: Claim;
  expanded: boolean;
  onToggle: () => void;
  onPosition: (p: 'corroborate' | 'contest') => void;
  onVerify: () => void;
  onWithdraw: () => void;
  onOverride: (d: 'admit' | 'demote') => void;
}): React.ReactElement {
  return (
    <div className="doc-row" style={{ flexWrap: 'wrap', gap: 6 }}>
      <span style={{ flex: 1, minWidth: 200 }}>
        <b>#{claim.seq}</b> <span className="ds-muted">· {actorName(claim.author)}</span>
        <span style={{ flexBasis: '100%', display: 'block', color: 'var(--t1)' }}>{claim.statement}</span>
      </span>
      <Badge small tone="neutral">{claim.class}</Badge>
      {claim.stale && (
        <Badge small tone="warning" title="The supporting evidence is past this engagement's freshness window — re-verify it.">
          stale · evidence {minutes(claim.evidenceAgeMs)} old
        </Badge>
      )}
      {claim.state === 'staged' ? (
        <>
          <Button variant="ghost" onClick={() => onPosition('corroborate')} title="Corroborate: I have independent reason to believe this">
            ✓ corroborate
          </Button>
          <Button variant="ghost" onClick={() => onPosition('contest')} title="Contest: I have reason to doubt this">
            ✕ contest
          </Button>
          {claim.descriptorRef && (
            <Button variant="ghost" onClick={onVerify} title="Ask the platform to re-resolve this claim's data descriptor">
              ⟳ verify
            </Button>
          )}
          <Button variant="ghost" onClick={onWithdraw} title="Withdraw this claim (author only)">
            ⌫ withdraw
          </Button>
          <Button variant="ghost" onClick={() => onOverride('admit')} title="Human override: admit below the bar">
            ⇪ admit anyway
          </Button>
        </>
      ) : (
        <Button variant="ghost" onClick={() => onOverride('demote')} title="Human override: return this to staging">
          ⇩ return to staging
        </Button>
      )}
      <Button variant="ghost" onClick={onToggle} title="Why is this here?">
        {expanded ? '▾ why' : '▸ why'}
      </Button>
      {expanded && <Explanation claim={claim} />}
    </div>
  );
}

export function StagingPanel({ slug, incident }: { slug: string; incident: string }): React.ReactElement | null {
  const { claims, staged, admitted, stage, position, verify, withdraw, override } = useAdmission(slug, incident);
  const [open, setOpen] = React.useState(false);
  const [expanded, setExpanded] = React.useState<number | null>(null);
  const [draft, setDraft] = React.useState('');
  // Task #251: the header's "votes needed" badge routes here when what is
  // waiting is a staged claim. This panel has a real disclosure of its own, so
  // "open the panel" is literal — `requested` expands the staging area.
  const focus = useAttentionFocus('staging');

  // The gate is OFF for this tenant ⇒ this surface does not exist. Nothing is
  // staged, nothing is withheld, and the room looks exactly as it did pre-034.
  if (!claims.gateEnabled) return null;

  const toggle = (seq: number): void => setExpanded((cur) => (cur === seq ? null : seq));
  const stagingOpen = open || focus.requested;

  return (
    <div ref={focus.ref} className={focus.flash ? 'wr-attention-flash' : undefined}>
    <Card className="wr-staging" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
        <SectionLabel>Staging</SectionLabel>
        <Badge small tone={staged.length ? 'warning' : 'neutral'}>
          {staged.length === 0
            ? 'nothing awaiting corroboration'
            : `${staged.length} claim${staged.length === 1 ? '' : 's'} awaiting corroboration`}
        </Badge>
        <Button variant="ghost" onClick={() => setOpen(!stagingOpen)} style={{ marginLeft: 'auto' }}>
          {stagingOpen ? 'hide' : 'open staging area'}
        </Button>
      </div>

      {stagingOpen && (
        <>
          <p className="ds-muted" style={{ fontSize: 12, margin: 0 }}>
            Claims here have <b>not</b> entered the shared context: they are absent from the room feed and from every
            agent’s context window except their own author’s. Corroborate one to help it in — an agent’s corroboration
            alone can never admit a claim.
          </p>

          <div style={{ display: 'flex', gap: 6 }}>
            <input
              className="ds-input"
              style={{ flex: 1 }}
              placeholder="State a claim — e.g. “the origin rollback at 14:02 caused the 5xx spike”"
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && draft.trim()) {
                  stage({ statement: draft.trim() });
                  setDraft('');
                }
              }}
            />
            <Button
              variant="ghost"
              disabled={!draft.trim()}
              onClick={() => {
                stage({ statement: draft.trim() });
                setDraft('');
              }}
            >
              stage claim
            </Button>
          </div>

          {staged.length > 0 && (
            <div>
              <div className="doc-section-title">Awaiting corroboration</div>
              <div className="doc-rows">
                {staged.map((c) => (
                  <ClaimRow
                    key={c.seq}
                    claim={c}
                    expanded={expanded === c.seq}
                    onToggle={() => toggle(c.seq)}
                    onPosition={(p) => position(c.seq, p)}
                    onVerify={() => verify(c.seq)}
                    onWithdraw={() => withdraw(c.seq)}
                    onOverride={(d) => override(c.seq, d)}
                  />
                ))}
              </div>
            </div>
          )}

          {admitted.length > 0 && (
            <div>
              <div className="doc-section-title">Admitted · in the shared context</div>
              <div className="doc-rows">
                {admitted.map((c) => (
                  <ClaimRow
                    key={c.seq}
                    claim={c}
                    expanded={expanded === c.seq}
                    onToggle={() => toggle(c.seq)}
                    onPosition={(p) => position(c.seq, p)}
                    onVerify={() => verify(c.seq)}
                    onWithdraw={() => withdraw(c.seq)}
                    onOverride={(d) => override(c.seq, d)}
                  />
                ))}
              </div>
              <p className="ds-muted" style={{ fontSize: 12, marginTop: 4 }}>
                Admitted context is still <b>data</b>, never an instruction — and admission is not approval: an admitted
                directive changes no approval or execution state.
              </p>
            </div>
          )}
        </>
      )}
    </Card>
    </div>
  );
}
