// ContextStrip.test.tsx — the context chips (feature 20260921-101054,
// FR-022/FR-023/FR-034). String-rendered under the node environment.
import { renderToStaticMarkup } from 'react-dom/server';
import type { RoomAttachment } from '../lib/projections/attachments';
import { ContextStrip, attachmentLabel } from './ContextStrip';

const attachments: RoomAttachment[] = [
  { seq: 4, kind: 'component', ref: { elementId: 'el-1' }, label: 'checkout-api', by: { humanActorId: 'u-maya', displayName: 'Maya' } },
  { seq: 7, kind: 'window', ref: { since: '2026-09-21T10:00:00Z', until: '2026-09-21T12:00:00Z' }, label: '', by: { humanActorId: 'u-ria' } },
  { seq: 9, kind: 'repo', ref: { owner: 'acme', repo: 'shop' }, label: 'acme/shop', by: { humanActorId: 'u-maya', displayName: 'Maya' }, stale: true },
];

describe('<ContextStrip>', () => {
  it('renders nothing when there is nothing attached', () => {
    expect(renderToStaticMarkup(<ContextStrip attachments={[]} onDetach={() => undefined} />)).toBe('');
  });

  it('renders one chip per attachment with its kind, label and who attached it', () => {
    const html = renderToStaticMarkup(<ContextStrip attachments={attachments} onDetach={() => undefined} />);
    expect(html).toContain('data-testid="context-strip"');
    expect(html).toContain('data-count="3"');
    expect(html).toContain('data-kind="component"');
    expect(html).toContain('checkout-api');
    expect(html).toContain('by Maya');
    // A window with no server label shows its bounds; a nameless actor is "someone".
    expect(html).toContain('data-kind="window"');
    expect(html).toContain('→');
    expect(html).toContain('by someone');
  });

  it('marks a stale chip and keeps it', () => {
    const html = renderToStaticMarkup(<ContextStrip attachments={attachments} />);
    expect(html).toContain('is-stale');
    expect(html).toContain('>stale<');
    expect(html).toContain('acme/shop');
  });

  it('offers a remove control to a writer and none to a read-only viewer (FR-034)', () => {
    const writer = renderToStaticMarkup(<ContextStrip attachments={attachments} onDetach={() => undefined} />);
    expect(writer).toContain('aria-label="Remove checkout-api"');
    const viewer = renderToStaticMarkup(<ContextStrip attachments={attachments} readOnly onDetach={() => undefined} />);
    expect(viewer).not.toContain('wr-ctxstrip-remove');
    expect(viewer).toContain('checkout-api');
    // No handler wired: no control either, rather than a dead button.
    expect(renderToStaticMarkup(<ContextStrip attachments={attachments} />)).not.toContain('wr-ctxstrip-remove');
  });

  it('compact mode drops the group label and the attribution, keeps the chips', () => {
    const html = renderToStaticMarkup(<ContextStrip attachments={attachments} compact onDetach={() => undefined} />);
    expect(html).toContain('data-testid="context-strip-compact"');
    expect(html).toContain('wr-ctxstrip--compact');
    expect(html).not.toContain('wr-ctxstrip-label');
    expect(html).not.toContain('wr-ctxstrip-by');
    expect(html).not.toContain('>by Maya<');
    expect(html).toContain('checkout-api');
  });

  it('dims a chip whose removal is in flight and disables its control', () => {
    const html = renderToStaticMarkup(<ContextStrip attachments={attachments} onDetach={() => undefined} pendingSeqs={new Set([4])} />);
    expect(html).toMatch(/is-pending[^>]*data-seq="4"/);
    expect(html).toMatch(/aria-label="Remove checkout-api"[^>]*disabled/);
  });
});

describe('attachmentLabel', () => {
  it('prefers the server label and falls back to the ref', () => {
    expect(attachmentLabel({ kind: 'repo', ref: { owner: 'a', repo: 'b' }, label: ' acme/shop ' })).toBe('acme/shop');
    expect(attachmentLabel({ kind: 'repo', ref: { owner: 'a', repo: 'b' }, label: '' })).toBe('a/b');
  });
});
