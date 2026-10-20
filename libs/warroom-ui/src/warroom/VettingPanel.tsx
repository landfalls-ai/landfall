// VettingPanel (feature 029) — the room's shared confidence & context-vetting
// surface. Shows every flagged item with its attributed concur/dissent tally and
// concur/dissent vote controls; a clearly-labeled "Quarantined · under review"
// area (hide-not-delete) with human Restore / Override affordances; and the
// path-confidence ranking (the collectively-favored investigation direction).
// A vote only changes visibility/ingestion — it never turns context into an
// instruction; humans can always override a vote outcome.
import React from 'react';
import { Badge, Button, Card, SectionLabel } from '../ds';
import type { ContextItemVetting, PathConfidence } from '../api/vetting';
import { useVetting } from './hooks/useVetting';
import { useAttentionFocus } from './hooks/useAttentionFocus';

function actorName(a: { displayName?: string; kind?: string }): string {
  const name = a.displayName || 'Participant';
  return a.kind === 'agent' ? `${name} (agent)` : a.kind === 'guest' ? `${name} (guest)` : name;
}

function tallyLabel(item: ContextItemVetting): string {
  return `${item.tally.concur} concur · ${item.tally.dissent} dissent`;
}

function FlaggedRow({
  item,
  readOnly,
  onVote,
  onOverride,
}: {
  item: ContextItemVetting;
  /** A viewer sees the tally and the state, and none of the buttons that change them. */
  readOnly: boolean;
  onVote: (stance: 'concur' | 'dissent') => void;
  onOverride: (decision: 'quarantine' | 'restore') => void;
}): React.ReactElement {
  return (
    <div className="doc-row" style={{ flexWrap: 'wrap', gap: 6 }}>
      <span style={{ flex: 1, minWidth: 180 }}>
        <b>#{item.targetSeq}</b> <span className="ds-muted">· by {actorName(item.poster)}</span>
        {item.rejectionReason && <span style={{ flexBasis: '100%', color: 'var(--t2)' }}>“{item.rejectionReason}”</span>}
      </span>
      <Badge small tone={item.state === 'quarantined' ? 'danger' : item.state === 'restored' ? 'success' : 'neutral'}>
        {item.state}
      </Badge>
      <span className="ds-mono ds-muted">{tallyLabel(item)}</span>
      {!readOnly && (
        <>
          <Button variant="ghost" onClick={() => onVote('concur')} title="Vote this context is WRONG">
            ✕ wrong
          </Button>
          <Button variant="ghost" onClick={() => onVote('dissent')} title="Vote this context is VALID">
            ✓ valid
          </Button>
          <Button variant="ghost" onClick={() => onOverride('quarantine')} title="Human override: force quarantine">
            ⛔ override-hide
          </Button>
        </>
      )}
    </div>
  );
}

function PathRow({
  path,
  readOnly,
  onVote,
}: {
  path: PathConfidence;
  readOnly: boolean;
  onVote: (confidence: number) => void;
}): React.ReactElement {
  return (
    <div className="doc-row" style={{ flexWrap: 'wrap', gap: 6 }}>
      <span style={{ flex: 1, minWidth: 160 }}>
        {path.favored && <Badge small tone="accent">favored</Badge>} <b>{path.label}</b>
        <span style={{ flexBasis: '100%', color: 'var(--t2)' }}>{path.voters.length} voter(s)</span>
      </span>
      <span className="ds-mono" style={{ color: 'var(--ac)' }}>{Math.round(path.score * 100)}%</span>
      {!readOnly &&
        [0.25, 0.5, 0.75, 1].map((c) => (
          <Button key={c} variant="ghost" onClick={() => onVote(c)} title={`Set my confidence to ${Math.round(c * 100)}%`}>
            {Math.round(c * 100)}%
          </Button>
        ))}
    </div>
  );
}

/** `readOnly`: a viewer who may not write. Every flagged, quarantined and restored item and every path
 * still shows, with its tally, and none of the votes, restores or overrides. */
export function VettingPanel({
  slug,
  incident,
  readOnly = false,
}: {
  slug: string;
  incident: string;
  readOnly?: boolean;
}): React.ReactElement | null {
  const { vetting, paths, vote, restore, override, votePathConfidence } = useVetting(slug, incident);
  // Task #251: the header's "votes needed" badge scrolls this panel into view.
  const focus = useAttentionFocus('vetting');

  const flagged = vetting.items.filter((i) => i.state === 'flagged');
  const quarantined = vetting.items.filter((i) => i.state === 'quarantined');
  const restored = vetting.items.filter((i) => i.state === 'restored');

  if (vetting.items.length === 0 && paths.length === 0) return null;

  return (
    <div ref={focus.ref} className={focus.flash ? 'wr-attention-flash' : undefined}>
    <Card className="wr-vetting" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
      <SectionLabel>Context vetting</SectionLabel>

      {flagged.length > 0 && (
        <div>
          <div className="doc-section-title">Flagged · under review</div>
          <div className="doc-rows">
            {flagged.map((i) => (
              <FlaggedRow key={i.targetSeq} item={i} readOnly={readOnly} onVote={(s) => vote(i.targetSeq, s)} onOverride={(d) => override(i.targetSeq, d)} />
            ))}
          </div>
        </div>
      )}

      {quarantined.length > 0 && (
        <div>
          <div className="doc-section-title">Quarantined · hidden from the room &amp; the agents</div>
          <div className="doc-rows">
            {quarantined.map((i) => (
              <div key={i.targetSeq} className="doc-row" style={{ flexWrap: 'wrap', gap: 6 }}>
                <span style={{ flex: 1, minWidth: 180 }}>
                  <b>#{i.targetSeq}</b> <span className="ds-muted">· by {actorName(i.poster)}</span>
                  {i.rejectionReason && <span style={{ flexBasis: '100%', color: 'var(--t2)' }}>“{i.rejectionReason}”</span>}
                </span>
                <Badge small tone="danger">quarantined</Badge>
                <span className="ds-mono ds-muted">{tallyLabel(i)}</span>
                {!readOnly && (
                  <Button variant="ghost" onClick={() => restore(i.targetSeq, 'appealed')} title="Appeal: restore to the room + the agents">
                    ↺ restore
                  </Button>
                )}
              </div>
            ))}
          </div>
          <p className="ds-muted" style={{ fontSize: 12, marginTop: 4 }}>
            Hidden, never deleted — the timeline event is intact and reversible.
          </p>
        </div>
      )}

      {restored.length > 0 && (
        <div>
          <div className="doc-section-title">Restored</div>
          <div className="doc-rows">
            {restored.map((i) => (
              <div key={i.targetSeq} className="doc-row" style={{ gap: 6 }}>
                <span style={{ flex: 1 }}><b>#{i.targetSeq}</b> <span className="ds-muted">· by {actorName(i.poster)}</span></span>
                <Badge small tone="success">restored (contested)</Badge>
                {!readOnly && (
                  <Button variant="ghost" onClick={() => override(i.targetSeq, 'quarantine')} title="Human override: force quarantine">
                    ⛔ hide again
                  </Button>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {paths.length > 0 && (
        <div>
          <div className="doc-section-title">Investigation paths · room confidence</div>
          <div className="doc-rows">
            {paths.map((p) => (
              <PathRow key={p.pathId} path={p} readOnly={readOnly} onVote={(c) => votePathConfidence(p.pathId, p.label, c)} />
            ))}
          </div>
          <p className="ds-muted" style={{ fontSize: 12, marginTop: 4 }}>
            A steering signal only — a low-confidence path is never auto-quarantined.
          </p>
        </div>
      )}
    </Card>
    </div>
  );
}
