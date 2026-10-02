// WikiSwitcher: the quick switcher (feature 20261002-second-brain-vault, User
// Story 3). Ctrl or Cmd K in the Wiki view opens a small palette: type part of
// a title or a path, move with the arrow keys, Enter opens the page, Escape
// closes. With nothing typed it offers Start here, the index, the health
// report and the lessons that changed most recently.
//
// WHAT is listed comes from `switcherResults` (pure, tested). `SwitcherList`
// is pure too, for the string-rendered tests; the dialog around it holds the
// query and the active row.
import React, { useId, useMemo, useState } from 'react';
import type { VaultTree, VaultTreePage } from '../../../api';
import { Dialog } from './Dialog';
import { MaturityMark } from './WikiTree';
import { kindLabel, moveActive, switcherResults } from './vaultModel';

export interface SwitcherListProps {
  results: readonly VaultTreePage[];
  active: number;
  query: string;
  listId: string;
  onHover?: (index: number) => void;
  onPick?: (page: VaultTreePage) => void;
}

export const optionId = (listId: string, index: number): string => `${listId}-o${index}`;

export function SwitcherList({ results, active, query, listId, onHover, onPick }: SwitcherListProps): React.ReactElement {
  if (results.length === 0) {
    return (
      <p className="wk-switcher-none" role="status">
        {query.trim() ? 'No page matches. Try part of a title or a folder name.' : 'The wiki has no pages yet.'}
      </p>
    );
  }
  return (
    <>
      {!query.trim() && <p className="wk-switcher-hint">Where to start, and the lessons that changed most recently</p>}
      <ul className="wk-switcher-list" role="listbox" id={listId} aria-label="Pages">
        {results.map((page, i) => (
          <li
            key={page.path}
            id={optionId(listId, i)}
            role="option"
            aria-selected={i === active}
            className={`wk-switcher-row${i === active ? ' wk-switcher-row--active' : ''}`}
            data-wiki-path={page.path}
            onMouseMove={() => onHover?.(i)}
            // Mouse down, so the input keeps the focus and the row opens on the first press.
            onMouseDown={(e) => {
              e.preventDefault();
              onPick?.(page);
            }}
          >
            <span className="wk-switcher-title">
              {page.title}
              {page.kind === 'lesson' && <MaturityMark maturity={page.maturity} />}
            </span>
            <span className="wk-switcher-meta">
              <span className="wk-switcher-path">{page.path}</span>
              <span>{kindLabel(page.kind)}</span>
            </span>
          </li>
        ))}
      </ul>
    </>
  );
}

export interface WikiSwitcherProps {
  tree: Pick<VaultTree, 'pages' | 'links'>;
  onOpen: (path: string) => void;
  onClose: () => void;
  /** For tests. */
  initialQuery?: string;
}

export function WikiSwitcher({ tree, onOpen, onClose, initialQuery = '' }: WikiSwitcherProps): React.ReactElement {
  const [query, setQuery] = useState(initialQuery);
  const [active, setActive] = useState(0);
  const uid = useId().replace(/[^a-zA-Z0-9_-]/g, '');
  const titleId = `wk-switcher-title-${uid}`;
  const listId = `wk-switcher-list-${uid}`;
  const results = useMemo(() => switcherResults(tree, query), [tree, query]);
  const current = Math.min(active, Math.max(0, results.length - 1));

  const pick = (page: VaultTreePage | undefined): void => {
    if (!page) return;
    onOpen(page.path);
    onClose();
  };

  const onKeyDown = (e: React.KeyboardEvent<HTMLInputElement>): void => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      const next = moveActive(e.key, current, results.length);
      setActive(next);
      // Keep the active row in sight in a long list.
      document.getElementById(optionId(listId, next))?.scrollIntoView?.({ block: 'nearest' });
    } else if (e.key === 'Enter') {
      e.preventDefault();
      pick(results[current]);
    } else if (e.key === 'Tab') {
      // One control in the palette: Tab stays on it.
      e.preventDefault();
    }
  };

  return (
    <Dialog labelledBy={titleId} onClose={onClose} className="wk-switcher" overlayClassName="wk-switcher-overlay">
      <h2 className="wk-switcher-heading" id={titleId}>
        Find a page
      </h2>
      <input
        type="text"
        className="wk-switcher-input"
        data-autofocus
        data-testid="wiki-switcher-input"
        role="combobox"
        aria-expanded={results.length > 0}
        aria-controls={listId}
        aria-activedescendant={results.length > 0 ? optionId(listId, current) : undefined}
        aria-autocomplete="list"
        aria-labelledby={titleId}
        placeholder="Type part of a title or a path"
        autoComplete="off"
        spellCheck={false}
        value={query}
        onChange={(e) => {
          setQuery(e.target.value);
          setActive(0);
        }}
        onKeyDown={onKeyDown}
      />
      <SwitcherList results={results} active={current} query={query} listId={listId} onHover={setActive} onPick={pick} />
      <p className="wk-switcher-keys" aria-hidden="true">
        Arrow keys to move. Enter to open. Escape to close.
      </p>
    </Dialog>
  );
}
