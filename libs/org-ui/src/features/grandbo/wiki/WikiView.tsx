// WikiView: the Company second brain read as a wiki (feature
// 20261002-second-brain-vault, User Story 3, FR-016 to FR-018).
//
// The same vault a person downloads for Obsidian and a connected assistant
// reads page by page, shown here: the pages on the left, one page in the
// middle with its properties and its text, and on the right what links here,
// what this page links to and a small graph of its neighbours. Ctrl or Cmd K
// finds a page by name.
//
// The page being shown is page state kept through the host's query seam
// (`view=wiki&page=<path>#<heading or ^block>`), like the view and the open
// thought, so a page can be linked to. Links inside the view change that state
// in place; nothing reloads.
//
// Another view that knows a lesson or an incident, and not its page, asks by
// id (`view=wiki&entry=<id>`, `view=wiki&incident=<id>`). The tree this view
// reads anyway says which page that is, so the asking view never has to read
// the tree itself, and the address becomes the page's own once it is found.
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Button } from '@landfall/warroom-ui';
import { getVaultPage, getVaultTree, VaultPageNotFoundError, type VaultTree } from '../../../api';
import { href, orgHost } from '../../../host';
import { ApiErrorNotice, SkeletonLines } from '../../org/apiErrors';
import { friendlyDate, withQuery } from '../belief';
import { WikiPageView } from './WikiPageView';
import { WikiRail } from './WikiRail';
import { WikiSwitcher } from './WikiSwitcher';
import { WikiTree } from './WikiTree';
import { buildWikiTree, createResolver, fragmentAnchorId, homePath, pageAddress, pageForSeek, parsePageAddress, seekFromQuery, topFolder, type PageAddress, type WikiSeek } from './vaultModel';
import './wiki.css';

/** The tree is read by the Wiki view and by the links into it from the other views: one cache entry. */
export const vaultTreeKey = (slug: string): readonly unknown[] => ['vault-tree', slug];

/** The in-app address of a wiki page. */
export function wikiHref(slug: string, path: string, fragment?: string): string {
  return withQuery(href.grandbo(slug), { view: 'wiki', page: pageAddress(path, fragment) });
}


/** A click the browser should handle itself: a new tab, a new window, a download. */
const isModified = (e: React.MouseEvent): boolean => e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0;

const shortcutLabel = (): string => (typeof navigator !== 'undefined' && /Mac|iPhone|iPad/i.test(navigator.platform ?? '') ? 'Cmd K' : 'Ctrl K');

const EMPTY_TREE: Pick<VaultTree, 'pages' | 'links'> = { pages: [], links: [] };

export interface WikiViewProps {
  slug: string;
  /** Opens the why panel of a lesson's thought, in the List view. */
  onOpenWhy?: (entryId: string) => void;
  /** Switches to the Architecture view. */
  onOpenArchitecture?: () => void;
  /** For tests: start with the quick switcher open. */
  initialSwitcher?: boolean;
}

export function WikiView({ slug, onOpenWhy, onOpenArchitecture, initialSwitcher = false }: WikiViewProps): React.ReactElement {
  const [address, setAddress] = useState<PageAddress>(() => parsePageAddress(orgHost().readQuery('page')));
  /** A lesson or an incident another view asked for by id: opened as soon as the tree says which page it is. A page in the address wins. */
  const [seek, setSeek] = useState<WikiSeek | null>(() => (address.path ? null : seekFromQuery((key) => orgHost().readQuery(key))));
  const [trail, setTrail] = useState<PageAddress[]>([]);
  const [filter, setFilter] = useState('');
  const [openFolders, setOpenFolders] = useState<Set<string>>(() => new Set(['lessons', topFolder({ path: address.path, folder: '' })].filter(Boolean)));
  const [drawer, setDrawer] = useState(false);
  const [switcher, setSwitcher] = useState(initialSwitcher);
  /** Counts navigations inside the view, so landing on a page can move the focus and the scroll. */
  const [landed, setLanded] = useState(0);
  const root = useRef<HTMLDivElement>(null);
  const treeId = `wk-tree-${React.useId().replace(/[^a-zA-Z0-9_-]/g, '')}`;

  const treeQuery = useQuery({ queryKey: vaultTreeKey(slug), queryFn: () => getVaultTree(slug) });
  const tree = treeQuery.data;
  const pages = tree?.pages ?? EMPTY_TREE.pages;
  const sought = seek && tree ? pageForSeek(pages, seek) : null;
  /** The tree is here and holds no page for what was asked: said so in the page, never answered with another page. */
  const missing = seek && tree && !sought ? seek.kind : undefined;
  // What was asked for by id is shown as soon as it is found; while it is
  // being looked for, no other page is fetched in its place.
  const path = address.path || (seek ? (sought?.path ?? '') : tree ? (homePath(pages) ?? '') : '');

  const pageQuery = useQuery({
    queryKey: ['vault-page', slug, path],
    queryFn: () => getVaultPage(slug, path),
    enabled: path.length > 0,
    // A page that is not there will not appear on a second ask.
    retry: (count, err) => !(err instanceof VaultPageNotFoundError) && count < 1,
  });
  const page = pageQuery.data;
  const shownPath = page?.path ?? path;

  const resolve = useMemo(() => createResolver(pages), [pages]);
  const model = useMemo(() => buildWikiTree(pages, filter), [pages, filter]);
  const known = resolve(shownPath);
  const title = page?.title ?? known?.title ?? '';

  const go = useCallback(
    (next: PageAddress, remember = true): void => {
      if (remember && path) setTrail((t) => [...t, address.path ? address : { path }].slice(-50));
      setAddress(next);
      setSeek(null);
      orgHost().writeQuery({ page: pageAddress(next.path, next.fragment), entry: undefined, incident: undefined });
      const folder = topFolder({ path: next.path, folder: '' });
      if (folder) setOpenFolders((open) => (open.has(folder) ? open : new Set(open).add(folder)));
      setDrawer(false);
      setLanded((n) => n + 1);
    },
    [address, path],
  );

  const hrefFor = useCallback((p: string, fragment?: string): string => wikiHref(slug, p, fragment), [slug]);
  const onOpen = useCallback(
    (p: string, fragment: string | undefined, event: React.MouseEvent): void => {
      if (isModified(event)) return;
      event.preventDefault();
      go(fragment ? { path: p, fragment } : { path: p });
    },
    [go],
  );
  const onOpenPlain = useCallback((p: string, event: React.MouseEvent): void => onOpen(p, undefined, event), [onOpen]);

  const back = (): void => {
    const previous = trail[trail.length - 1];
    if (!previous) return;
    setTrail((t) => t.slice(0, -1));
    go(previous, false);
  };

  // What another view asked for by id was found: the address becomes the
  // page's own, so it can be copied and so Back has somewhere to return to.
  // When the wiki has no page for it, the request stays in the address and the
  // page says so (`missing`), until the person opens something else.
  const soughtPath = sought?.path;
  useEffect(() => {
    if (soughtPath) go({ path: soughtPath }, false);
  }, [soughtPath, go]);

  // An earlier title answered with the page it became: the address follows.
  useEffect(() => {
    if (page && address.path && page.path !== address.path) orgHost().writeQuery({ page: pageAddress(page.path, address.fragment) });
  }, [page, address]);

  // Landing: a heading or block the address names is scrolled to; a page
  // opened from inside the view starts at its title, which takes the focus.
  const fragment = address.fragment;
  const loadedPath = page?.path;
  useEffect(() => {
    if (!loadedPath) return;
    const calm = typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const anchor = fragmentAnchorId(fragment);
    const target = anchor ? document.getElementById(anchor) : null;
    if (target) {
      target.scrollIntoView({ block: 'center', behavior: calm ? 'auto' : 'smooth' });
      return;
    }
    if (landed === 0) return;
    const heading = root.current?.querySelector<HTMLElement>('.wk-title');
    if (!heading) return;
    // Above the window, or under a bar that stays at its top.
    if (heading.getBoundingClientRect().top < 72) heading.scrollIntoView({ block: 'start', behavior: 'auto' });
    heading.focus({ preventScroll: true });
  }, [loadedPath, fragment, landed]);

  // Ctrl or Cmd K, while the keyboard is in the Wiki view or nowhere in particular.
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.key.toLowerCase() !== 'k' || !(e.metaKey || e.ctrlKey) || e.altKey || e.shiftKey) return;
      const active = document.activeElement;
      const here = !active || active === document.body || (root.current?.contains(active) ?? false);
      if (!here) return;
      e.preventDefault();
      setSwitcher(true);
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, []);

  if (treeQuery.error && !tree) {
    return (
      <div className="wk" data-testid="wiki-view" data-state="failed">
        <ApiErrorNotice error={treeQuery.error} fallback="Could not load the wiki." what="the wiki" />
      </div>
    );
  }

  const generated = friendlyDate(tree?.generatedAt);

  return (
    <>
      <div className="wk" ref={root} data-testid="wiki-view">
        <div className="wk-bar">
          <button type="button" className="sb-chip wk-pages-toggle" aria-expanded={drawer} aria-controls={treeId} onClick={() => setDrawer((open) => !open)}>
            Pages
            {tree && <span className="sb-chip-count">{pages.length}</span>}
          </button>
          {trail.length > 0 && (
            <Button small variant="ghost" onClick={back} title="Go back to the page you came from">
              Back
            </Button>
          )}
          <button type="button" className="wk-find" onClick={() => setSwitcher(true)} disabled={!tree} aria-keyshortcuts="Control+K Meta+K">
            Find a page
            <kbd>{shortcutLabel()}</kbd>
          </button>
          {generated && <span className="wk-generated">The wiki is written by the learning pass. This copy is from {generated}.</span>}
        </div>

        <div className="wk-cols">
          {treeQuery.isLoading ? (
            <div className="wk-tree" aria-busy="true">
              <SkeletonLines count={8} />
            </div>
          ) : (
            <WikiTree
              id={treeId}
              model={model}
              currentPath={shownPath || null}
              openFolders={openFolders}
              onToggleFolder={(id) =>
                setOpenFolders((open) => {
                  const next = new Set(open);
                  if (next.has(id)) next.delete(id);
                  else next.add(id);
                  return next;
                })
              }
              filter={filter}
              onFilter={setFilter}
              hrefFor={hrefFor}
              onOpen={onOpenPlain}
              drawerOpen={drawer}
            />
          )}

          <div className="wk-main">
            <WikiPageView
              slug={slug}
              path={path}
              fragment={address.fragment}
              // The page waits for the tree: until it is here no link can be told from a missing one.
              page={treeQuery.isLoading ? undefined : page}
              isLoading={treeQuery.isLoading || pageQuery.isLoading}
              error={pageQuery.error}
              missing={missing}
              ctx={{ resolve, hrefFor, onOpen }}
              onOpenWhy={onOpenWhy}
              onOpenArchitecture={onOpenArchitecture}
            />
          </div>

          <WikiRail
            tree={tree ?? EMPTY_TREE}
            path={shownPath}
            title={title}
            page={page}
            isLoading={treeQuery.isLoading || pageQuery.isLoading}
            resolve={resolve}
            hrefFor={hrefFor}
            onOpen={onOpenPlain}
          />
        </div>
      </div>
      {/* Outside the view's box: that box is a size container, which in some
          browsers also contains fixed positioning, and the palette covers the window. */}
      {switcher && tree && <WikiSwitcher tree={tree} onOpen={(p) => go({ path: p })} onClose={() => setSwitcher(false)} />}
    </>
  );
}
