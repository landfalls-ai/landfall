// markdownNodes.test.tsx — feature 20260921-101054-war-room-chat-context
// (T016, research R2). String-rendered with react-dom/server: the lib's Jest
// runs in node with no jsdom.
import { renderToStaticMarkup } from 'react-dom/server';
import {
  estimateLines,
  isSafeHref,
  renderMarkdown,
  splitHeadline,
  unescapeEntities,
  type MarkdownHooks,
  type MarkdownTokens,
} from './markdownNodes';

function md(text: string): string {
  return renderToStaticMarkup(<>{renderMarkdown(text)}</>);
}

describe('renderMarkdown (restricted node tree, never innerHTML)', () => {
  it('renders paragraphs with strong, em, del and inline code', () => {
    const html = md('plain **bold** _em_ ~~gone~~ `x < y`');
    expect(html).toContain('<strong>bold</strong>');
    expect(html).toContain('<em>em</em>');
    expect(html).toContain('<del>gone</del>');
    // the lexer entity-escapes inline code; we hand React the characters and
    // React escapes them once, so the source `<` appears exactly once escaped
    expect(html).toContain('<code>x &lt; y</code>');
    expect(html).not.toContain('&amp;lt;');
  });

  it('shows raw HTML as text instead of interpreting it', () => {
    const html = md('hello <script>alert(1)</script> & <b>bold</b>');
    expect(html).not.toContain('<script>');
    expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
    expect(html).toContain('&lt;b&gt;bold&lt;/b&gt;');
    expect(html).toContain(' &amp; ');
    expect(html).not.toContain('&amp;amp;');
  });

  it('shows a block of HTML as its raw text', () => {
    const html = md('<div onclick="x()">click</div>');
    expect(html).not.toContain('<div');
    expect(html).toContain('&lt;div onclick=&quot;x()&quot;&gt;click&lt;/div&gt;');
  });

  it('keeps https links (new tab, noopener) and strips every other scheme to plain text', () => {
    const ok = md('see [the docs](https://docs.example.com/a "Docs")');
    expect(ok).toContain(
      '<a href="https://docs.example.com/a" title="Docs" rel="noopener noreferrer" target="_blank">the docs</a>',
    );
    const js = md('click [here](javascript:alert(1))');
    expect(js).not.toContain('<a');
    expect(js).not.toContain('javascript:');
    expect(js).toContain('click here');
    const data = md('[x](data:text/html,abc)');
    expect(data).not.toContain('<a');
    const rel = md('[x](/relative)');
    expect(rel).not.toContain('<a');
    const mailto = md('[x](mailto:a@b.c)');
    expect(mailto).not.toContain('<a');
  });

  it('renders fenced code as <pre><code data-lang> with the source untouched', () => {
    const html = md('```ts\nconst x = 1 < 2 && "q";\n```');
    expect(html).toContain(
      '<pre><code data-lang="ts">const x = 1 &lt; 2 &amp;&amp; &quot;q&quot;;</code></pre>',
    );
    const plain = md('```\nno lang\n```');
    expect(plain).toContain('<pre><code>no lang</code></pre>');
  });

  it('renders nested ordered and unordered lists', () => {
    const html = md('- one\n  - nested\n- two\n\n1. a\n2. b');
    expect(html).toContain('<ul><li>one<ul><li>nested</li></ul></li><li>two</li></ul>');
    expect(html).toContain('<ol><li>a</li><li>b</li></ol>');
    expect(md('3. c\n4. d')).toContain('<ol start="3">');
  });

  it('renders a heading as strong text, never an hN', () => {
    const html = md('# Root cause\n\nbody');
    expect(html).not.toMatch(/<h[1-6]/);
    expect(html).toContain('<p class="wr-md-heading"><strong>Root cause</strong></p>');
    expect(html).toContain('<p>body</p>');
  });

  it('renders blockquote, hr and hard breaks', () => {
    const html = md('> quoted\n\n---\n\nline  \nbreak');
    expect(html).toContain('<blockquote><p>quoted</p></blockquote>');
    expect(html).toContain('<hr/>');
    expect(html).toContain('line<br/>break');
  });

  it('falls back to raw text for tables and images', () => {
    const table = md('| a | b |\n|---|---|\n| 1 | 2 |');
    expect(table).not.toContain('<table');
    expect(table).toContain('| a | b |');
    const img = md('look ![alt](https://x.y/i.png)');
    expect(img).not.toContain('<img');
    expect(img).toContain('![alt](https://x.y/i.png)');
  });

  it('renders nothing for empty input', () => {
    expect(md('')).toBe('');
    expect(md('   \n')).toBe('');
    expect(renderMarkdown(undefined)).toBeNull();
  });
});

describe('renderMarkdown hooks (a document host: the second brain wiki)', () => {
  const hooks: MarkdownHooks = {
    // A stand-in for a wiki link: `@@name@@` becomes an in-app anchor.
    text: (text) => {
      const parts = text.split(/@@([a-z-]+)@@/);
      if (parts.length === 1) return undefined;
      return parts.map((part, i) => (i % 2 === 1 ? <a key={i} href={`/page/${part}`}>{part}</a> : part));
    },
    verbatim: (text) => text.replace(/@@([a-z-]+)@@/g, '[[$1]]'),
    block: (token, at, ctx) => {
      if (token.type === 'heading') {
        const h = token as MarkdownTokens.Heading;
        return (
          <h3 key={at.key} id={`h-${h.text.toLowerCase().replace(/\W+/g, '-')}`}>
            {ctx.inline(h.tokens)}
          </h3>
        );
      }
      if (token.type === 'hr') return null;
      if (token.type === 'code') return <div key={at.key} data-next={at.siblings[at.index + 1]?.type ?? 'none'}>{ctx.fallback(token, 0)}</div>;
      return undefined;
    },
  };
  const doc = (text: string): string => renderToStaticMarkup(<>{renderMarkdown(text, hooks)}</>);

  it('with no hooks the output is what it always was', () => {
    const src = '# Title\n\nsee @@pool@@ and `@@pool@@`\n\n---';
    expect(md(src)).toBe('<p class="wr-md-heading"><strong>Title</strong></p><p>see @@pool@@ and <code>@@pool@@</code></p><hr/>');
  });

  it('a text hook replaces runs of plain text, and code is shown as written', () => {
    const html = doc('see @@pool@@ in **@@gate@@** and `@@pool@@`\n\n```\n@@pool@@\n```');
    expect(html).toContain('see <a href="/page/pool">pool</a> in <strong><a href="/page/gate">gate</a></strong> and <code>[[pool]]</code>');
    expect(html).toContain('<pre><code>[[pool]]</code></pre>');
  });

  it('a text hook never nests a link inside a link', () => {
    const html = doc('[read @@pool@@ here](https://docs.example.com/@@pool@@)');
    expect(html).toBe('<p><a href="https://docs.example.com/[[pool]]" rel="noopener noreferrer" target="_blank">read [[pool]] here</a></p>');
  });

  it('a block hook takes a block over, drops one, or leaves it to the default', () => {
    const html = doc('## What it says\n\nbody @@pool@@\n\n---\n\n```\nx\n```\n\n> quoted');
    expect(html).toContain('<h3 id="h-what-it-says">What it says</h3>');
    expect(html).toContain('<p>body <a href="/page/pool">pool</a></p>');
    expect(html).not.toContain('<hr');
    // The hook saw its neighbours and reused the default rendering inside its own wrapper.
    expect(html).toContain('<div data-next="space"><pre><code>x</code></pre></div>');
    expect(html).toContain('<blockquote><p>quoted</p></blockquote>');
  });

  it('hooks do not loosen anything: HTML stays text and only web links open', () => {
    const html = doc('<script>alert(1)</script>\n\n<img src=x onerror=alert(1)> [x](javascript:alert(1)) [y](data:text/html,1)\n\n## <b onclick="x()">t</b>');
    expect(html).not.toMatch(/<script|<img|<b |href="javascript|href="data/);
    expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
    expect(html).toContain('&lt;img src=x onerror=alert(1)&gt; x y');
  });
});

describe('helpers', () => {
  it('isSafeHref accepts only http(s)', () => {
    expect(isSafeHref('https://a.b')).toBe(true);
    expect(isSafeHref('HTTP://a.b/c?d=1')).toBe(true);
    expect(isSafeHref('javascript:alert(1)')).toBe(false);
    expect(isSafeHref('ftp://a.b')).toBe(false);
    expect(isSafeHref('')).toBe(false);
    expect(isSafeHref(undefined)).toBe(false);
  });
  it('unescapeEntities reverses the five the lexer emits', () => {
    expect(unescapeEntities('&lt;a&gt; &amp; &quot;q&quot; &#39;s&#39;')).toBe('<a> & "q" \'s\'');
  });
  it('splitHeadline takes the first paragraph', () => {
    expect(splitHeadline('one line')).toEqual({ head: 'one line', rest: '' });
    expect(splitHeadline('head\n\nrest a\n\nrest b')).toEqual({
      head: 'head',
      rest: 'rest a\n\nrest b',
    });
  });
  it('estimateLines counts source lines and long-line wraps', () => {
    expect(estimateLines('')).toBe(0);
    expect(estimateLines('a\nb\nc')).toBe(3);
    expect(estimateLines('x'.repeat(200), 90)).toBe(3);
  });
});
