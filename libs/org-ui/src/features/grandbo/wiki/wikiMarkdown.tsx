// wikiMarkdown.tsx: a vault page's Markdown as React nodes (feature
// 20261002-second-brain-vault, User Story 3).
//
// SAFETY. A lesson's text is written by a model and its quotes come from
// incident findings, so this is untrusted text. It is drawn by the room's own
// restricted renderer (`renderMarkdown` in @landfall/warroom-ui): `marked`'s
// token stream walked into a React tree, never an HTML string, so nothing here
// reaches `dangerouslySetInnerHTML`. An HTML tag in the source is shown as its
// text. A Markdown link opens only when it is http(s), in a new tab.
//
// What this file adds through that renderer's hooks, all of it React nodes:
//   • WIKI LINKS. `[[path]]`, `[[path|label]]`, `[[path#Heading]]` and
//     `[[path#^block]]` become in-view links. The href is built by the caller
//     from the RESOLVED page of the tree, never from the source text; a target
//     the tree does not hold is plain text with a "missing" style.
//   • HEADINGS as real headings with an anchor, so `#Heading` has a target.
//   • BLOCK ANCHORS. A trailing `^ev-5` is not shown; it becomes the id of the
//     quote, paragraph, list item or table it closes.
//   • QUOTES AND CALLOUTS (`> [!quote] Title`) as quotes, and tables as tables.
//
// How wiki links survive the Markdown lexer: before lexing, each `[[...]]` is
// swapped for a private-use sentinel (two characters around an index). The
// lexer treats it as ordinary text, so a `|` inside a link cannot split a
// table cell and a `_` in a title cannot open emphasis. The text hook turns a
// sentinel into a link; inside code it is turned back into what was written.
// Any sentinel character already in the source is removed first, so a page
// cannot forge one.
import React from 'react';
import { lexMarkdown, renderMarkdown, type MarkdownHooks, type MarkdownRenderContext, type MarkdownToken, type MarkdownTokens } from '@landfall/warroom-ui';
import type { VaultTreePage } from '../../../api';
import { blockAnchorId, headingAnchorId, parseWikiLink, type PageResolver, type ParsedWikiLink } from './vaultModel';

const OPEN = '\uE000';
const CLOSE = '\uE001';
const SENTINEL = /\uE000(\d+)\uE001/g;
const WIKI_LINK = /!?\[\[([^[\]\n]{1,400})\]\]/g;
/** A block id closing a line: `... ^ev-5`. */
const TRAILING_ID = /(?:^|[ \t\n])\^([A-Za-z0-9][A-Za-z0-9-]{0,63})[ \t]*$/;
/** A line that is only a block id. */
const LONE_ID = /^\^([A-Za-z0-9][A-Za-z0-9-]{0,63})$/;
const CALLOUT = /^\[!([A-Za-z][A-Za-z-]*)\][+-]?[ \t]*(.*)$/;

export interface WikiLinkContext {
  /** The page being shown: a link with no page part (`[[#Heading]]`) points into it. */
  currentPath: string;
  /** Finds a page of the tree; null when the vault holds no such page. */
  resolve: PageResolver;
  /** The in-app address of a page, for the anchor's href (open in a new tab, copy link). */
  hrefFor(path: string, fragment?: string): string;
  /** Open a page in the view. Called from a plain click; a modified click is left to the browser. */
  onOpen(path: string, fragment: string | undefined, event: React.MouseEvent): void;
}

export interface WikiRenderOptions extends WikiLinkContext {
  /** The page's title: a first heading that only repeats it is not drawn twice. */
  title?: string;
  /** The anchor the address points at, marked so the page can show where it landed. */
  targetId?: string | null;
}

/** What a wiki link reads as when it has no label of its own. */
export function wikiLinkLabel(link: ParsedWikiLink, page: VaultTreePage | null): string {
  if (link.label) return link.label;
  const heading = link.fragment && !link.fragment.startsWith('^') ? link.fragment : '';
  if (page) return heading ? `${page.title}, ${heading}` : page.title;
  if (!link.target) return heading || link.fragment || '';
  const name = link.target.slice(link.target.lastIndexOf('/') + 1).replace(/\.md$/i, '');
  return heading ? `${name}, ${heading}` : name;
}

/** One wiki link as a node: an in-view link when its page is in the tree, plain text marked missing when not. */
export function WikiLink({ link, ctx }: { link: ParsedWikiLink; ctx: WikiLinkContext }): React.ReactElement {
  const page = link.target ? ctx.resolve(link.target) : ctx.resolve(ctx.currentPath);
  const label = wikiLinkLabel(link, link.target ? page : null) || link.target;
  if (!page) {
    return (
      <span className="wk-link wk-link--missing" title="This page is not in the wiki">
        {label}
      </span>
    );
  }
  return (
    <a
      className="wk-link"
      href={ctx.hrefFor(page.path, link.fragment)}
      data-wiki-path={page.path}
      data-wiki-fragment={link.fragment}
      onClick={(e) => ctx.onOpen(page.path, link.fragment, e)}
    >
      {label}
    </a>
  );
}

/**
 * Plain text that may hold wiki links (a property's value, a callout's title):
 * the links become nodes and everything else stays text. No Markdown is read.
 */
export function renderWikiText(text: string, ctx: WikiLinkContext): React.ReactNode {
  const out: React.ReactNode[] = [];
  let last = 0;
  let key = 0;
  for (const match of text.matchAll(WIKI_LINK)) {
    const at = match.index ?? 0;
    if (at > last) out.push(text.slice(last, at));
    out.push(<WikiLink key={key++} link={parseWikiLink(match[1] ?? '')} ctx={ctx} />);
    last = at + match[0].length;
  }
  if (out.length === 0) return text;
  if (last < text.length) out.push(text.slice(last));
  return out;
}

/** The same text with each wiki link replaced by what it reads as, for a line that must stay plain. */
export function wikiTextPlain(text: string, resolve: PageResolver): string {
  return text.replace(WIKI_LINK, (_all, inner: string) => {
    const link = parseWikiLink(inner);
    return wikiLinkLabel(link, link.target ? resolve(link.target) : null) || link.target;
  });
}

/** A backlink's context (the linking line of Markdown) as one plain line. */
export function contextLine(context: string, resolve: PageResolver): string {
  return wikiTextPlain(context, resolve)
    .replace(/^[ \t]*(?:>[ \t]*)+/, '')
    .replace(/^[ \t]*(?:[-*+]|\d+[.)])[ \t]+/, '')
    .replace(/^#{1,6}[ \t]+/, '')
    .replace(/^\[![A-Za-z-]+\][+-]?[ \t]*/, '')
    .replace(/\[([^\]]*)\]\((?:[^()]|\([^()]*\))*\)/g, '$1')
    .replace(/(\*\*|__|`)/g, '')
    .replace(TRAILING_ID, '')
    .replace(/\s+/g, ' ')
    .trim();
}

interface Prepared {
  source: string;
  links: ParsedWikiLink[];
  raws: string[];
}

function prepare(markdown: string): Prepared {
  const links: ParsedWikiLink[] = [];
  const raws: string[] = [];
  const source = markdown.replace(/[\uE000\uE001]/g, '').replace(WIKI_LINK, (all, inner: string) => {
    links.push(parseWikiLink(inner));
    raws.push(all);
    return `${OPEN}${links.length - 1}${CLOSE}`;
  });
  return { source, links, raws };
}

type Inline = MarkdownToken & { text?: string; tokens?: MarkdownToken[] };

/** Takes a closing `^id` off a run of inline tokens. The id is returned and the tokens no longer show it. */
function takeTrailingId(tokens: readonly MarkdownToken[] | undefined): { tokens: MarkdownToken[]; id: string | null } {
  const list = [...(tokens ?? [])];
  const last = list[list.length - 1] as Inline | undefined;
  if (!last || last.type !== 'text' || (last.tokens && last.tokens.length > 0) || typeof last.text !== 'string') return { tokens: list, id: null };
  const match = TRAILING_ID.exec(last.text);
  if (!match) return { tokens: list, id: null };
  const text = last.text.slice(0, match.index).replace(/[ \t\n]+$/, '');
  list.pop();
  if (text) list.push({ ...last, text, raw: text } as MarkdownToken);
  while (list.length > 0 && list[list.length - 1]!.type === 'br') list.pop();
  return { tokens: list, id: match[1] ?? null };
}

/** The id a lone `^id` paragraph right after this block gives it. */
function idAfter(siblings: readonly MarkdownToken[], index: number): string | null {
  for (let i = index + 1; i < siblings.length; i++) {
    const next = siblings[i]!;
    if (next.type === 'space') continue;
    if (next.type !== 'paragraph') return null;
    return LONE_ID.exec(((next as MarkdownTokens.Paragraph).text ?? '').trim())?.[1] ?? null;
  }
  return null;
}

function calloutLabel(type: string): string {
  const t = type.toLowerCase();
  return t.charAt(0).toUpperCase() + t.slice(1);
}

/**
 * A page's Markdown body as React nodes. Pure: safe in a string render.
 * See the header for what is and is not interpreted.
 */
export function renderWikiMarkdown(markdown: string | null | undefined, options: WikiRenderOptions): React.ReactNode {
  const src = typeof markdown === 'string' ? markdown : '';
  if (!src.trim()) return null;
  const prepared = prepare(src);
  const restore = (text: string): string => text.replace(SENTINEL, (all, n: string) => prepared.raws[Number(n)] ?? all);
  const plain = (text: string): string =>
    text.replace(SENTINEL, (_all, n: string) => {
      const link = prepared.links[Number(n)];
      if (!link) return '';
      return wikiLinkLabel(link, link.target ? options.resolve(link.target) : null) || link.target;
    });
  const anchor = (blockId: string | null): { id?: string; 'data-target'?: 'true' } => {
    const id = blockId ? blockAnchorId(blockId) : null;
    if (!id) return {};
    return id === options.targetId ? { id, 'data-target': 'true' } : { id };
  };
  let firstBlock = true;

  const hooks: MarkdownHooks = {
    text(text) {
      if (!text.includes(OPEN)) return undefined;
      const out: React.ReactNode[] = [];
      let last = 0;
      let key = 0;
      for (const match of text.matchAll(SENTINEL)) {
        const at = match.index ?? 0;
        if (at > last) out.push(text.slice(last, at));
        const link = prepared.links[Number(match[1])];
        // An index the page did not earn is dropped: sentinels are stripped from the source before lexing.
        if (link) out.push(<WikiLink key={key++} link={link} ctx={options} />);
        last = at + match[0].length;
      }
      if (last < text.length) out.push(text.slice(last));
      return out;
    },
    verbatim: restore,
    block(token, at, ctx: MarkdownRenderContext) {
      const leading = firstBlock;
      if (token.type !== 'space') firstBlock = false;
      switch (token.type) {
        case 'heading': {
          const h = token as MarkdownTokens.Heading;
          const text = plain(h.text ?? '').trim();
          // The page's title is drawn above the body: a first heading that repeats it is not drawn again.
          if (leading && h.depth === 1 && options.title && text.toLowerCase() === options.title.trim().toLowerCase()) return null;
          const level = Math.min(6, Math.max(3, h.depth + 1));
          const id = headingAnchorId(text);
          return React.createElement(
            `h${level}`,
            { key: at.key, id, className: 'wk-h', ...(id === options.targetId ? { 'data-target': 'true' } : {}) },
            ctx.inline(h.tokens),
          );
        }
        case 'paragraph': {
          const p = token as MarkdownTokens.Paragraph;
          // A line that is only `^id` names the block before it and is never shown.
          if (LONE_ID.test((p.text ?? '').trim())) return null;
          const taken = takeTrailingId(p.tokens);
          return (
            <p key={at.key} {...anchor(taken.id ?? idAfter(at.siblings, at.index))}>
              {ctx.inline(taken.tokens)}
            </p>
          );
        }
        case 'blockquote': {
          const q = token as MarkdownTokens.Blockquote;
          const lines = (q.text ?? '').replace(/\s+$/, '').split('\n');
          let id: string | null = null;
          // An evidence quote closes with its block id, on its own line or at the end of the last one.
          const lastLine = lines[lines.length - 1] ?? '';
          const lone = LONE_ID.exec(lastLine.trim());
          if (lone) {
            id = lone[1] ?? null;
            lines.pop();
          } else {
            const trailing = TRAILING_ID.exec(lastLine);
            if (trailing) {
              id = trailing[1] ?? null;
              lines[lines.length - 1] = lastLine.slice(0, trailing.index);
            }
          }
          const callout = CALLOUT.exec(lines[0] ?? '');
          if (callout) lines.shift();
          const kind = callout ? (callout[1] ?? 'note').toLowerCase() : null;
          const title = callout ? (callout[2] ?? '').trim() : '';
          return (
            <blockquote
              key={at.key}
              className={kind ? `wk-quote wk-callout wk-callout--${kind.replace(/[^a-z-]/g, '')}` : 'wk-quote'}
              {...anchor(id ?? idAfter(at.siblings, at.index))}
            >
              {kind && <div className="wk-callout-title">{title ? (hooks.text?.(title) ?? title) : calloutLabel(kind)}</div>}
              {ctx.blocks(lexMarkdown(lines.join('\n')))}
            </blockquote>
          );
        }
        case 'list': {
          const l = token as MarkdownTokens.List;
          const items = l.items.map((item, i) => {
            const tokens = [...item.tokens];
            let id: string | null = null;
            const first = tokens[0] as Inline | undefined;
            if (first && (first.type === 'text' || first.type === 'paragraph') && first.tokens) {
              const taken = takeTrailingId(first.tokens);
              if (taken.id) {
                id = taken.id;
                tokens[0] = { ...first, tokens: taken.tokens } as MarkdownToken;
              }
            }
            return (
              <li key={i} {...anchor(id)} className={item.task ? 'wk-task' : undefined}>
                {item.task && <input type="checkbox" checked={item.checked === true} readOnly disabled aria-label={item.checked ? 'Done' : 'Not done'} />}
                {ctx.blocks(tokens)}
              </li>
            );
          });
          const own = anchor(idAfter(at.siblings, at.index));
          if (l.ordered) {
            return (
              <ol key={at.key} start={typeof l.start === 'number' && l.start !== 1 ? l.start : undefined} {...own}>
                {items}
              </ol>
            );
          }
          return (
            <ul key={at.key} {...own}>
              {items}
            </ul>
          );
        }
        case 'table': {
          const t = token as MarkdownTokens.Table;
          const align = (i: number): React.CSSProperties | undefined => (t.align[i] ? { textAlign: t.align[i] as 'left' | 'right' | 'center' } : undefined);
          return (
            <div key={at.key} className="wk-table-wrap" {...anchor(idAfter(at.siblings, at.index))}>
              <table className="wk-table">
                <thead>
                  <tr>
                    {t.header.map((cell, i) => (
                      <th key={i} scope="col" style={align(i)}>
                        {ctx.inline(cell.tokens)}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {t.rows.map((row, r) => (
                    <tr key={r}>
                      {row.map((cell, i) => (
                        <td key={i} style={align(i)}>
                          {ctx.inline(cell.tokens)}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          );
        }
        case 'code': {
          const own = anchor(idAfter(at.siblings, at.index));
          return own.id ? (
            <div key={at.key} {...own}>
              {ctx.fallback(token, 0)}
            </div>
          ) : undefined;
        }
        default:
          return undefined;
      }
    },
  };

  return renderMarkdown(prepared.source, hooks);
}
