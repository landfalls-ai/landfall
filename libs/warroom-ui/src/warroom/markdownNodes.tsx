// markdownNodes.tsx — feature 20260921-101054-war-room-chat-context (T016,
// research R2, FR-008). Markdown in a chat row WITHOUT `innerHTML`.
//
// `marked.lexer()` gives a typed token stream; this file walks it into a
// RESTRICTED React node tree. The HTML string `marked` could also produce
// never exists here, so nothing reaches `dangerouslySetInnerHTML` — the repo's
// standing invariant for the room. The sandboxed-iframe route
// (`markdownToSafeHtml.ts`) stays the path for artifacts and is untouched.
//
// Allowed: paragraph, strong, em, del, codespan, fenced code (with a language
// label), ordered/unordered lists (nested), blockquote, http(s) links, heading
// (rendered as strong text, never an <hN>: a chat row is not a document), hr,
// br. An `html` token renders as its raw text, escaped by React like any other
// text node. Everything else (table, image, def, tag, unknown) falls back to
// its raw source text. The plain text agents receive is not changed by any of
// this: rendering is a read of the payload, never a write.
import React from 'react';
import { lexer, type Token, type Tokens } from 'marked';

export type { Token as MarkdownToken, Tokens as MarkdownTokens } from 'marked';

/** Only web links open; anything else (javascript:, data:, mailto:, relative)
 * renders as plain text so a model or a pasted message cannot smuggle a
 * scheme through a link. */
export function isSafeHref(href: string | null | undefined): boolean {
  return typeof href === 'string' && /^https?:\/\/\S+$/i.test(href.trim());
}

/** The lexer HTML-escapes inline `text` and `codespan` tokens (it expects a
 * string renderer). React escapes on its own, so the entities are turned back
 * into characters before they become text nodes. */
export function unescapeEntities(s: string): string {
  return s
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, '&');
}

/** What a block hook is told about where its token sits. */
export interface MarkdownBlockPosition {
  /** The React key the default rendering would use. */
  key: number;
  /** The token's index among `siblings`. */
  index: number;
  /** The block tokens beside it, in order (a hook may look ahead; it renders only its own). */
  siblings: readonly Token[];
}

/** What a block hook may call to draw children: the same walker, same restrictions, same hooks. */
export interface MarkdownRenderContext {
  inline(tokens: readonly Token[] | undefined): React.ReactNode[];
  blocks(tokens: readonly Token[] | undefined): React.ReactNode[];
  /** The default rendering of one block token (its children still pass through the hooks). */
  fallback(token: Token, key: number): React.ReactNode;
}

/**
 * Optional hooks for a host that renders a document rather than a chat row
 * (the second brain's wiki, feature 20261002-second-brain-vault). They widen
 * WHAT is drawn, never HOW SAFELY: a hook hands back React nodes, so no hook
 * can introduce an HTML string; links keep the http(s)-only rule; an `html`
 * token is still shown as its text. With no hooks the output is exactly what
 * it was before they existed.
 */
export interface MarkdownHooks {
  /**
   * A run of plain text. Return nodes to draw in its place (a wiki link, a
   * mention), or `undefined` to keep it as text. Not called for text inside a
   * link, where a second link must not be nested: `verbatim` is used there.
   */
  text?(text: string): React.ReactNode | undefined;
  /** Text that is shown as written (inline code, a code block, a raw fallback, a link's own text and address). */
  verbatim?(text: string): string;
  /**
   * A block token before the default rendering. Return a node (or `null` for
   * nothing) to take the block over, `undefined` to leave it to the default.
   */
  block?(token: Token, at: MarkdownBlockPosition, ctx: MarkdownRenderContext): React.ReactNode | undefined;
}

interface Walker extends MarkdownRenderContext {
  inline(tokens: readonly Token[] | undefined, inLink?: boolean): React.ReactNode[];
}

function createWalker(hooks: MarkdownHooks): Walker {
  const asWritten = (text: string): string => (hooks.verbatim ? hooks.verbatim(text) : text);

  function raw(t: Token, key: number): React.ReactNode {
    const text = asWritten((t as { raw?: string }).raw ?? '');
    return text ? (
      <p key={key} className="wr-md-raw">
        {text}
      </p>
    ) : null;
  }

  function inline(tokens: readonly Token[] | undefined, inLink = false): React.ReactNode[] {
    if (!tokens) return [];
    return tokens.map((t, i) => inlineToken(t, i, inLink));
  }

  function plainText(source: string, key: number, inLink: boolean): React.ReactNode {
    const text = unescapeEntities(source);
    if (inLink) return asWritten(text);
    const replaced = hooks.text?.(text);
    return replaced === undefined ? text : <React.Fragment key={key}>{replaced}</React.Fragment>;
  }

  function inlineToken(t: Token, key: number, inLink: boolean): React.ReactNode {
    switch (t.type) {
      case 'text': {
        const tt = t as Tokens.Text;
        if (tt.tokens && tt.tokens.length > 0)
          return <React.Fragment key={key}>{inline(tt.tokens, inLink)}</React.Fragment>;
        return plainText(tt.text, key, inLink);
      }
      case 'escape':
        return unescapeEntities((t as Tokens.Escape).text);
      case 'strong':
        return <strong key={key}>{inline((t as Tokens.Strong).tokens, inLink)}</strong>;
      case 'em':
        return <em key={key}>{inline((t as Tokens.Em).tokens, inLink)}</em>;
      case 'del':
        return <del key={key}>{inline((t as Tokens.Del).tokens, inLink)}</del>;
      case 'codespan':
        return <code key={key}>{asWritten(unescapeEntities((t as Tokens.Codespan).text))}</code>;
      case 'br':
        return <br key={key} />;
      case 'link': {
        const l = t as Tokens.Link;
        const target = asWritten(l.href ?? '');
        if (inLink || !isSafeHref(target)) {
          // The link's own text survives; the scheme does not.
          return <React.Fragment key={key}>{inline(l.tokens, inLink)}</React.Fragment>;
        }
        return (
          <a
            key={key}
            href={target.trim()}
            title={l.title ? asWritten(l.title) : undefined}
            rel="noopener noreferrer"
            target="_blank"
          >
            {inline(l.tokens, true)}
          </a>
        );
      }
      case 'html':
        // Inline HTML is shown, not interpreted.
        return asWritten((t as Tokens.HTML).raw);
      case 'image':
      case 'def':
      default:
        return asWritten((t as { raw?: string }).raw ?? '');
    }
  }

  function blocks(tokens: readonly Token[] | undefined): React.ReactNode[] {
    if (!tokens) return [];
    return tokens.map((t, i) => {
      if (hooks.block) {
        const taken = hooks.block(t, { key: i, index: i, siblings: tokens }, context);
        if (taken !== undefined) return taken;
      }
      return blockToken(t, i);
    });
  }

  function blockToken(t: Token, key: number): React.ReactNode {
    switch (t.type) {
      case 'space':
        return null;
      case 'paragraph':
        return <p key={key}>{inline((t as Tokens.Paragraph).tokens)}</p>;
      case 'text': {
        // A tight list item's line: inline content with no <p> of its own.
        const tt = t as Tokens.Text;
        return (
          <React.Fragment key={key}>
            {tt.tokens ? inline(tt.tokens) : plainText(tt.text, 0, false)}
          </React.Fragment>
        );
      }
      case 'heading':
        return (
          <p key={key} className="wr-md-heading">
            <strong>{inline((t as Tokens.Heading).tokens)}</strong>
          </p>
        );
      case 'code': {
        const c = t as Tokens.Code;
        const lang = c.lang?.trim() || undefined;
        return (
          <pre key={key}>
            <code data-lang={lang}>{asWritten(c.text)}</code>
          </pre>
        );
      }
      case 'blockquote':
        return <blockquote key={key}>{blocks((t as Tokens.Blockquote).tokens)}</blockquote>;
      case 'list': {
        const l = t as Tokens.List;
        const items = l.items.map((item, i) => <li key={i}>{blocks(item.tokens)}</li>);
        if (l.ordered) {
          const start = typeof l.start === 'number' && l.start !== 1 ? l.start : undefined;
          return (
            <ol key={key} start={start}>
              {items}
            </ol>
          );
        }
        return <ul key={key}>{items}</ul>;
      }
      case 'hr':
        return <hr key={key} />;
      case 'html':
        return raw(t, key);
      case 'table':
      case 'def':
      default:
        return raw(t, key);
    }
  }

  const context: Walker = { inline, blocks, fallback: blockToken };
  return context;
}

const PLAIN = createWalker({});

/**
 * Markdown source → restricted React nodes. Pure; safe to call during a
 * string render (`react-dom/server`) — no DOM, no state. `hooks` is for a
 * host that renders a document (see {@link MarkdownHooks}); a chat row passes
 * none.
 */
export function renderMarkdown(text: string | null | undefined, hooks?: MarkdownHooks): React.ReactNode {
  const src = typeof text === 'string' ? text : '';
  if (!src.trim()) return null;
  return <>{(hooks ? createWalker(hooks) : PLAIN).blocks(lexer(src))}</>;
}

/** The block tokens of a Markdown source, for a hook that needs to lex a part again (a quote's inner text). */
export function lexMarkdown(text: string): Token[] {
  return lexer(text);
}

/** The first paragraph of a message as its own node tree (the headline of an
 * agent finding, FR-006) and the rest, if any. Split on the first blank line
 * so a one-paragraph message is all headline. */
export function splitHeadline(text: string | null | undefined): { head: string; rest: string } {
  const src = (typeof text === 'string' ? text : '').trim();
  const m = /\n\s*\n/.exec(src);
  if (!m) return { head: src, rest: '' };
  return { head: src.slice(0, m.index).trim(), rest: src.slice(m.index + m[0].length).trim() };
}

/**
 * Rough rendered-line estimate for the fold decision (FR-008: fold past about
 * twelve lines). Counts source lines and adds wrap estimates for long ones;
 * good enough for a fold threshold and free of any layout measurement, so it
 * works in a string render.
 */
export function estimateLines(text: string | null | undefined, wrapAt = 90): number {
  const src = typeof text === 'string' ? text : '';
  if (!src) return 0;
  return src.split('\n').reduce((n, line) => n + Math.max(1, Math.ceil(line.length / wrapAt)), 0);
}
