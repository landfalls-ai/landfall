// WikiRail: what stands beside a wiki page (feature 20261002-second-brain-vault,
// User Story 3). "Linked from" lists the pages that link here, each with the
// line that carries the link; "Links to" lists what this page links to; and
// the local graph draws both. The two lists come from the page itself, the
// graph from the tree's links, so the graph is there before the page arrives.
// Since specs/20261018-ui-overhaul (T073) the view shows it only while its
// "Links" toggle is on.
import React from 'react';
import type { VaultPage, VaultTree } from '../../../api';
import { SkeletonLines } from '../../org/apiErrors';
import { WikiLocalGraph } from './WikiLocalGraph';
import { contextLine } from './wikiMarkdown';
import { kindLabel, neighboursOf, type PageResolver } from './vaultModel';

export interface WikiRailProps {
  /** The id the view's "Links" toggle controls. */
  id?: string;
  tree: Pick<VaultTree, 'pages' | 'links'>;
  /** The path being shown (the page's own once it has loaded). */
  path: string;
  title: string;
  page?: VaultPage;
  isLoading?: boolean;
  resolve: PageResolver;
  hrefFor: (path: string) => string;
  onOpen: (path: string, event: React.MouseEvent) => void;
}

export function WikiRail({ id, tree, path, title, page, isLoading = false, resolve, hrefFor, onOpen }: WikiRailProps): React.ReactElement {
  const neighbours = neighboursOf(tree, path);
  const link = (target: { path: string; title: string }): React.ReactElement => {
    const known = resolve(target.path);
    return (
      <a className="sb-link" href={hrefFor(target.path)} data-wiki-path={target.path} onClick={(e) => onOpen(target.path, e)}>
        {target.title || known?.title || target.path}
      </a>
    );
  };
  return (
    <aside className="wk-rail" id={id} aria-label="Links of this page" data-testid="wiki-rail">
      <section className="wk-rail-section" aria-label="Linked from">
        <h3 className="sb-why-heading">Linked from</h3>
        {isLoading && !page ? (
          <SkeletonLines count={2} />
        ) : !page || page.backlinks.length === 0 ? (
          <p className="sb-note">No page links here yet.</p>
        ) : (
          <ul className="wk-rail-list">
            {page.backlinks.map((b, i) => {
              const context = contextLine(b.context ?? '', resolve);
              return (
                <li key={`${b.path}:${i}`}>
                  {link(b)}
                  {context && context !== b.title && <span className="wk-rail-context">{context}</span>}
                </li>
              );
            })}
          </ul>
        )}
      </section>
      <section className="wk-rail-section" aria-label="Links to">
        <h3 className="sb-why-heading">Links to</h3>
        {isLoading && !page ? (
          <SkeletonLines count={2} />
        ) : !page || page.outgoing.length === 0 ? (
          <p className="sb-note">This page links to no other page.</p>
        ) : (
          <ul className="wk-rail-list">
            {page.outgoing.map((o, i) => {
              const known = resolve(o.path);
              return (
                <li key={`${o.path}:${i}`}>
                  {link(o)}
                  {known && <span className="wk-rail-kind">{kindLabel(known.kind)}</span>}
                </li>
              );
            })}
          </ul>
        )}
      </section>
      <section className="wk-rail-section" aria-label="Local graph">
        <h3 className="sb-why-heading">Local graph</h3>
        <WikiLocalGraph title={title} neighbours={neighbours} hrefFor={hrefFor} onOpen={onOpen} />
      </section>
    </aside>
  );
}
