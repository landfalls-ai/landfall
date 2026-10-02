// links.ts: wiki links, read back out of the rendered files.
//
// Everything here works on `VaultFile[]` alone, so the archive, the connector
// and the Wiki view answer "what links where" from the same bytes a person
// downloads (contracts/vault.md: three surfaces, one rendering).
import { parseFrontmatter } from './frontmatter';
import { sanitizeFileName } from './names';
import type { VaultChange, VaultFile, WikiLink } from './types';

const WIKI_LINK = /(?<!\\)\[\[([^[\]|#\n]*)(?:#([^[\]|\n]*))?(?:\|([^[\]\n]*))?\]\]/g;

export function isMarkdown(path: string): boolean {
  return path.endsWith('.md');
}

/** The lines of a page with code taken out: fenced blocks dropped, inline code blanked. */
function linkableLines(content: string): string[] {
  const out: string[] = [];
  let fence: string | null = null;
  for (const line of content.split('\n')) {
    const marker = /^\s*(`{3,}|~{3,})/.exec(line);
    if (fence) {
      if (marker && marker[1][0] === fence[0] && marker[1].length >= fence.length) fence = null;
      continue;
    }
    if (marker) {
      fence = marker[1];
      continue;
    }
    out.push(line.replace(/`[^`\n]*`/g, (code) => ' '.repeat(code.length)));
  }
  return out;
}

/** Every wiki link in a Markdown text, properties included, code excluded. In order of appearance. */
export function wikiLinksIn(content: string): WikiLink[] {
  const links: WikiLink[] = [];
  for (const line of linkableLines(content)) {
    WIKI_LINK.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = WIKI_LINK.exec(line))) {
      const target = m[1].trim();
      const anchor = m[2] === undefined ? null : m[2].trim();
      if (!target && !anchor) continue;
      links.push({ target, anchor, label: m[3] === undefined ? null : m[3].trim(), line: line.trim() });
    }
  }
  return links;
}

interface Lookup {
  byPath: Map<string, VaultFile>;
  byLowerPath: Map<string, VaultFile>;
  /** Lower-cased file name without folder or extension, first page wins. A redirect page never wins over a real one. */
  byName: Map<string, VaultFile>;
  /** Lower-cased earlier title, as it was written and as the file name it had, first page wins. */
  byAlias: Map<string, VaultFile>;
  /** The path of a redirect page to the path of the page it points at. */
  redirectTo: Map<string, string>;
}

const lookups = new WeakMap<readonly VaultFile[], Lookup>();

function baseName(path: string): string {
  const name = path.slice(path.lastIndexOf('/') + 1);
  return name.endsWith('.md') ? name.slice(0, -3) : name;
}

function lookupOf(files: readonly VaultFile[]): Lookup {
  const cached = lookups.get(files);
  if (cached) return cached;
  const built: Lookup = { byPath: new Map(), byLowerPath: new Map(), byName: new Map(), byAlias: new Map(), redirectTo: new Map() };
  for (const file of files) {
    built.byPath.set(file.path, file);
    if (!built.byLowerPath.has(file.path.toLowerCase())) built.byLowerPath.set(file.path.toLowerCase(), file);
  }
  for (const redirect of [false, true]) {
    for (const file of files) {
      if (!isMarkdown(file.path) || (file.kind === 'redirect') !== redirect) continue;
      const name = baseName(file.path).toLowerCase();
      if (!built.byName.has(name)) built.byName.set(name, file);
    }
  }
  for (const file of files) {
    if (file.kind !== 'lesson') continue;
    const aliases = parseFrontmatter(file.content).properties['aliases'];
    if (!Array.isArray(aliases)) continue;
    for (const alias of aliases) {
      // The title as it was written, and the file name it was given: an old
      // address holds the second ("Redis: evictions?" was "Redis evictions.md").
      for (const key of [alias.trim().toLowerCase(), sanitizeFileName(alias, '').toLowerCase()]) {
        if (key && !built.byAlias.has(key)) built.byAlias.set(key, file);
      }
    }
  }
  for (const file of files) {
    if (file.kind !== 'redirect') continue;
    const target = wikiLinksIn(file.content)[0]?.target;
    const to = target ? (built.byPath.get(`${target}.md`) ?? built.byPath.get(target)) : undefined;
    if (to && to.kind !== 'redirect') built.redirectTo.set(file.path, to.path);
  }
  lookups.set(files, built);
  return built;
}

/** The file a wiki link target names: the path as written, or with `.md` added. Exact, as Obsidian resolves a full path. */
export function fileForTarget(files: readonly VaultFile[], target: string): VaultFile | null {
  const { byPath } = lookupOf(files);
  return byPath.get(`${target}.md`) ?? byPath.get(target) ?? null;
}

/**
 * Resolve what a person or a client typed to a page: a path (with or without
 * `.md`, any case), a page's file name alone, or an EARLIER title of a
 * lesson. `redirected` is true only for the last: the page now lives under
 * another name. A redirect page (the small page the vault leaves at a
 * lesson's earlier name) is never the answer: the lesson it points at is.
 */
export function resolvePath(files: readonly VaultFile[], pathOrAlias: string): { path: string; redirected: boolean } | null {
  const wanted = String(pathOrAlias ?? '').trim().replace(/^\/+/, '');
  if (!wanted) return null;
  const lookup = lookupOf(files);
  const found = (file: VaultFile): { path: string; redirected: boolean } => {
    const to = lookup.redirectTo.get(file.path);
    return to ? { path: to, redirected: true } : { path: file.path, redirected: false };
  };
  const direct = lookup.byPath.get(wanted) ?? lookup.byPath.get(`${wanted}.md`) ?? lookup.byLowerPath.get(wanted.toLowerCase()) ?? lookup.byLowerPath.get(`${wanted.toLowerCase()}.md`);
  if (direct) return found(direct);
  // An earlier title that held a `/` ("CPU/memory limits") is not a path:
  // it is tried whole before anything is read as a folder and a name.
  if (wanted.includes('/')) {
    const whole = lookup.byAlias.get(wanted.toLowerCase());
    if (whole) return { path: whole.path, redirected: true };
  }
  const name = baseName(wanted).trim().toLowerCase();
  if (!name) return null;
  // A bare name (no folder) is how Obsidian's own short links name a page.
  if (!wanted.includes('/')) {
    const named = lookup.byName.get(name);
    if (named) return found(named);
    const whole = lookup.byAlias.get(wanted.toLowerCase());
    if (whole) return { path: whole.path, redirected: true };
  }
  // An earlier title, alone or as the old path under lessons/.
  if (!wanted.includes('/') || wanted.toLowerCase().startsWith('lessons/')) {
    const earlier = lookup.byAlias.get(name);
    if (earlier) return { path: earlier.path, redirected: true };
  }
  return null;
}

const linkLists = new WeakMap<readonly VaultFile[], Array<{ from: string; to: string }>>();

/**
 * Resolved wiki links between files, Markdown pages only, each pair once, a
 * page's link to itself left out. A redirect page is not a source: its one
 * link is how it points, not something the brain says. Computed once per
 * list of files; callers must not change what comes back.
 */
export function linksOf(files: readonly VaultFile[]): Array<{ from: string; to: string }> {
  const cached = linkLists.get(files);
  if (cached) return cached;
  const out: Array<{ from: string; to: string }> = [];
  for (const file of files) {
    if (!isMarkdown(file.path) || file.kind === 'redirect') continue;
    const seen = new Set<string>();
    for (const link of wikiLinksIn(file.content)) {
      const target = link.target ? fileForTarget(files, link.target) : null;
      if (!target || target.path === file.path || seen.has(target.path)) continue;
      seen.add(target.path);
      out.push({ from: file.path, to: target.path });
    }
  }
  linkLists.set(files, out);
  return out;
}

/** The pages one page links to, in order of first appearance. */
export function outgoingOf(files: readonly VaultFile[], path: string): Array<{ path: string; title: string }> {
  const file = lookupOf(files).byPath.get(path);
  if (!file || !isMarkdown(file.path)) return [];
  const out: Array<{ path: string; title: string }> = [];
  const seen = new Set<string>();
  for (const link of wikiLinksIn(file.content)) {
    const target = link.target ? fileForTarget(files, link.target) : null;
    if (!target || target.path === file.path || seen.has(target.path)) continue;
    seen.add(target.path);
    out.push({ path: target.path, title: target.title });
  }
  return out;
}

const backlinkIndexes = new WeakMap<readonly VaultFile[], Map<string, Array<{ path: string; title: string; context: string }>>>();

/** The pages that link to one page, each with the first line that does. Redirect pages are left out. */
export function backlinksOf(files: readonly VaultFile[], path: string): Array<{ path: string; title: string; context: string }> {
  let index = backlinkIndexes.get(files);
  if (!index) {
    index = new Map();
    for (const file of files) {
      if (!isMarkdown(file.path) || file.kind === 'redirect') continue;
      const seen = new Set<string>();
      for (const link of wikiLinksIn(file.content)) {
        const target = link.target ? fileForTarget(files, link.target) : null;
        if (!target || target.path === file.path || seen.has(target.path)) continue;
        seen.add(target.path);
        const list = index.get(target.path) ?? [];
        list.push({ path: file.path, title: file.title, context: link.line.length > 300 ? `${link.line.slice(0, 297)}...` : link.line });
        index.set(target.path, list);
      }
    }
    backlinkIndexes.set(files, index);
  }
  return index.get(path) ?? [];
}

function bigrams(s: string): Set<string> {
  const t = ` ${s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()} `;
  const out = new Set<string>();
  for (let i = 0; i < t.length - 1; i += 1) out.add(t.slice(i, i + 2));
  return out;
}

function similarity(a: Set<string>, b: Set<string>): number {
  if (a.size === 0 || b.size === 0) return 0;
  let shared = 0;
  for (const g of a) if (b.has(g)) shared += 1;
  return (2 * shared) / (a.size + b.size);
}

/** The Markdown pages whose name or title is closest to what was asked for. For a "no such page" answer. */
export function nearestPages(files: readonly VaultFile[], pathOrTitle: string, limit = 5): Array<{ path: string; title: string }> {
  const wanted = bigrams(baseName(String(pathOrTitle ?? '')));
  if (wanted.size === 0) return [];
  return files
    .filter((f) => isMarkdown(f.path) && f.kind !== 'redirect')
    .map((f) => ({ file: f, score: Math.max(similarity(wanted, bigrams(baseName(f.path))), similarity(wanted, bigrams(f.title))) }))
    .filter((s) => s.score >= 0.25)
    .sort((a, b) => b.score - a.score || (a.file.path < b.file.path ? -1 : a.file.path > b.file.path ? 1 : 0))
    .slice(0, Math.max(0, limit))
    .map((s) => ({ path: s.file.path, title: s.file.title }));
}

const LOG_HEADING = /^## \[(\d{4}-\d{2}-\d{2})\] ([^|]+) \| (.*)$/;

/** The newest entries of `log.md`, as data. The title is the linked page's own. */
export function recentChanges(files: readonly VaultFile[], limit: number): VaultChange[] {
  const log = lookupOf(files).byPath.get('log.md');
  if (!log) return [];
  const out: VaultChange[] = [];
  const lines = log.content.split('\n');
  for (let i = 0; i < lines.length && out.length < limit; i += 1) {
    const heading = LOG_HEADING.exec(lines[i]);
    if (!heading) continue;
    const next = lines[i + 1] ?? '';
    const link = wikiLinksIn(next)[0];
    const target = link?.target ? fileForTarget(files, link.target) : null;
    if (!target) continue;
    out.push({ date: heading[1], action: heading[2].trim(), title: target.title, path: target.path });
  }
  return out;
}
