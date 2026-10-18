// Ledger.tsx — the Context tab's timeline (spec 20260929-201526, FR-001 to
// FR-008, FR-027): one row per item, oldest first, each opening in place;
// stages as dividers; pins and withdrawals as thin lines; quiet stretches
// marked. Rows are memoised so a room with fifty items stays quick.
import React from 'react';

import { Actor } from './ActorMark';
import { hhmm, type ItemView } from './itemView';
import { ledgerKey } from './keyboard';
import type { LedgerLine } from './ledger';
import { StateShape, VoteTrail } from './marks';

/**
 * The time column's header (T045, review of phase 2): the zone is words on the page, not a tooltip a
 * keyboard or a phone cannot reach. It replaced the counts line's "times in UTC".
 */
export const TIME_COLUMN_HEADER = 'Time (UTC)';

/** One time in the ledger's time column (the row's own accessible name also says UTC). */
function Time({ at }: { at: string }): React.ReactElement {
  return <span className="gov-time">{hhmm(at)}</span>;
}

interface RowProps {
  itemKey: string;
  at: string;
  statement: string;
  isProposal: boolean;
  view: ItemView;
  open: boolean;
  selected: boolean;
  onToggle: (key: string) => void;
  panel: React.ReactNode;
}

const LedgerRow = React.memo(function LedgerRow({ itemKey, at, statement, isProposal, view, open, selected, onToggle, panel }: RowProps): React.ReactElement {
  const out = view.state === 'out' || view.state === 'not';
  return (
    <li className={`gov-line${selected ? ' gov-line--selected' : ''}`} data-item={itemKey} data-state={view.state}>
      <button
        type="button"
        className={`gov-row${out ? ' gov-row--out' : ''}`}
        data-row-key={itemKey}
        aria-expanded={open}
        aria-label={`${view.word}: ${statement}. ${view.summary} Proposed at ${hhmm(at)} UTC.`}
        onClick={() => onToggle(itemKey)}
      >
        <Time at={at} />
        <StateShape state={view.state} />
        <span className="gov-row-main">
          <span className="gov-chev" aria-hidden="true">
            ›
          </span>
          <span className="gov-row-text" title={statement}>
            {statement}
          </span>
          {isProposal && <span className="gov-tag">proposal</span>}
        </span>
        <VoteTrail view={view} />
      </button>
      {open && <div className="gov-open">{panel}</div>}
    </li>
  );
});

export interface LedgerProps {
  lines: readonly LedgerLine[];
  views: ReadonlyMap<string, ItemView>;
  open: ReadonlySet<string>;
  selectedKey?: string;
  onToggle: (key: string) => void;
  onToggleAll: () => void;
  renderPanel: (key: string) => React.ReactNode;
  /** Scroll to and focus this row when it (or `scrollNonce`) changes. */
  scrollKey?: string;
  scrollNonce?: number;
  emptyText?: string;
}

export function Ledger({ lines, views, open, selectedKey, onToggle, onToggleAll, renderPanel, scrollKey, scrollNonce, emptyText }: LedgerProps): React.ReactElement {
  const ref = React.useRef<HTMLOListElement>(null);
  const itemKeys = React.useMemo(() => lines.filter((l) => l.kind === 'item').map((l) => l.key), [lines]);

  React.useEffect(() => {
    if (!scrollKey || !ref.current) return;
    const btn = ref.current.querySelector<HTMLButtonElement>(`[data-row-key="${CSS.escape(scrollKey)}"]`);
    if (!btn) return;
    btn.scrollIntoView?.({ block: 'center', behavior: 'smooth' });
    btn.focus({ preventScroll: true });
  }, [scrollKey, scrollNonce]);

  const onKeyDown = (e: React.KeyboardEvent<HTMLOListElement>): void => {
    const focused = (document.activeElement as HTMLElement | null)?.getAttribute?.('data-row-key') ?? null;
    const action = ledgerKey({ key: e.key, altKey: e.altKey, ctrlKey: e.ctrlKey, metaKey: e.metaKey, target: e.target as HTMLElement }, itemKeys, focused);
    if (action.kind === 'none') return;
    e.preventDefault();
    if (action.kind === 'toggle-all') {
      onToggleAll();
      return;
    }
    ref.current?.querySelector<HTMLButtonElement>(`[data-row-key="${CSS.escape(action.key)}"]`)?.focus();
  };

  if (lines.length === 0) {
    return (
      <p className="gov-empty" data-testid="context-timeline-empty">
        {emptyText ?? 'Nothing has been proposed to the shared context yet. Use “+ Propose”, or an agent in the room will propose what it finds.'}
      </p>
    );
  }

  return (
    <>
      <div className="gov-ledger-head" data-testid="context-timeline-head">
        {TIME_COLUMN_HEADER}
      </div>
      <ol className="gov-ledger" data-testid="context-timeline" ref={ref} onKeyDown={onKeyDown} aria-label="Shared context, oldest first">
        {lines.map((l) => {
          switch (l.kind) {
            case 'item': {
              const view = views.get(l.key)!;
              const isOpen = open.has(l.key);
              return (
                <LedgerRow
                  key={l.key}
                  itemKey={l.key}
                  at={l.at}
                  statement={l.item.statement}
                  isProposal={l.item.kind === 'proposal'}
                  view={view}
                  open={isOpen}
                  selected={selectedKey === l.key}
                  onToggle={onToggle}
                  panel={isOpen ? renderPanel(l.key) : null}
                />
              );
            }
            case 'divider':
              return (
                <li key={l.key} className="gov-line gov-line--divider" data-line="divider">
                  <div className="gov-divider">
                    <span>{l.label}</span>
                    <Time at={l.at} />
                  </div>
                </li>
              );
            case 'pin':
              return (
                <li key={l.key} className="gov-line gov-line--thin" data-line="pin">
                  <div className="gov-thin">
                    <Time at={l.at} />
                    <span className="gov-mark gov-mark--pin" aria-hidden="true" />
                    <span className="gov-thin-text">{l.label}</span>
                  </div>
                </li>
              );
            case 'withdrawn':
              return (
                <li key={l.key} className="gov-line gov-line--thin" data-line="withdrawn">
                  <div className="gov-thin">
                    <Time at={l.at} />
                    <span className="gov-mark gov-mark--small" aria-hidden="true" />
                    <span className="gov-thin-text">
                      <Actor actor={l.by} small /> withdrew a finding. Its text is not kept.
                    </span>
                  </div>
                </li>
              );
            case 'quiet':
              return (
                <li key={l.key} className="gov-line gov-line--quiet" data-line="quiet" aria-hidden="true">
                  <div className="gov-quiet">
                    <span />
                    <span className="gov-quiet-rail" />
                    <span>{l.minutes} min quiet</span>
                  </div>
                </li>
              );
            default:
              return null;
          }
        })}
      </ol>
    </>
  );
}
