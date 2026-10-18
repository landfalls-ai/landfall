// WikiTree: the vault's pages on the left of the Wiki view (feature
// 20261002-second-brain-vault, User Story 3). Top-level pages first (Start
// here, index, log, health, AGENTS), then the folders, each opening and
// closing, with a count per folder. A lesson carries a small mark for its
// maturity. Pure: the view owns the state.
//
// specs/20261018-ui-overhaul (T073): no filter box (the view's "Find a page" is
// the one search) and every title stays on one line, the whole title in a tooltip.
import React from 'react';
import { Tooltip } from '@landfall/warroom-ui';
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
  /** Folders that are open. */
  openFolders: ReadonlySet<string>;
  onToggleFolder: (id: string) => void;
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
      <Tooltip content={page.title} side="right">
        <a
          className={`wk-tree-page${current ? ' wk-tree-page--current' : ''}${page.maturity === 'retired' ? ' wk-tree-page--retired' : ''}`}
          href={hrefFor(page.path)}
          aria-current={current ? 'page' : undefined}
          data-wiki-path={page.path}
          onClick={(e) => onOpen(page.path, e)}
        >
          <span className="wk-tree-title">{page.title}</span>
          {page.kind === 'lesson' && <MaturityMark maturity={page.maturity} />}
        </a>
      </Tooltip>
    </li>
  );
}

export function WikiTree({ model, currentPath, openFolders, onToggleFolder, hrefFor, onOpen, id, drawerOpen = false }: WikiTreeProps): React.ReactElement {
  const total = model.total;
  return (
    <nav className={`wk-tree${drawerOpen ? ' wk-tree--open' : ''}`} id={id} aria-label="Pages of the wiki" data-testid="wiki-tree">
      {model.top.length > 0 && (
        <ul className="wk-tree-list">
          {model.top.map((page) => (
            <PageRow key={page.path} page={page} current={page.path === currentPath} hrefFor={hrefFor} onOpen={onOpen} />
          ))}
        </ul>
      )}
      {model.folders.map((folder) => {
        const open = openFolders.has(folder.id);
        const listId = `${id ?? 'wk-tree'}-${folder.id.replace(/[^A-Za-z0-9_-]/g, '')}`;
        return (
          <div key={folder.id} className="wk-folder">
            <button type="button" className="wk-folder-head" aria-expanded={open} aria-controls={open ? listId : undefined} onClick={() => onToggleFolder(folder.id)}>
              <span className="wk-folder-caret" aria-hidden="true" />
              <span className="wk-folder-name">{folder.label}</span>
              <span className="wk-folder-count" aria-label={`${folder.pages.length} ${folder.pages.length === 1 ? 'page' : 'pages'}`}>
                {folder.pages.length}
              </span>
            </button>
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
      {total === 0 && <p className="wk-tree-empty">The wiki has no pages yet.</p>}
    </nav>
  );
}

/** A page's kind in words, for the line under its title. */
export function pageKindLine(page: Pick<VaultTreePage, 'kind' | 'path'>): string {
  return kindLabel(page.kind);
}
