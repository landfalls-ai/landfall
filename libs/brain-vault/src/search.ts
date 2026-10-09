// search.ts: a plain word search over the rendered pages.
//
// No index and no model: a brain holds hundreds of pages, not millions, and
// the connector's `brain_search` has to give the same answer on every replica.
// A match in a page's title always ranks above a match that is only in its
// text, because a client that searches for a service wants the service's page
// before the pages that mention it.
import { parseFrontmatter } from './frontmatter';
import { isMarkdown } from './links';
import { byText, oneLine } from './text';
import type { SearchResult, VaultFile } from './types';

function words(text: string): string[] {
  return text.toLowerCase().match(/[\p{L}\p{N}][\p{L}\p{N}_-]*/gu) ?? [];
}

function count(haystack: string, needle: string): number {
  let n = 0;
  for (let at = haystack.indexOf(needle); at >= 0; at = haystack.indexOf(needle, at + needle.length)) n += 1;
  return n;
}

/** A page's text as a reader sees it: no properties block, link syntax reduced to its label. */
function readable(content: string): string {
  return parseFrontmatter(content)
    .body.replace(/\[\[([^[\]|\n]*)\|([^[\]\n]*)\]\]/g, '$2')
    .replace(/\[\[([^[\]|\n]*)\]\]/g, '$1')
    .replace(/^\^[A-Za-z0-9-]+$/gm, '')
    .replace(/[ \t]\^[A-Za-z0-9-]+$/gm, '')
    .replace(/^>\s?/gm, '');
}

const SNIPPET_CHARS = 200;

function snippetOf(text: string, terms: readonly string[]): string {
  const flat = oneLine(text);
  const lower = flat.toLowerCase();
  let at = -1;
  for (const term of terms) {
    const i = lower.indexOf(term);
    if (i >= 0 && (at < 0 || i < at)) at = i;
  }
  if (at < 0) return flat.length > SNIPPET_CHARS ? `${flat.slice(0, SNIPPET_CHARS - 3).trimEnd()}...` : flat;
  let start = Math.max(0, at - 60);
  if (start > 0) {
    const space = flat.indexOf(' ', start);
    if (space >= 0 && space < at) start = space + 1;
  }
  const end = Math.min(flat.length, start + SNIPPET_CHARS);
  return `${start > 0 ? '...' : ''}${flat.slice(start, end).trim()}${end < flat.length ? '...' : ''}`;
}

/**
 * The Markdown pages that match a query, best first. Every word of the query
 * is looked for; a page matches when at least one is found. Title matches
 * outrank summary matches, which outrank matches in the text.
 */
export function searchVault(files: readonly VaultFile[], query: string, limit: number): SearchResult[] {
  const terms = [...new Set(words(String(query ?? '')))];
  if (terms.length === 0 || limit <= 0) return [];
  const phrase = oneLine(String(query)).toLowerCase();
  const scored: Array<{ file: VaultFile; score: number; text: string }> = [];
  for (const file of files) {
    // A redirect page holds one line that points at a lesson. The lesson is the result, never the pointer.
    if (!isMarkdown(file.path) || file.kind === 'redirect') continue;
    const title = file.title.toLowerCase();
    const summary = file.summary.toLowerCase();
    const text = readable(file.content);
    const body = text.toLowerCase();
    let inTitle = 0;
    let inSummary = 0;
    let inBody = 0;
    let matched = 0;
    for (const term of terms) {
      const t = count(title, term);
      const s = count(summary, term);
      const b = count(body, term);
      if (t + s + b > 0) matched += 1;
      inTitle += Math.min(t, 1);
      inSummary += Math.min(s, 1);
      inBody += Math.min(b, 5);
    }
    if (matched === 0) continue;
    const wholePhrase = terms.length > 1 && title.includes(phrase) ? 1 : 0;
    const exactTitle = title === phrase ? 1 : 0;
    // Tiers, widest first: the title IS the query, words found in the title,
    // how many of the query's words the page has at all, summary, then text.
    const score = exactTitle * 1_000_000_000 + (inTitle + wholePhrase) * 1_000_000 + matched * 10_000 + inSummary * 500 + inBody;
    scored.push({ file, score, text });
  }
  return scored
    .sort((a, b) => b.score - a.score || byText(a.file.path, b.file.path))
    .slice(0, limit)
    .map(({ file, text }) => ({ path: file.path, title: file.title, kind: file.kind, summary: file.summary, snippet: snippetOf(text, terms) }));
}
