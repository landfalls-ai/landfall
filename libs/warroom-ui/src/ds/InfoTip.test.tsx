// InfoTip — specs/20261018-ui-overhaul (T019, research R12, senior review 20).
// No jsdom: the hover, focus and pin behaviour is a pure reducer, tested without
// a DOM; the markup is checked by string rendering.
import { renderToStaticMarkup } from 'react-dom/server';
import {
  InfoTip,
  infoTipReducer,
  infoTipWordCount,
  initialInfoTipState,
  INFOTIP_HOVER_CLOSE_MS,
  INFOTIP_HOVER_OPEN_MS,
  INFOTIP_MAX_WORDS,
  type InfoTipEvent,
  type InfoTipState,
} from './InfoTip';

const run = (events: InfoTipEvent['type'][], from: InfoTipState = initialInfoTipState): InfoTipState =>
  events.reduce<InfoTipState>((s, type) => infoTipReducer(s, { type }), from);

describe('InfoTip markup', () => {
  it('renders a closed 16px "i" button named by the label, collapsed', () => {
    const html = renderToStaticMarkup(<InfoTip label="About the admission gate">Findings wait until enough people agree.</InfoTip>);
    expect(html).toContain('<button');
    expect(html).toContain('type="button"');
    expect(html).toContain('aria-label="About the admission gate"');
    expect(html).toContain('aria-expanded="false"');
    expect(html).toContain('class="ds-infotip"');
    expect(html).toContain('<span class="ds-infotip-glyph" aria-hidden="true">i</span>');
    expect(html).not.toContain('Findings wait');
    expect(html).not.toContain('ds-infotip-content');
  });

  it('is not an ordinary submit button', () => {
    const html = renderToStaticMarkup(<InfoTip label="About x">y</InfoTip>);
    expect(html).not.toContain('type="submit"');
  });
});

describe('InfoTip content', () => {
  // The component owns its open state, so an open bubble is rendered through the
  // Popover it is built on (same content class and attributes).
  it('carries data-explains and the infotip content class when open (via Popover)', async () => {
    const { Popover } = await import('./Popover');
    const html = renderToStaticMarkup(
      <Popover trigger={<button type="button">i</button>} label="About x" className="ds-infotip-content" defaultOpen>
        <div className="ds-infotip-body">Body</div>
      </Popover>,
    );
    expect(html).toContain('class="ds-popover ds-infotip-content"');
    expect(html).toMatch(/\sdata-explains(=|\s|>)/);
  });
});

describe('InfoTip length warning', () => {
  const words = (n: number): string => Array(n).fill('word').join(' ');

  it('warns in development when a string body is over the limit, and still renders', () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    renderToStaticMarkup(<InfoTip label="About x">{words(INFOTIP_MAX_WORDS + 1)}</InfoTip>);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(String(warn.mock.calls[0][0])).toContain('41 words');
    warn.mockRestore();
  });

  it('stays quiet at the limit and for a body that is not a string', () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    renderToStaticMarkup(<InfoTip label="About x">{words(INFOTIP_MAX_WORDS)}</InfoTip>);
    renderToStaticMarkup(<InfoTip label="About x"><b>{words(INFOTIP_MAX_WORDS + 5)}</b></InfoTip>);
    expect(warn).not.toHaveBeenCalled();
    warn.mockRestore();
  });

  it('stays quiet in a production build', () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    const env = process.env as Record<string, string | undefined>;
    const before = env.NODE_ENV;
    env.NODE_ENV = 'production';
    try {
      renderToStaticMarkup(<InfoTip label="About x">{words(INFOTIP_MAX_WORDS + 1)}</InfoTip>);
    } finally {
      env.NODE_ENV = before;
    }
    expect(warn).not.toHaveBeenCalled();
    warn.mockRestore();
  });
});

describe('infoTipWordCount', () => {
  it('counts words and caps at 40', () => {
    expect(infoTipWordCount('')).toBe(0);
    expect(infoTipWordCount('  one   two\nthree ')).toBe(3);
    expect(INFOTIP_MAX_WORDS).toBe(40);
    expect(infoTipWordCount(Array(41).fill('w').join(' '))).toBeGreaterThan(INFOTIP_MAX_WORDS);
  });
});

describe('infoTipReducer: hover intent', () => {
  it('the delays are 300ms to open and 150ms to close', () => {
    expect(INFOTIP_HOVER_OPEN_MS).toBe(300);
    expect(INFOTIP_HOVER_CLOSE_MS).toBe(150);
  });

  it('hovering starts an open timer and opens when it fires', () => {
    const entered = run(['hoverEnter']);
    expect(entered).toEqual({ open: false, pinned: false, focused: false, pending: 'open' });
    expect(run(['timerFired'], entered)).toEqual({ open: true, pinned: false, focused: false, pending: null });
  });

  it('leaving before the timer fires cancels the open', () => {
    expect(run(['hoverEnter', 'hoverLeave']).pending).toBeNull();
    expect(run(['hoverEnter', 'hoverLeave', 'timerFired']).open).toBe(false);
  });

  it('leaving an open, unpinned tip starts the grace timer, and it closes when it fires', () => {
    const open = run(['hoverEnter', 'timerFired']);
    const leaving = infoTipReducer(open, { type: 'hoverLeave' });
    expect(leaving).toMatchObject({ open: true, pending: 'close' });
    expect(infoTipReducer(leaving, { type: 'timerFired' })).toMatchObject({ open: false, pending: null });
  });

  it('moving into the bubble within the grace keeps it open', () => {
    const open = run(['hoverEnter', 'timerFired']);
    const s = run(['hoverLeave', 'hoverEnter', 'timerFired'], open);
    expect(s).toMatchObject({ open: true, pending: null });
  });

  it('a timer that fires with nothing pending changes nothing', () => {
    expect(infoTipReducer(initialInfoTipState, { type: 'timerFired' })).toBe(initialInfoTipState);
  });
});

describe('infoTipReducer: focus, click and Esc', () => {
  it('keyboard focus opens it, without pinning', () => {
    expect(run(['focus'])).toEqual({ open: true, pinned: false, focused: true, pending: null });
  });

  it('a click pins it open; a second click closes and unpins', () => {
    const pinned = run(['click']);
    expect(pinned).toMatchObject({ open: true, pinned: true });
    expect(infoTipReducer(pinned, { type: 'click' })).toMatchObject({ open: false, pinned: false });
  });

  it('a click after hover or focus opening pins that open tip', () => {
    expect(run(['hoverEnter', 'timerFired', 'click'])).toMatchObject({ open: true, pinned: true });
    expect(run(['focus', 'click'])).toMatchObject({ open: true, pinned: true, focused: true });
  });

  it('a pinned tip ignores the pointer leaving', () => {
    const s = run(['click', 'hoverLeave', 'timerFired']);
    expect(s).toMatchObject({ open: true, pinned: true, pending: null });
  });

  it('a keyboard-focused tip ignores the pointer leaving', () => {
    const s = run(['focus', 'hoverEnter', 'hoverLeave', 'timerFired']);
    expect(s).toMatchObject({ open: true, focused: true });
  });

  it('Esc closes and unpins, pinned or not', () => {
    expect(run(['click', 'escape'])).toMatchObject({ open: false, pinned: false });
    expect(run(['focus', 'escape'])).toMatchObject({ open: false, focused: true });
  });

  it('blur (focus left the trigger and the bubble) closes and clears everything', () => {
    expect(run(['click', 'focus', 'blur'])).toEqual(initialInfoTipState);
  });

  it('the pointer entering the bubble while pinned changes nothing visible', () => {
    const s = run(['click', 'hoverEnter']);
    expect(s).toMatchObject({ open: true, pinned: true, pending: null });
  });
});
