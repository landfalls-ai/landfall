// WikiTree: the vault's pages on the left of the Wiki view (feature
// 20261002-second-brain-vault, User Story 3). Top-level pages first (Start
// here, index, log, health, AGENTS), then the folders, each opening and
// closing, with a filter box and a count per folder. A lesson carries a small
// mark for its maturity. Pure: the view owns the state.
import React from 'react';
import type { VaultTreePage } from '../../../api';
import { MATURITY_LABEL, MATURITY_MEANING } from '../belief';
import type { Maturity } from '../../../api';
import { kindLabel, type WikiTreeModel } from './vaultModel';

const MATURITIES = new Set<string>(['seedling', 'growing', 'established', 'retired']);

/** The small mark beside a lesson: how far the brain trusts it. Nothing for a page that is not a lesson. */
export function MaturityMark({ maturity }: { maturity?: string }): React.ReactElement | null {
  if (!maturity || !MATURITIES.has(maturity)) return null;
  const m = maturity as Maturity;
  return <span className={`wk-mark wk-mark--${m}`} role="img" aria-label={MATURITY_LABEL[m]} title={`${MATURITY_LABEL[m]}. ${MATURITY_MEANING[m]}`} />;
}

export interface WikiTreeProps {
  model: WikiTreeModel;
  /** The page being shown. */
  currentPath: string | null;
  /** Folders that are open. While a filter is typed, every folder with a match is open. */
  openFolders: ReadonlySet<string>;
  onToggleFolder: (id: string) => void;
  filter: string;
  onFilter: (value: string) => void;
  hrefFor: (path: string) => string;
  onOpen: (path: string, event: React.MouseEvent) => void;
  /** The id the "Pages" button controls on a narrow screen. */
  id?: string;
  /** Shown on a narrow screen only when the drawer is open. */
  drawerOpen?: boolean;
}

function PageRow({ page, current, hrefFor, onOpen }: { page: VaultTreePage; current: boolean; hrefFor: WikiTreeProps['hrefFor']; onOpen: WikiTreeProps['onOpen'] }): React.ReactElement {
  return (
    <li>
      <a
        className={`wk-tree-page${current ? ' wk-tree-page--current' : ''}${page.maturity === 'retired' ? ' wk-tree-page--retired' : ''}`}
        href={hrefFor(page.path)}
        aria-current={current ? 'page' : undefined}
        title={page.summary ? `${page.title}. ${page.summary}` : page.title}
        data-wiki-path={page.path}
        onClick={(e) => onOpen(page.path, e)}
      >
        <span className="wk-tree-title">{page.title}</span>
        {page.kind === 'lesson' && <MaturityMark maturity={page.maturity} />}
      </a>
    </li>
  );
}

export function WikiTree({ model, currentPath, openFolders, onToggleFolder, filter, onFilter, hrefFor, onOpen, id, drawerOpen = false }: WikiTreeProps): React.ReactElement {
  const total = model.total;
  return (
    <nav className={`wk-tree${drawerOpen ? ' wk-tree--open' : ''}`} id={id} aria-label="Pages of the wiki" data-testid="wiki-tree">
      <input
        type="search"
        className="wk-tree-filter"
        placeholder="Filter pages"
        aria-label="Filter pages by title or path"
        value={filter}
        onChange={(e) => onFilter(e.target.value)}
      />
      {model.filtering && (
        <p className="wk-tree-count" role="status">
          {model.matches === 0 ? 'No page matches.' : `${model.matches} of ${total} ${total === 1 ? 'page' : 'pages'}`}
        </p>
      )}
      {model.top.length > 0 && (
        <ul className="wk-tree-list">
          {model.top.map((page) => (
            <PageRow key={page.path} page={page} current={page.path === currentPath} hrefFor={hrefFor} onOpen={onOpen} />
          ))}
        </ul>
      )}
      {model.folders.map((folder) => {
        const open = model.filtering || openFolders.has(folder.id);
        const listId = `${id ?? 'wk-tree'}-${folder.id.replace(/[^A-Za-z0-9_-]/g, '')}`;
        return (
          <div key={folder.id} className="wk-folder">
            {model.filtering ? (
              // While a filter is typed every folder with a match is open, so there is nothing to toggle.
              <div className="wk-folder-head wk-folder-head--fixed">
                <span className="wk-folder-name">{folder.label}</span>
                <span className="wk-folder-count">{folder.pages.length}</span>
              </div>
            ) : (
              <button type="button" className="wk-folder-head" aria-expanded={open} aria-controls={open ? listId : undefined} onClick={() => onToggleFolder(folder.id)}>
                <span className="wk-folder-caret" aria-hidden="true" />
                <span className="wk-folder-name">{folder.label}</span>
                <span className="wk-folder-count" aria-label={`${folder.pages.length} ${folder.pages.length === 1 ? 'page' : 'pages'}`}>
                  {folder.pages.length}
                </span>
              </button>
            )}
            {open &&
              (folder.pages.length === 0 ? (
                <p className="wk-tree-empty" id={listId}>
                  Nothing here yet.
                </p>
              ) : (
                <ul className="wk-tree-list wk-tree-list--nested" id={listId}>
                  {folder.pages.map((page) => (
                    <PageRow key={page.path} page={page} current={page.path === currentPath} hrefFor={hrefFor} onOpen={onOpen} />
                  ))}
                </ul>
              ))}
          </div>
        );
      })}
      {!model.filtering && total === 0 && <p className="wk-tree-empty">The wiki has no pages yet.</p>}
    </nav>
  );
}

/** A page's kind in words, for the line under its title. */
export function pageKindLine(page: Pick<VaultTreePage, 'kind' | 'path'>): string {
  return kindLabel(page.kind);
}
