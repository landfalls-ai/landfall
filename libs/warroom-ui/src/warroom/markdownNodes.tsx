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

function raw(t: Token, key: number): React.ReactNode {
  const text = (t as { raw?: string }).raw ?? '';
  return text ? (
    <p key={key} className="wr-md-raw">
      {text}
    </p>
  ) : null;
}

function inline(tokens: readonly Token[] | undefined): React.ReactNode[] {
  if (!tokens) return [];
  return tokens.map((t, i) => inlineToken(t, i));
}

function inlineToken(t: Token, key: number): React.ReactNode {
  switch (t.type) {
    case 'text': {
      const tt = t as Tokens.Text;
      if (tt.tokens && tt.tokens.length > 0)
        return <React.Fragment key={key}>{inline(tt.tokens)}</React.Fragment>;
      return unescapeEntities(tt.text);
    }
    case 'escape':
      return unescapeEntities((t as Tokens.Escape).text);
    case 'strong':
      return <strong key={key}>{inline((t as Tokens.Strong).tokens)}</strong>;
    case 'em':
      return <em key={key}>{inline((t as Tokens.Em).tokens)}</em>;
    case 'del':
      return <del key={key}>{inline((t as Tokens.Del).tokens)}</del>;
    case 'codespan':
      return <code key={key}>{unescapeEntities((t as Tokens.Codespan).text)}</code>;
    case 'br':
      return <br key={key} />;
    case 'link': {
      const l = t as Tokens.Link;
      if (!isSafeHref(l.href)) {
        // The link's own text survives; the scheme does not.
        return <React.Fragment key={key}>{inline(l.tokens)}</React.Fragment>;
      }
      return (
        <a
          key={key}
          href={l.href.trim()}
          title={l.title ?? undefined}
          rel="noopener noreferrer"
          target="_blank"
        >
          {inline(l.tokens)}
        </a>
      );
    }
    case 'html':
      // Inline HTML is shown, not interpreted.
      return (t as Tokens.HTML).raw;
    case 'image':
    case 'def':
    default:
      return (t as { raw?: string }).raw ?? '';
  }
}

function blocks(tokens: readonly Token[] | undefined): React.ReactNode[] {
  if (!tokens) return [];
  return tokens.map((t, i) => blockToken(t, i));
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
          {tt.tokens ? inline(tt.tokens) : unescapeEntities(tt.text)}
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
          <code data-lang={lang}>{c.text}</code>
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

/**
 * Markdown source → restricted React nodes. Pure; safe to call during a
 * string render (`react-dom/server`) — no DOM, no state.
 */
export function renderMarkdown(text: string | null | undefined): React.ReactNode {
  const src = typeof text === 'string' ? text : '';
  if (!src.trim()) return null;
  return <>{blocks(lexer(src))}</>;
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
