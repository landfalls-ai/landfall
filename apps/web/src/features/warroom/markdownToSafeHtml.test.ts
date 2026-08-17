import { markdownToHtml, wrapMarkdownDocument } from './markdownToSafeHtml';

describe('markdownToHtml (feature 115, US1, SC-001)', () => {
  it('renders a heading with actual formatting, not literal "#" characters', () => {
    const html = markdownToHtml('# Incident summary');
    expect(html).toContain('<h1>Incident summary</h1>');
    expect(html).not.toContain('# Incident summary');
  });

  it('renders a list as actual <ul>/<li> elements, not literal "-" characters', () => {
    const html = markdownToHtml('- root cause: deploy rollback\n- impact: 5xx spike');
    expect(html).toContain('<ul>');
    expect(html).toContain('<li>root cause: deploy rollback</li>');
    expect(html).toContain('<li>impact: 5xx spike</li>');
  });

  it('renders inline emphasis (bold/italic), not literal "**"/"*" characters', () => {
    const html = markdownToHtml('The **root cause** was a *stale config*.');
    expect(html).toContain('<strong>root cause</strong>');
    expect(html).toContain('<em>stale config</em>');
  });

  it('renders a code block as <pre><code>, not literal backticks', () => {
    const html = markdownToHtml('```\nERROR: pool exhausted\n```');
    expect(html).toContain('<pre>');
    expect(html).toContain('<code>');
    expect(html).toContain('ERROR: pool exhausted');
  });

  it('produces a plain HTML string — never React markup, never a live DOM node', () => {
    const html = markdownToHtml('# Title');
    expect(typeof html).toBe('string');
  });
});

describe('wrapMarkdownDocument (feature 20260817-095429, FR-002)', () => {
  it('declares UTF-8 and keeps non-ASCII text intact', () => {
    const doc = wrapMarkdownDocument(markdownToHtml('Incident Report — core-api · café 🚨'));
    expect(doc).toContain('<meta charset="utf-8">');
    expect(doc).toContain('Incident Report — core-api · café 🚨');
    expect(doc).not.toContain('â€');
  });
  it('carries an inline base stylesheet and no script or external reference', () => {
    const doc = wrapMarkdownDocument('<p>x</p>');
    expect(doc).toContain('<style>');
    expect(doc).toContain('font:14px/1.6');
    expect(doc).not.toContain('<script');
    expect(doc).not.toMatch(/https?:\/\//);
  });
});
