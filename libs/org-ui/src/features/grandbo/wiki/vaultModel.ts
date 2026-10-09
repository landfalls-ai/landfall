// vaultModel.ts: what the Wiki view knows about the vault's tree, as pure
// functions (feature 20261002-second-brain-vault, User Story 3). No React, no
// DOM: which folder a page sits in, what a wiki link points at, who a page's
// neighbours are, what the quick switcher offers. Every rule a person can see
// is pinned by a unit test.
import type { VaultPageKind, VaultTree, VaultTreePage } from '../../../api';

/** What a file of the vault is, in words. */
export const KIND_LABEL: Record<VaultPageKind, string> = {
  start: 'Start page',
  schema: 'Schema',
  index: 'Index',
  log: 'Change log',
  health: 'Health report',
  lesson: 'Lesson',
  resource: 'Resource',
  incident: 'Incident',
  improvement: 'Improvement',
  note: 'Note',
  skill: 'Skill',
  view: 'Table view',
  canvas: 'Canvas',
  config: 'Settings file',
};

export function kindLabel(kind: string): string {
  return KIND_LABEL[kind as VaultPageKind] ?? 'Page';
}

/** Top-level pages lead the tree in this order: Start here, index, log, health, AGENTS. */
const TOP_ORDER: readonly string[] = ['start', 'index', 'log', 'health', 'schema'];

/** Folders in reading order. A folder this list does not know comes after them, by name. */
const FOLDER_ORDER: readonly string[] = ['lessons', 'resources', 'incidents', 'improvements', 'notes', 'views', 'maps', 'skills'];

/** The folders the learning pass fills. They are listed even when empty. */
const CORE_FOLDERS: readonly string[] = ['lessons', 'resources', 'incidents', 'improvements'];

const FOLDER_LABEL: Record<string, string> = {
  lessons: 'Lessons',
  resources: 'Resources',
  incidents: 'Incidents',
  improvements: 'Improvements',
  notes: 'Notes',
  views: 'Views',
  maps: 'Maps',
  skills: 'Skills',
  '.obsidian': 'Obsidian settings',
};

/**
 * The folder a page is listed under: the first segment of its path. The
 * contract's `folder` is used only for a path with no slash that still names
 * one. A skill three levels down (`skills/brain-query/SKILL.md`) is listed
 * under Skills.
 */
export function topFolder(page: Pick<VaultTreePage, 'path' | 'folder'>): string {
  const slash = page.path.indexOf('/');
  if (slash > 0) return page.path.slice(0, slash);
  return (page.folder ?? '').split('/')[0] ?? '';
}

export function folderLabel(folder: string): string {
  const known = FOLDER_LABEL[folder.toLowerCase()];
  if (known) return known;
  const bare = folder.replace(/^\.+/, '');
  return bare ? bare.charAt(0).toUpperCase() + bare.slice(1) : 'Other';
}

const byTitle = (a: VaultTreePage, b: VaultTreePage): number =>
  a.title.localeCompare(b.title, undefined, { numeric: true, sensitivity: 'base' }) || a.path.localeCompare(b.path);

export interface WikiFolder {
  id: string;
  label: string;
  /** The pages shown: all of them, or the ones the filter matches. */
  pages: VaultTreePage[];
  /** Every page in the folder, filter or not. */
  total: number;
}

export interface WikiTreeModel {
  top: VaultTreePage[];
  folders: WikiFolder[];
  /** How many pages the filter matches (every page when there is no filter). */
  matches: number;
  /** Every page of the vault, filter or not. */
  total: number;
  filtering: boolean;
}

export function matchesFilter(page: VaultTreePage, filter: string): boolean {
  const q = filter.trim().toLowerCase();
  if (!q) return true;
  return page.title.toLowerCase().includes(q) || page.path.toLowerCase().includes(q);
}

/** The tree as the left column draws it: top-level pages first, then folders, each sorted by title. */
export function buildWikiTree(pages: readonly VaultTreePage[], filter = ''): WikiTreeModel {
  const filtering = filter.trim().length > 0;
  const top: VaultTreePage[] = [];
  const folders = new Map<string, { all: number; shown: VaultTreePage[] }>();
  let matches = 0;
  for (const page of pages) {
    const folder = topFolder(page);
    const shown = matchesFilter(page, filter);
    if (shown) matches += 1;
    if (!folder) {
      if (shown) top.push(page);
      continue;
    }
    const bucket = folders.get(folder) ?? { all: 0, shown: [] };
    bucket.all += 1;
    if (shown) bucket.shown.push(page);
    folders.set(folder, bucket);
  }
  const topRank = (p: VaultTreePage): number => {
    const i = TOP_ORDER.indexOf(p.kind);
    return i === -1 ? TOP_ORDER.length : i;
  };
  top.sort((a, b) => topRank(a) - topRank(b) || byTitle(a, b));
  const folderRank = (id: string): number => {
    const i = FOLDER_ORDER.indexOf(id.toLowerCase());
    return i === -1 ? FOLDER_ORDER.length : i;
  };
  // A brain that has learned nothing yet still shows where its pages will be.
  if (!filtering) for (const id of CORE_FOLDERS) if (!folders.has(id)) folders.set(id, { all: 0, shown: [] });
  const list: WikiFolder[] = [...folders.entries()]
    .filter(([, bucket]) => !filtering || bucket.shown.length > 0)
    .sort(([a], [b]) => folderRank(a) - folderRank(b) || a.localeCompare(b))
    .map(([id, bucket]) => ({ id, label: folderLabel(id), pages: bucket.shown.sort(byTitle), total: bucket.all }));
  return { top, folders: list, matches, total: pages.length, filtering };
}

/** The page the Wiki view opens when the address names none: Start here, else the first page of the tree. */
export function homePath(pages: readonly VaultTreePage[]): string | null {
  const start = pages.find((p) => p.kind === 'start');
  if (start) return start.path;
  const model = buildWikiTree(pages);
  return model.top[0]?.path ?? model.folders[0]?.pages[0]?.path ?? null;
}

// ── Addresses and anchors ───────────────────────────────────────────────────

export interface PageAddress {
  path: string;
  /** A heading's text, or `^id` for a block. */
  fragment?: string;
}

/** `page=<path>#<fragment>`: a file name never holds `#`, so the first one ends the path. */
export function parsePageAddress(value: string | null | undefined): PageAddress {
  const raw = (value ?? '').trim();
  const hash = raw.indexOf('#');
  if (hash === -1) return { path: raw };
  const fragment = raw.slice(hash + 1).trim();
  return fragment ? { path: raw.slice(0, hash).trim(), fragment } : { path: raw.slice(0, hash).trim() };
}

export function pageAddress(path: string, fragment?: string): string {
  return fragment ? `${path}#${fragment}` : path;
}

const BLOCK_ID = /^[A-Za-z0-9][A-Za-z0-9-]{0,63}$/;

/** The element id a block target (`^ev-5`) gets on the page, or null for anything that is not a block id. */
export function blockAnchorId(blockId: string): string | null {
  const id = blockId.replace(/^\^/, '');
  return BLOCK_ID.test(id) ? `wk-b-${id}` : null;
}

/** The element id a heading gets on the page, from its text. */
export function headingAnchorId(text: string): string {
  const slug = text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80);
  return `wk-h-${slug || 'section'}`;
}

/** The element id an address fragment points at. */
export function fragmentAnchorId(fragment: string | undefined): string | null {
  if (!fragment) return null;
  return fragment.startsWith('^') ? blockAnchorId(fragment) : headingAnchorId(fragment);
}

// ── Wiki links ──────────────────────────────────────────────────────────────

export interface ParsedWikiLink {
  /** The page part as written; empty for a link inside the same page (`[[#Heading]]`). */
  target: string;
  fragment?: string;
  label?: string;
}

/** The inside of `[[...]]`: `path`, `path|label`, `path#Heading`, `path#^block`. A table cell writes the bar as `\|`. */
export function parseWikiLink(inner: string): ParsedWikiLink {
  const bar = inner.indexOf('|');
  let target = bar === -1 ? inner : inner.slice(0, bar);
  if (bar !== -1 && target.endsWith('\\')) target = target.slice(0, -1);
  const label = bar === -1 ? '' : inner.slice(bar + 1).trim();
  const hash = target.indexOf('#');
  const fragment = hash === -1 ? '' : target.slice(hash + 1).trim();
  const out: ParsedWikiLink = { target: (hash === -1 ? target : target.slice(0, hash)).trim() };
  if (fragment) out.fragment = fragment;
  if (label) out.label = label;
  return out;
}

const stripMd = (path: string): string => path.replace(/\.md$/i, '');
const baseName = (path: string): string => path.slice(path.lastIndexOf('/') + 1);

export type PageResolver = (target: string) => VaultTreePage | null;

/**
 * Finds the page a wiki link names. Links in the vault are full paths without
 * the extension (`[[lessons/A title]]`); a bare name (`[[Start here]]`) finds
 * the page by file name, the way Obsidian does. Nothing here asks the server:
 * a target that is not in the tree is missing.
 */
export function createResolver(pages: readonly VaultTreePage[]): PageResolver {
  const exact = new Map<string, VaultTreePage>();
  const loose = new Map<string, VaultTreePage>();
  const names = new Map<string, VaultTreePage>();
  for (const page of [...pages].sort((a, b) => a.path.localeCompare(b.path))) {
    exact.set(page.path, page);
    const key = stripMd(page.path).toLowerCase();
    if (!loose.has(key)) loose.set(key, page);
    if (!loose.has(page.path.toLowerCase())) loose.set(page.path.toLowerCase(), page);
    const name = stripMd(baseName(page.path)).toLowerCase();
    if (!names.has(name)) names.set(name, page);
  }
  return (target) => {
    const t = target.trim().replace(/^\/+/, '');
    if (!t) return null;
    const hit = exact.get(t) ?? exact.get(`${t}.md`) ?? loose.get(stripMd(t).toLowerCase()) ?? loose.get(t.toLowerCase());
    if (hit) return hit;
    return t.includes('/') ? null : (names.get(stripMd(t).toLowerCase()) ?? null);
  };
}

// ── Neighbours (the local graph) ────────────────────────────────────────────

export type GraphKind = 'lesson' | 'resource' | 'incident' | 'improvement' | 'other';

export const GRAPH_KIND_ORDER: readonly GraphKind[] = ['lesson', 'resource', 'incident', 'improvement', 'other'];

export const GRAPH_KIND_LABEL: Record<GraphKind, string> = {
  lesson: 'Lesson',
  resource: 'Resource',
  incident: 'Incident',
  improvement: 'Improvement',
  other: 'Other page',
};

export function graphKind(kind: string): GraphKind {
  return kind === 'lesson' || kind === 'resource' || kind === 'incident' || kind === 'improvement' ? kind : 'other';
}

export interface WikiNeighbour {
  page: VaultTreePage;
  /** `out`: this page links to it. `in`: it links here. `both`: each links to the other. */
  direction: 'out' | 'in' | 'both';
}

/** A page's direct neighbours from the tree's links, grouped by kind and then by title. */
export function neighboursOf(tree: Pick<VaultTree, 'pages' | 'links'>, path: string): WikiNeighbour[] {
  const byPath = new Map(tree.pages.map((p) => [p.path, p]));
  const found = new Map<string, WikiNeighbour>();
  const note = (other: string, direction: 'out' | 'in'): void => {
    if (other === path) return;
    const page = byPath.get(other);
    if (!page) return;
    const seen = found.get(other);
    if (!seen) found.set(other, { page, direction });
    else if (seen.direction !== direction) seen.direction = 'both';
  };
  for (const link of tree.links) {
    if (link.from === path) note(link.to, 'out');
    if (link.to === path) note(link.from, 'in');
  }
  const rank = (n: WikiNeighbour): number => GRAPH_KIND_ORDER.indexOf(graphKind(n.page.kind));
  return [...found.values()].sort((a, b) => rank(a) - rank(b) || byTitle(a.page, b.page));
}

export const DIRECTION_WORDS: Record<WikiNeighbour['direction'], string> = {
  out: 'This page links to it.',
  in: 'It links to this page.',
  both: 'Each links to the other.',
};

// ── The quick switcher ──────────────────────────────────────────────────────

/** The lessons that changed most recently: the order the change log links to them, else by title. */
export function recentLessons(tree: Pick<VaultTree, 'pages' | 'links'>, limit = 6): VaultTreePage[] {
  const lessons = tree.pages.filter((p) => p.kind === 'lesson');
  const log = tree.pages.find((p) => p.kind === 'log');
  const byPath = new Map(lessons.map((p) => [p.path, p]));
  const out: VaultTreePage[] = [];
  if (log) {
    for (const link of tree.links) {
      if (link.from !== log.path) continue;
      const page = byPath.get(link.to);
      if (page && !out.includes(page)) out.push(page);
      if (out.length >= limit) return out;
    }
  }
  if (out.length > 0) return out;
  return [...lessons].sort(byTitle).slice(0, limit);
}

/**
 * What the quick switcher lists. With nothing typed: Start here, the index,
 * the health report and the lessons that changed most recently. With a query:
 * pages whose title or path holds every word, a title that starts with the
 * query first.
 */
export function switcherResults(tree: Pick<VaultTree, 'pages' | 'links'>, query: string, limit = 12): VaultTreePage[] {
  const q = query.trim().toLowerCase();
  if (!q) {
    const lead = (['start', 'index', 'health'] as const).map((kind) => tree.pages.find((p) => p.kind === kind)).filter((p): p is VaultTreePage => !!p);
    return [...lead, ...recentLessons(tree, Math.max(0, limit - lead.length))];
  }
  const words = q.split(/\s+/);
  const score = (page: VaultTreePage): number => {
    const title = page.title.toLowerCase();
    const path = page.path.toLowerCase();
    if (!words.every((w) => title.includes(w) || path.includes(w))) return -1;
    if (title === q) return 0;
    if (title.startsWith(q)) return 1;
    if (title.split(/[^\p{L}\p{N}]+/u).some((part) => part.startsWith(words[0]!))) return 2;
    if (title.includes(q)) return 3;
    return words.every((w) => title.includes(w)) ? 4 : 5;
  };
  return tree.pages
    .map((page) => ({ page, s: score(page) }))
    .filter((r) => r.s >= 0)
    .sort((a, b) => a.s - b.s || byTitle(a.page, b.page))
    .slice(0, limit)
    .map((r) => r.page);
}

/** Arrow keys in a list of `count` rows, wrapping at both ends. */
export function moveActive(key: string, active: number, count: number): number {
  if (count <= 0) return 0;
  if (key === 'ArrowDown') return (active + 1) % count;
  if (key === 'ArrowUp') return (active - 1 + count) % count;
  if (key === 'Home') return 0;
  if (key === 'End') return count - 1;
  return Math.min(active, count - 1);
}

// ── Finding a page from another view ────────────────────────────────────────

/**
 * What another view asks the Wiki view to open, when it knows a thing and not
 * its page: a lesson by its memory entry (`entry=<id>`) or an incident by its
 * id (`incident=<id>`). Never a title: two lessons can share one (a retired
 * lesson and the one that was learned again), and a title would open the
 * wrong page.
 */
export interface WikiSeek {
  kind: 'entry' | 'incident';
  id: string;
}

/** The request in the address, if it carries one. `entry` wins when both are there. */
export function seekFromQuery(read: (key: string) => string | undefined): WikiSeek | null {
  const entry = (read('entry') ?? '').trim();
  if (entry) return { kind: 'entry', id: entry };
  const incident = (read('incident') ?? '').trim();
  return incident ? { kind: 'incident', id: incident } : null;
}

/** A thought's wiki page: the lesson row that carries its entry id. */
export function lessonPageFor(pages: readonly VaultTreePage[], entryId: string | null | undefined): VaultTreePage | null {
  if (!entryId) return null;
  return pages.find((p) => p.kind === 'lesson' && p.entryId === entryId) ?? null;
}

/** An incident's wiki page: the incident row that carries its id. Null when the incident has no page (no learning review yet). */
export function incidentPageFor(pages: readonly VaultTreePage[], incidentId: string | null | undefined): VaultTreePage | null {
  if (!incidentId) return null;
  return pages.find((p) => p.kind === 'incident' && p.incidentId === incidentId) ?? null;
}

/** The page a request names, in a tree that has been read. Null when the wiki has no page for it. */
export function pageForSeek(pages: readonly VaultTreePage[], seek: WikiSeek): VaultTreePage | null {
  return seek.kind === 'entry' ? lessonPageFor(pages, seek.id) : incidentPageFor(pages, seek.id);
}
