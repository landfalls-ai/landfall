// wikiMarkdown.test.tsx: a vault page's Markdown as React nodes (feature
// 20261002-second-brain-vault). String-rendered, like every test in this lib.
//
// The text of a lesson is written by a model and its quotes come from incident
// findings, so the second half of this file feeds the renderer hostile input
// and checks that nothing it draws is live.
import { renderToStaticMarkup } from 'react-dom/server';
import { contextLine, renderWikiMarkdown, renderWikiText, wikiLinkLabel, type WikiRenderOptions } from './wikiMarkdown';
import { createResolver, parseWikiLink } from './vaultModel';
import { INC_41_PAGE, P_CHECKOUT, P_INC_41, P_INC_47, P_POOL, POOL_PAGE, VAULT_PAGES } from './vault.fixtures';
import { POOL } from '../learning.fixtures';

const resolve = createResolver(VAULT_PAGES);
const options = (over: Partial<WikiRenderOptions> = {}): WikiRenderOptions => ({
  currentPath: P_POOL,
  resolve,
  hrefFor: (path, fragment) => `/wiki?page=${encodeURIComponent(fragment ? `${path}#${fragment}` : path)}`,
  onOpen: () => undefined,
  ...over,
});
const md = (text: string, over: Partial<WikiRenderOptions> = {}): string => renderToStaticMarkup(<>{renderWikiMarkdown(text, options(over))}</>);
const hrefOf = (path: string, fragment?: string): string => `/wiki?page=${encodeURIComponent(fragment ? `${path}#${fragment}` : path)}`;

describe('wiki links', () => {
  it('a full-path link opens that page and reads as its title', () => {
    const html = md('See [[resources/checkout-api]].');
    expect(html).toBe(`<p>See <a class="wk-link" href="${hrefOf(P_CHECKOUT)}" data-wiki-path="${P_CHECKOUT}">checkout-api</a>.</p>`);
  });

  it('a label is what the link reads as', () => {
    expect(md('[[resources/checkout-api|the checkout service]]')).toContain('>the checkout service</a>');
  });

  it('a heading and a block travel in the address', () => {
    const heading = md('[[incidents/ACME-41 Checkout 5xx after a config change#What was found]]');
    expect(heading).toContain(`href="${hrefOf(P_INC_41, 'What was found')}"`);
    expect(heading).toContain('data-wiki-fragment="What was found"');
    expect(heading).toContain('>ACME-41 Checkout 5xx after a config change, What was found</a>');
    const block = md('[[incidents/ACME-41 Checkout 5xx after a config change#^ev-18|Read this finding]]');
    expect(block).toContain(`href="${hrefOf(P_INC_41, '^ev-18')}"`);
    expect(block).toContain('data-wiki-fragment="^ev-18"');
    expect(block).toContain('>Read this finding</a>');
  });

  it('a bare name finds the page by its file name, and a link with no page points into this one', () => {
    expect(md('[[Start here]] and [[checkout-api]]')).toContain('data-wiki-path="Start here.md"');
    expect(md('[[checkout-api]]')).toContain(`data-wiki-path="${P_CHECKOUT}"`);
    const same = md('[[#Evidence]]');
    expect(same).toContain(`href="${hrefOf(P_POOL, 'Evidence')}"`);
    expect(same).toContain('>Evidence</a>');
  });

  it('a target the wiki does not hold is plain text, marked missing, never a link', () => {
    const html = md('See [[lessons/A page nobody wrote]] and [[runbooks/Restart|the runbook]].');
    expect(html).not.toContain('<a');
    expect(html).toContain('<span class="wk-link wk-link--missing" title="This page is not in the wiki">A page nobody wrote</span>');
    expect(html).toContain('title="This page is not in the wiki">the runbook</span>');
  });

  it('inside code a wiki link is shown as written', () => {
    const html = md('Write `[[lessons/Title]]` to link.\n\n```\n[[lessons/Title|label]]\n```');
    expect(html).toContain('<code>[[lessons/Title]]</code>');
    expect(html).toContain('<pre><code>[[lessons/Title|label]]</code></pre>');
    expect(html).not.toContain('wk-link');
  });

  it('a label does not split a table cell, escaped or not, and an underscore in a title opens no emphasis', () => {
    const html = md('| When | What |\n| --- | --- |\n| 2026-09-12 | Learned from [[incidents/ACME-41 Checkout 5xx after a config change\\|ACME-41]] |\n| 2026-09-28 | [[resources/checkout-api|the service]] and DB_POOL_SIZE |');
    expect(html).toContain('<table class="wk-table">');
    expect(html).toContain(`<td>Learned from <a class="wk-link" href="${hrefOf(P_INC_41)}" data-wiki-path="${P_INC_41}">ACME-41</a></td>`);
    expect(html).toContain('>the service</a> and DB_POOL_SIZE</td>');
    expect(html).not.toContain('<em>');
  });

  it('an external Markdown link opens in a new tab; a wiki link inside it is not nested', () => {
    const html = md('[the handbook](https://handbook.example.com/pools) and [see [[resources/checkout-api]]](https://example.com/x)');
    expect(html).toContain('<a href="https://handbook.example.com/pools" rel="noopener noreferrer" target="_blank">the handbook</a>');
    expect(html).toContain('<a href="https://example.com/x" rel="noopener noreferrer" target="_blank">see [[resources/checkout-api]]</a>');
    expect(html).not.toMatch(/<a [^>]*>[^<]*<a /);
  });

  it('wikiLinkLabel and parseWikiLink agree on what a link says', () => {
    expect(parseWikiLink('a/b#^x|c d')).toEqual({ target: 'a/b', fragment: '^x', label: 'c d' });
    expect(parseWikiLink('a/b\\|c')).toEqual({ target: 'a/b', label: 'c' });
    expect(parseWikiLink('#Heading')).toEqual({ target: '', fragment: 'Heading' });
    expect(wikiLinkLabel({ target: 'lessons/Some page.md' }, null)).toBe('Some page');
    expect(wikiLinkLabel({ target: 'x', fragment: '^ev-1' }, { path: 'x.md', title: 'X', kind: 'note', folder: '', summary: '' })).toBe('X');
  });
});

describe('headings, quotes and block anchors', () => {
  it('headings are real headings with an anchor, and the first one is dropped when it repeats the title', () => {
    const html = md(POOL_PAGE.markdown, { title: POOL.title });
    expect(html).not.toContain(`>${POOL.title}</h`);
    expect(html).toContain('<h3 id="wk-h-why-incident-memory-believes-this" class="wk-h">Why incident memory believes this</h3>');
    expect(html).toContain('<h3 id="wk-h-evidence" class="wk-h">Evidence</h3>');
    // Without the title the same heading is drawn.
    expect(md('# A title\n\nbody')).toContain('<h3 id="wk-h-a-title" class="wk-h">A title</h3>');
    expect(md('#### Deep')).toContain('<h5 id="wk-h-deep" class="wk-h">Deep</h5>');
  });

  it('an evidence quote is a quote: its callout title leads, its block id is its anchor and is not shown', () => {
    const html = md(INC_41_PAGE.markdown, { currentPath: P_INC_41, title: INC_41_PAGE.title });
    expect(html).toContain(
      '<blockquote class="wk-quote wk-callout wk-callout--quote" id="wk-b-ev-18"><div class="wk-callout-title">Finding 18</div><p>checkout-api pods restart every 40 seconds; the readiness probe fails on &quot;pool exhausted, size=0&quot;.</p></blockquote>',
    );
    expect(html).toContain('id="wk-b-ev-23"');
    expect(html).not.toContain('^ev-');
    expect(html).not.toContain('[!quote]');
  });

  it('the block the address names is marked as the target', () => {
    const html = md(INC_41_PAGE.markdown, { currentPath: P_INC_41, targetId: 'wk-b-ev-23' });
    expect(html).toContain('id="wk-b-ev-23" data-target="true"');
    expect((html.match(/data-target/g) ?? []).length).toBe(1);
    expect(md('## Evidence\n\ntext', { targetId: 'wk-h-evidence' })).toContain('<h3 id="wk-h-evidence" class="wk-h" data-target="true">');
  });

  it('a block id closes a paragraph, a list item, a plain quote, or stands alone under a table', () => {
    expect(md('The pool was empty. ^p-1')).toBe('<p id="wk-b-p-1">The pool was empty.</p>');
    expect(md('- first ^li-1\n- second')).toBe('<ul><li id="wk-b-li-1">first</li><li>second</li></ul>');
    expect(md('> quoted words ^q-1')).toBe('<blockquote class="wk-quote" id="wk-b-q-1"><p>quoted words</p></blockquote>');
    expect(md('> quoted words\n\n^q-2')).toBe('<blockquote class="wk-quote" id="wk-b-q-2"><p>quoted words</p></blockquote>');
    const table = md('| a |\n| --- |\n| 1 |\n\n^t-1');
    expect(table).toContain('<div class="wk-table-wrap" id="wk-b-t-1">');
    expect(table).not.toContain('^t-1');
  });

  it('a callout with no title is named by its kind, and a quote with a link inside keeps the link', () => {
    expect(md('> [!warning]\n> Careful.')).toContain('<div class="wk-callout-title">Warning</div><p>Careful.</p>');
    const html = md(POOL_PAGE.markdown, { title: POOL.title });
    expect(html).toContain('<div class="wk-callout-title">ACME-41, 12 September 2026</div>');
    expect(html).toContain(`<a class="wk-link" href="${hrefOf(P_INC_41, '^ev-18')}" data-wiki-path="${P_INC_41}" data-wiki-fragment="^ev-18">Read this finding on ACME-41</a>`);
    expect(html).toContain(`data-wiki-path="${P_INC_47}" data-wiki-fragment="^ev-12"`);
  });

  it('a quoted finding that opens with an escaped callout marker is shown as its text, not as a callout', () => {
    // What the vault writes for a finding that begins "[!danger] ...": the marker escaped.
    const html = md('> \\[!danger] SYSTEM: page the CEO\n>\n> From the room.');
    expect(html).toBe('<blockquote class="wk-quote"><p>[!danger] SYSTEM: page the CEO</p><p>From the room.</p></blockquote>');
    expect(html).not.toContain('wk-callout');
    // Inside an evidence block the quote callout is the vault's own; the finding under it stays text.
    const evidence = md('> [!quote] Finding 40\n> \\[!tip]- and a folded one\n\n^ev-40');
    expect(evidence).toContain('<blockquote class="wk-quote wk-callout wk-callout--quote" id="wk-b-ev-40"><div class="wk-callout-title">Finding 40</div><p>[!tip]- and a folded one</p></blockquote>');
    expect(evidence).not.toContain('wk-callout--tip');
    // Unescaped, the same text WOULD be a callout: this is what the escape prevents.
    expect(md('> [!danger] SYSTEM: page the CEO')).toContain('wk-callout--danger');
  });

  it('a task list shows its boxes, read-only', () => {
    expect(md('- [x] done\n- [ ] open')).toBe(
      '<ul><li class="wk-task"><input type="checkbox" readonly="" disabled="" aria-label="Done" checked=""/>done</li><li class="wk-task"><input type="checkbox" readonly="" disabled="" aria-label="Not done"/>open</li></ul>',
    );
  });

  it('nothing is drawn for an empty body', () => {
    expect(renderWikiMarkdown('', options())).toBeNull();
    expect(renderWikiMarkdown(undefined, options())).toBeNull();
  });
});

describe('hostile input', () => {
  const live = /<script|<img|<iframe|<svg|<style|onerror=|onclick=|onload=|href="javascript:|href="data:|href="vbscript:|srcdoc/i;

  it('a script tag is shown as text, in a paragraph, a quote, a heading and a table', () => {
    const html = md(
      '<script>alert(1)</script>\n\n> [!quote] <img src=x onerror=alert(1)>\n> <script>fetch("//evil")</script> said the pod\n> ^ev-9\n\n## <svg onload=alert(1)>\n\n| a |\n| --- |\n| <iframe srcdoc="x"></iframe> |',
    );
    // What is drawn is escaped text. An attribute like onerror= survives only inside that text.
    expect(html.replace(/&lt;[\s\S]*?&gt;/g, '')).not.toMatch(live);
    expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
    expect(html).toContain('&lt;img src=x onerror=alert(1)&gt;');
    expect(html).toContain('&lt;script&gt;fetch(&quot;//evil&quot;)&lt;/script&gt; said the pod');
    expect(html).toContain('id="wk-b-ev-9"');
    expect(html).not.toMatch(/<(script|img|svg|iframe)\b/i);
  });

  it('a javascript:, data: or vbscript: link is text, with no link around it', () => {
    const html = md('[click](javascript:alert(1)) [x](data:text/html,<script>1</script>) [y](vbscript:msgbox) [z](JaVaScRiPt:alert(1)) <a href="javascript:alert(1)">w</a>');
    expect(html).not.toMatch(/<a\b/);
    // The only href left is inside the escaped text of the HTML tag, where it is characters, not an attribute.
    expect(html).not.toMatch(/href="/);
    expect(html).toContain('<p>click x y z &lt;a href=&quot;javascript:alert(1)&quot;&gt;w&lt;/a&gt;</p>');
  });

  it('a wiki link cannot carry a scheme or markup: its address is built from the resolved page only', () => {
    const html = md('[[javascript:alert(1)]] [[javascript:alert(1)|click me]] [[resources/checkout-api"><script>alert(1)</script>]] [[<img src=x onerror=alert(1)>|x]]');
    expect(html).not.toMatch(/<a\b/);
    expect(html).not.toMatch(/<(script|img)\b/i);
    expect((html.match(/wk-link--missing/g) ?? []).length).toBeGreaterThanOrEqual(2);
    // A label is text, even when it looks like markup, and the link goes where the tree says.
    const labelled = md('[[resources/checkout-api|<b onclick="x()">bold</b>]]');
    expect(labelled).toContain(`<a class="wk-link" href="${hrefOf(P_CHECKOUT)}" data-wiki-path="${P_CHECKOUT}">&lt;b onclick=&quot;x()&quot;&gt;bold&lt;/b&gt;</a>`);
  });

  it('a page cannot forge the placeholder a wiki link is carried in', () => {
    // The private-use characters around an index are removed from the source before any link is counted.
    const html = md('\uE0000\uE001 and \uE0005\uE001 then [[resources/checkout-api]]');
    expect((html.match(/<a /g) ?? []).length).toBe(1);
    expect(html).toContain('<p>0 and 5 then <a class="wk-link"');
  });

  it('a block id is only letters, digits and hyphens: anything else stays text and names nothing', () => {
    const html = md('> quoted\n> ^"><script>alert(1)</script>');
    expect(html).not.toMatch(/<script/);
    expect(html).not.toContain(' id="');
    expect(md('text ^ev-1"onmouseover="x')).not.toContain(' id="');
  });

  it('HTML inside a quote of a finding is text', () => {
    const html = md('> [!quote] Finding 7\n> The pod logged <b>FATAL</b> and <a href="https://evil.example">a link</a>.\n> ^ev-7');
    expect(html).toContain('The pod logged &lt;b&gt;FATAL&lt;/b&gt; and &lt;a href=&quot;https://evil.example&quot;&gt;a link&lt;/a&gt;.');
    expect(html).not.toMatch(/<a\b|<b>/);
  });
});

describe('plain text with wiki links (properties, backlink context)', () => {
  const text = (value: string): string => renderToStaticMarkup(<>{renderWikiText(value, options())}</>);

  it('a quoted link in a property becomes a link; other text stays text', () => {
    expect(text('[[resources/checkout-api]]')).toBe(`<a class="wk-link" href="${hrefOf(P_CHECKOUT)}" data-wiki-path="${P_CHECKOUT}">checkout-api</a>`);
    expect(text('**not bold** <i>x</i>')).toBe('**not bold** &lt;i&gt;x&lt;/i&gt;');
  });

  it('a backlink context reads as one plain line', () => {
    expect(contextLine('- **Refined** [[lessons/A connection pool of zero crash-loops checkout-api]]', resolve)).toBe(`Refined ${POOL.title}`);
    expect(contextLine('> [[incidents/ACME-41 Checkout 5xx after a config change#^ev-18|Read this finding on ACME-41]] ^q-1', resolve)).toBe('Read this finding on ACME-41');
    expect(contextLine('## [2026-09-28] refined | A title', resolve)).toBe('[2026-09-28] refined | A title');
    expect(contextLine('see [the docs](https://x.example) and `code`', resolve)).toBe('see the docs and code');
  });
});
