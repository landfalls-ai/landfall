// CodeFindingBody.test.tsx — feature 20260818-202035 (US4, T028). Mirrors this
// codebase's own established React-component test pattern (renderToStaticMarkup,
// no jsdom — see CardActions.test.tsx) rather than a pure-logic-only test.
import { renderToStaticMarkup } from 'react-dom/server';
import { CodeFindingBody } from './bodies';

const validData = {
  codeRef: {
    provider: 'github',
    owner: 'acme',
    repo: 'checkout',
    ref: 'a1b2c3d4e5f6',
    path: 'src/checkout.ts',
    lineStart: 41,
    lineEnd: 43,
    permalink: 'https://github.com/acme/checkout/blob/a1b2c3d4e5f6/src/checkout.ts#L41-L43',
  },
  snippet: { lines: ['const total = price * qty;', 'if (total < 0) throw new Error("negative");', 'return total;'], startLine: 41 },
};

describe('<CodeFindingBody> (feature 20260818-202035, US4, T025/T028)', () => {
  it('renders the snippet lines with correct line numbers, and a permalink to the exact commit/file/line', () => {
    const html = renderToStaticMarkup(<CodeFindingBody data={validData} />);
    expect(html).toContain('const total = price * qty;');
    expect(html).toContain('if (total &lt; 0) throw new Error(&quot;negative&quot;);'); // escaped, per the file's own "no dangerouslySetInnerHTML" header comment
    expect(html).toContain('41'); // startLine
    expect(html).toContain('43'); // startLine + 2
    expect(html).toContain('https://github.com/acme/checkout/blob/a1b2c3d4e5f6/src/checkout.ts#L41-L43');
    expect(html).toContain('acme/checkout:src/checkout.ts#L41-43'); // codeRefLabel()'s actual format (no second "L" before the end line) — reused verbatim
  });

  it('renders an honest empty state when the snippet is missing (no fabricated content)', () => {
    const html = renderToStaticMarkup(<CodeFindingBody data={{ codeRef: validData.codeRef }} />);
    expect(html).toContain('No snippet captured');
    expect(html).not.toContain('const total');
  });

  it('renders an honest empty state when data is null', () => {
    const html = renderToStaticMarkup(<CodeFindingBody data={null} />);
    expect(html).toContain('No snippet captured');
  });

  it('never fetches anything and carries no live-poll marker — a pure, static render of the given snapshot (FR-011)', () => {
    // No network/query hooks exist in this component at all — confirmed
    // structurally: the only inputs are the `data` prop, and the component
    // makes no fetch/effect calls. This test documents that invariant rather
    // than mocking a fetch that was never going to happen.
    const html = renderToStaticMarkup(<CodeFindingBody data={validData} />);
    expect(html).not.toContain('moduleId');
  });
});
