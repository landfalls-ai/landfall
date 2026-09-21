// Composer.test.tsx — feature 20260921-101054 (US2, T027): the multi-line
// box, the reply line, the read-only guard, the new guidance copy, and the
// paste classification/policy helpers. String-rendered (react-dom/server, no
// jsdom); the keyboard and paste handlers are exercised through the pure
// helpers they call.
import { renderToStaticMarkup } from 'react-dom/server';
import {
  COMPOSER_MAX_ROWS,
  Composer,
  HINT,
  PASTE_MAX_BYTES,
  bytesToBase64,
  checkPastePolicy,
  classifyPaste,
  pasteArtifactName,
  replyPreview,
  rowsFor,
} from './Composer';

const noop = (): void => undefined;

describe('<Composer>', () => {
  it('is a textarea with the send and collapse controls', () => {
    const html = renderToStaticMarkup(<Composer onSend={noop} sending={false} />);
    expect(html).toContain('<textarea');
    expect(html).not.toContain('<input');
    expect(html).toContain('rows="1"');
    expect(html).toContain('class="wr-send"');
    expect(html).toContain('Collapse the chat panel');
  });

  it('keeps the try-chip and states the new addressing policy (FR-021 copy)', () => {
    const html = renderToStaticMarkup(<Composer onSend={noop} sending={false} />);
    expect(html).toContain(`try: &quot;${HINT}&quot;`);
    expect(html).toContain('Mention <b>@Beacon</b> to ask');
    expect(html).toContain('a question no one answers gets a reply');
    expect(html).toContain('<b>Org Memory</b>, not here');
    expect(html).not.toContain('answers every message');
  });

  it('renders nothing for a read-only viewer (FR-034)', () => {
    expect(renderToStaticMarkup(<Composer onSend={noop} sending={false} readOnly />)).toBe('');
  });

  it('shows the reply line with a cancel when replyTo is set (FR-015)', () => {
    const html = renderToStaticMarkup(
      <Composer
        onSend={noop}
        sending={false}
        replyTo={{ seq: 12, name: 'Ana', preview: 'the cache stampede started at 10:02' }}
        onCancelReply={noop}
      />,
    );
    expect(html).toContain('replying to');
    expect(html).toContain('<b>Ana</b>');
    expect(html).toContain('the cache stampede started at 10:02');
    expect(html).toContain('aria-label="Cancel reply"');
    const plain = renderToStaticMarkup(<Composer onSend={noop} sending={false} />);
    expect(plain).not.toContain('replying to');
  });

  it('surfaces a send error inline', () => {
    const html = renderToStaticMarkup(<Composer onSend={noop} sending={false} error="changed by someone else" />);
    expect(html).toContain('role="alert"');
    expect(html).toContain('changed by someone else');
  });
});

describe('rowsFor (FR-013)', () => {
  it('grows one row per line, clamped to the max', () => {
    expect(rowsFor('')).toBe(1);
    expect(rowsFor('a\nb\nc')).toBe(3);
    expect(rowsFor(Array(20).fill('x').join('\n'))).toBe(COMPOSER_MAX_ROWS);
  });
});

describe('classifyPaste (FR-014)', () => {
  it('an image file wins over any text', () => {
    expect(classifyPaste('short', [{ type: 'image/png' }])).toBe('image');
    expect(classifyPaste('', [{ type: 'application/pdf' }])).toBeNull();
  });
  it('long or log-like text becomes an artifact; a sentence stays typing', () => {
    expect(classifyPaste('just a line', [])).toBeNull();
    expect(classifyPaste('x'.repeat(1201), [])).toBe('text-block');
    expect(classifyPaste(Array(9).fill('ERROR line').join('\n'), [])).toBe('text-block');
    expect(classifyPaste(Array(8).fill('ok').join('\n'), [])).toBeNull();
  });
});

describe('checkPastePolicy (mirrors libs/artifacts policy)', () => {
  it('accepts allowed types under the cap', () => {
    expect(checkPastePolicy('text/plain', 10)).toBeNull();
    expect(checkPastePolicy('image/png; charset=binary', 10)).toBeNull();
  });
  it('refuses empty, oversized and disallowed pastes with a sentence', () => {
    expect(checkPastePolicy('text/plain', 0)).toMatch(/empty/);
    expect(checkPastePolicy('image/png', PASTE_MAX_BYTES + 1)).toMatch(/5 MiB/);
    expect(checkPastePolicy('image/svg+xml', 10)).toMatch(/not an attachable type/);
  });
});

describe('paste helpers', () => {
  it('names pastes by type and timestamp', () => {
    const at = new Date('2026-09-21T10:11:12.345Z');
    expect(pasteArtifactName('text/plain', at)).toBe('paste-2026-09-21T10-11-12-345.txt');
    expect(pasteArtifactName('image/png', at)).toBe('paste-2026-09-21T10-11-12-345.png');
    expect(pasteArtifactName('image/jpeg', at)).toMatch(/\.jpg$/);
  });
  it('base64-encodes bytes, including a multi-chunk buffer', () => {
    expect(bytesToBase64(new TextEncoder().encode('hello'))).toBe('aGVsbG8=');
    const big = new Uint8Array(0x8000 * 2 + 3).fill(65);
    expect(Buffer.from(bytesToBase64(big), 'base64')).toEqual(Buffer.from(big));
  });
  it('collapses a reply preview to one short line', () => {
    expect(replyPreview('  a\n b  c ')).toBe('a b c');
    expect(replyPreview('x'.repeat(100))).toHaveLength(80);
    expect(replyPreview('x'.repeat(100)).endsWith('…')).toBe(true);
  });
});
