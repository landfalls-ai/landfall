// Composer.test.tsx — feature 20260921-101054 (US2, T027): the multi-line
// box, the reply line, the read-only guard, the new guidance copy, and the
// paste classification/policy helpers. String-rendered (react-dom/server, no
// jsdom); the keyboard and paste handlers are exercised through the pure
// helpers they call.
import { renderToStaticMarkup } from 'react-dom/server';
import {
  ATTACH_MENU_MAX,
  AttachMenu,
  COMPOSER_MAX_ROWS,
  COMPOSER_PLACEHOLDER,
  Composer,
  HINT,
  PASTE_MAX_BYTES,
  STEER_FOCUS_MAX,
  bytesToBase64,
  checkPastePolicy,
  classifyPaste,
  customWindow,
  filterEntities,
  parseSteering,
  pasteArtifactName,
  replyPreview,
  rowsFor,
  screenPastedImages,
  windowPreset,
} from './Composer';
import { buildContextEntities, type ContextEntities } from './hooks/useContextEntities';

const noop = (): void => undefined;

const context: ContextEntities = buildContextEntities({
  currentIncident: 'inc-now',
  elements: [
    { id: 'el-1', title: 'checkout-api', elementType: 'service', status: 'active' },
    { id: 'el-2', title: 'payments-db', elementType: 'data_store', status: 'active' },
  ],
  sources: {
    attachments: [],
    memoryInPlay: 0,
    integrations: [{ source: 'datadog', connection: 'c-1', label: 'Datadog (prod)' }],
    repos: [{ owner: 'acme', repo: 'shop' }],
    listening: true,
  },
  incidents: [
    { id: 'inc-now', createdAt: '', title: 'this one', status: 'open', severity: null, category: null, categoryConfirmed: false },
    { id: 'inc-old', createdAt: '', displayId: 'Acme 41', title: 'Checkout 5xx after deploy', status: 'resolved', severity: null, category: null, categoryConfirmed: false },
  ],
  artifacts: [{ artifactId: 'art-1', filename: 'paste-1.txt' }],
  // Well in the past, whatever the clock says when this runs.
  triggeredAt: '2026-01-01T10:00:00.000Z',
});

describe('<Composer>', () => {
  it('is a textarea with the send control and no second collapse chevron (T042)', () => {
    const html = renderToStaticMarkup(<Composer onSend={noop} sending={false} />);
    expect(html).toContain('<textarea');
    expect(html).not.toContain('<input');
    expect(html).toContain('rows="1"');
    expect(html).toContain('class="wr-send"');
    // The room bar holds the one collapse control.
    expect(html).not.toContain('Collapse the chat panel');
    expect(html).not.toContain('wr-collapse-btn');
  });

  it('a short placeholder that fits a phone (T042)', () => {
    const html = renderToStaticMarkup(<Composer onSend={noop} sending={false} />);
    expect(COMPOSER_PLACEHOLDER).toBe('Message the room, @ to mention');
    expect(html).toContain(`placeholder="${COMPOSER_PLACEHOLDER}"`);
    expect(html).not.toContain('reshape the canvas');
  });

  it('shows the try suggestion only while the stream is empty (T042)', () => {
    const empty = renderToStaticMarkup(<Composer onSend={noop} sending={false} showTry />);
    expect(empty).toContain(`try: &quot;${HINT}&quot;`);
    const busy = renderToStaticMarkup(<Composer onSend={noop} sending={false} />);
    expect(busy).not.toContain('try:');
  });

  it('has no footer and no InfoTip: how Beacon answers is in the room bar\'s Beacon popover (FR-021 copy, T042, SC-005)', () => {
    const html = renderToStaticMarkup(<Composer onSend={noop} sending={false} />);
    expect(html).not.toContain('About messaging the room');
    expect(html).not.toContain('wr-composer-tip');
    expect(html).not.toContain('wr-composer-guidance');
    expect(html).not.toContain('Mention <b>@Beacon</b>');
  });

  it('holds the send button\'s place but does not draw it until there is something to send', () => {
    const html = renderToStaticMarkup(<Composer onSend={noop} sending={false} />);
    // Hidden (and so unreachable), still disabled: nothing to send.
    expect(html).toMatch(/<button[^>]*class="wr-send"[^>]*disabled=""[^>]*hidden=""|<button[^>]*class="wr-send"[^>]*hidden=""[^>]*disabled=""/);
    const css = (): string => {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const fs = require('node:fs') as typeof import('node:fs');
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const path = require('node:path') as typeof import('node:path');
      return fs.readFileSync(path.join(__dirname, 'warroom.css'), 'utf8');
    };
    // The author `display` would otherwise beat the browser's `[hidden]`, so the rule hides it by visibility and keeps the space.
    expect(css()).toMatch(/\.wr-send\[hidden\]\s*\{[^}]*visibility:\s*hidden/);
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

describe('<Composer> attach control (FR-022)', () => {
  it('shows the + control only when the room supplies context and an attach handler', () => {
    const with_ = renderToStaticMarkup(<Composer onSend={noop} sending={false} context={context} onAttach={noop} />);
    expect(with_).toContain('aria-label="Add context"');
    expect(with_).toContain('aria-haspopup="menu"');
    // Closed by default: the menu is not in the tree.
    expect(with_).not.toContain('data-testid="attach-menu"');
    const without = renderToStaticMarkup(<Composer onSend={noop} sending={false} />);
    expect(without).not.toContain('aria-label="Add context"');
  });
});

describe('<AttachMenu>', () => {
  it('lists the six kinds at the root with how many of each are available', () => {
    const html = renderToStaticMarkup(<AttachMenu context={context} onAttach={noop} onClose={noop} />);
    expect(html).toContain('data-testid="attach-menu"');
    for (const label of ['Repository', 'Component', 'Source', 'Time window', 'Artifact', 'Past incident']) expect(html).toContain(label);
    expect(html).toContain('>2<'); // two components
  });

  it('offers the window presets, "since the trigger" enabled only with a trigger time, and a custom range', () => {
    const html = renderToStaticMarkup(<AttachMenu context={context} onAttach={noop} onClose={noop} initialLevel="window" />);
    expect(html).toContain('Last 30 minutes');
    expect(html).toContain('Last 2 hours');
    expect(html).toContain('Since the trigger');
    expect(html).not.toMatch(/<button[^>]*disabled[^>]*><span>Since the trigger/);
    expect(html).toContain('type="datetime-local"');
    expect(html).toContain('Attach range');
    const noTrigger = renderToStaticMarkup(<AttachMenu context={{ ...context, triggeredAt: undefined }} onAttach={noop} onClose={noop} initialLevel="window" />);
    expect(noTrigger).toMatch(/<button[^>]*disabled[^>]*title="The room has no trigger time yet"/);
  });

  it('lists one kind\'s items, with a title search for past incidents', () => {
    const past = renderToStaticMarkup(<AttachMenu context={context} onAttach={noop} onClose={noop} initialLevel="past_incident" />);
    expect(past).toContain('Search past incidents by title');
    expect(past).toContain('Acme 41 · Checkout 5xx after deploy');
    expect(past).not.toContain('this one'); // the room's own incident is not a past incident
    const repos = renderToStaticMarkup(<AttachMenu context={context} onAttach={noop} onClose={noop} initialLevel="repo" />);
    expect(repos).toContain('acme/shop');
    const empty = renderToStaticMarkup(<AttachMenu context={{ ...context, artifacts: [] }} onAttach={noop} onClose={noop} initialLevel="artifact" />);
    expect(empty).toContain('Nothing to attach');
  });
});

describe('windowPreset / customWindow', () => {
  const now = new Date('2026-09-21T12:00:00.000Z');
  it('turns a preset into absolute bounds ending now', () => {
    expect(windowPreset('last-30m', now)).toEqual({ kind: 'window', ref: { since: '2026-09-21T11:30:00.000Z', until: '2026-09-21T12:00:00.000Z' }, label: 'Last 30 minutes' });
    expect(windowPreset('last-2h', now)?.ref).toEqual({ since: '2026-09-21T10:00:00.000Z', until: '2026-09-21T12:00:00.000Z' });
    expect(windowPreset('since-trigger', now, '2026-09-21T09:15:00.000Z')?.ref).toEqual({ since: '2026-09-21T09:15:00.000Z', until: '2026-09-21T12:00:00.000Z' });
  });
  it('refuses "since the trigger" with no, an unparseable, or a future trigger time', () => {
    expect(windowPreset('since-trigger', now)).toBeNull();
    expect(windowPreset('since-trigger', now, 'nope')).toBeNull();
    expect(windowPreset('since-trigger', now, '2026-09-22T00:00:00.000Z')).toBeNull();
  });
  it('accepts an ordered custom range and refuses a reversed or empty one', () => {
    expect(customWindow('2026-09-21T10:00', '2026-09-21T11:00')?.kind).toBe('window');
    expect(customWindow('2026-09-21T11:00', '2026-09-21T10:00')).toBeNull();
    expect(customWindow('', '2026-09-21T10:00')).toBeNull();
  });
});

describe('filterEntities', () => {
  it('matches by name, prefix first, capped', () => {
    const names = filterEntities(context.components, 'pay').map((e) => e.name);
    expect(names).toEqual(['payments-db']);
    const many = Array.from({ length: 30 }, (_, i) => ({ id: `x${i}`, name: `svc-${i}`, kind: 'component' as const, attach: { kind: 'component' as const, ref: { elementId: `x${i}` } } }));
    expect(filterEntities(many, '')).toHaveLength(ATTACH_MENU_MAX);
  });
});

describe('parseSteering (FR-027)', () => {
  it('reads the focus from "@Beacon focus on …" and its synonyms, case-insensitively', () => {
    expect(parseSteering('@Beacon focus on the 13:58 deploy')).toBe('the 13:58 deploy');
    expect(parseSteering('@beacon, look at   the cache tier')).toBe('the cache tier');
    expect(parseSteering('@Agent: check origin latency')).toBe('origin latency');
    expect(parseSteering('  @Beacon start with the CDN\nthen the origin')).toBe('the CDN then the origin');
  });
  it('is null for anything else', () => {
    expect(parseSteering('Beacon focus on x')).toBeNull(); // not a mention
    expect(parseSteering('@Beacon what changed?')).toBeNull(); // a question, not steering
    expect(parseSteering('please @Beacon focus on x')).toBeNull(); // not at the start
    expect(parseSteering('@Beacon focus on   ')).toBeNull(); // no focus
    expect(parseSteering('@Beaconfocus on x')).toBeNull(); // word boundary
  });
  it('caps the focus at 500 chars', () => {
    expect(parseSteering(`@Beacon focus on ${'x'.repeat(900)}`)).toHaveLength(STEER_FOCUS_MAX);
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

// 2026-09-21 review (non-blocking): `onPaste` used to call `file.arrayBuffer()`
// on every pasted image BEFORE checking `file.size` against the policy — this
// covers the fix, screened purely by `type`/`size`, with no real File/DOM.
describe('screenPastedImages (FR-014, 2026-09-21 review)', () => {
  it('accepts every in-policy image and reports no problem', () => {
    const files = [{ type: 'image/png', size: 10 }, { type: 'image/jpeg', size: 20 }];
    expect(screenPastedImages(files)).toEqual({ accepted: files, problem: null });
  });

  it('rejects an over-the-limit image WITHOUT needing its bytes read — the size alone decides', () => {
    const oversized = { type: 'image/png', size: PASTE_MAX_BYTES + 1 };
    const result = screenPastedImages([oversized]);
    expect(result.accepted).toEqual([]);
    expect(result.problem).toMatch(/5 MiB/);
  });

  it('skips a non-image file and reports the FIRST rejection when several fail', () => {
    const ok = { type: 'image/png', size: 10 };
    const tooBig = { type: 'image/png', size: PASTE_MAX_BYTES + 1 };
    const disallowed = { type: 'image/svg+xml', size: 10 };
    const notAnImage = { type: 'text/plain', size: 10 };
    const result = screenPastedImages([tooBig, ok, disallowed, notAnImage]);
    expect(result.accepted).toEqual([ok]);
    expect(result.problem).toMatch(/5 MiB/);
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
