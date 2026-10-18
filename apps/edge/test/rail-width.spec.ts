// rail-width.spec.ts — the Edge shell gives an organization page the width the
// shared Settings layout needs (specs/20261018-ui-overhaul).
//
// `SettingsLayout` shows its grouped side navigation from 960 px of its own
// width and a menu button under it. Edge used to lose 24 + 20 px to padding and
// a gap and kept a 196 px rail open, so the default 1160 px window left the page
// 896 px and showed the menu where the web shows the navigation. The rule now is
// the web's: icons only until 1280 px unless the person chose, and flush pages.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { SETTINGS_NAV_COLLAPSE_PX } from '../../../libs/org-ui/src/features/shared/SettingsLayout';
import { DEFAULT_WINDOW_WIDTH } from '../src/panel/main';
import {
  RAIL_AUTO_EXPAND_IN_ROOM_PX,
  RAIL_AUTO_EXPAND_PX,
  contentLeft,
  contentWidth,
  resolveRailExpanded,
} from '../src/panel/ui/rail-width';
import { ROOM_TOP_VAR, roomTop } from '../src/panel/ui/room-top';

describe('resolveRailExpanded', () => {
  it('lets the person decide: an explicit choice wins at any width, in or out of a room', () => {
    for (const width of [900, 1280, 2000]) {
      for (const inRoom of [false, true]) {
        expect(resolveRailExpanded(true, width, inRoom)).toBe(true);
        expect(resolveRailExpanded(false, width, inRoom)).toBe(false);
      }
    }
  });

  it('automatic: icons under 1280 px, labels from 1280 px', () => {
    expect(resolveRailExpanded(null, RAIL_AUTO_EXPAND_PX - 1, false)).toBe(false);
    expect(resolveRailExpanded(null, RAIL_AUTO_EXPAND_PX, false)).toBe(true);
  });

  it('automatic inside a room: icons until 1600 px, so the canvas keeps its width', () => {
    expect(resolveRailExpanded(null, RAIL_AUTO_EXPAND_IN_ROOM_PX - 1, true)).toBe(false);
    expect(resolveRailExpanded(null, RAIL_AUTO_EXPAND_PX, true)).toBe(false);
    expect(resolveRailExpanded(null, RAIL_AUTO_EXPAND_IN_ROOM_PX, true)).toBe(true);
  });
});

describe('the width an organization page gets', () => {
  it('shows the Settings side navigation in the default window', () => {
    const expanded = resolveRailExpanded(null, DEFAULT_WINDOW_WIDTH, false);
    expect(contentWidth(DEFAULT_WINDOW_WIDTH, expanded)).toBeGreaterThanOrEqual(SETTINGS_NAV_COLLAPSE_PX);
  });

  it('shows it at every window width from 1100 px up, with the rail in its automatic state', () => {
    for (let width = 1100; width <= 2560; width += 20) {
      const expanded = resolveRailExpanded(null, width, false);
      expect({ width, content: contentWidth(width, expanded) >= SETTINGS_NAV_COLLAPSE_PX }).toEqual({ width, content: true });
    }
  });

  it('shows it even with the rail held open, from 1280 px', () => {
    expect(contentWidth(1280, true)).toBeGreaterThanOrEqual(SETTINGS_NAV_COLLAPSE_PX);
  });
});

describe('where the page starts', () => {
  it('is the panel padding plus the rail, which is what the war room offsets itself by', () => {
    expect(contentLeft(false)).toBe(80);
    expect(contentLeft(true)).toBe(220);
    expect(contentWidth(1280, true)).toBe(1280 - contentLeft(true));
  });

  it('NavRail publishes it as --rail-width', () => {
    const rail = readFileSync(join(__dirname, '../src/panel/ui/NavRail.tsx'), 'utf8');
    expect(rail).toContain("setProperty('--rail-width', `${contentLeft(expanded)}px`)");
  });
});

describe('panel.css keeps an organization page flush', () => {
  const css = readFileSync(join(__dirname, '../src/panel/ui/panel.css'), 'utf8');

  it('has no right padding on the panel and no gap beside the rail for such a page', () => {
    expect(css).toMatch(/\.edge-panel--flush\s*\{\s*padding-right:\s*0;\s*\}/);
    expect(css).toMatch(/\.edge-shell--flush\s*\{\s*gap:\s*0;\s*\}/);
  });

  it('still lets the content pane take the whole width', () => {
    expect(css).toMatch(/\.edge-shell__content--org\s*\{\s*max-width:\s*none;\s*\}/);
  });

  it('lets the page grow with its content, so the room kept for the contact banner is below the last row', () => {
    const rule = /\.edge-shell__content--org \.shell-main\s*\{([^}]*)\}/.exec(css)?.[1] ?? '';
    expect(rule).toMatch(/flex:\s*0 0 auto;/);
  });

  it('contains absolutely positioned page helpers in the scrolling pane, not the window', () => {
    const rule = /\n\.edge-shell__content\s*\{([^}]*)\}/.exec(css)?.[1] ?? '';
    expect(rule).toMatch(/overflow-y:\s*auto;/);
    expect(rule).toMatch(/position:\s*relative;/);
  });

  it('never pads the window itself for the contact banner (the pane keeps that room)', () => {
    expect(css).toMatch(/html\.ct-has-banner body\s*\{\s*padding-bottom:\s*0;\s*\}/);
  });

  it('starts the war room under the status bar, which App.tsx measures', () => {
    expect(css).toMatch(/\.edge-panel \.wr-root\s*\{\s*top:\s*var\(--edge-room-top, 0px\);\s*\}/);
    const app = readFileSync(join(__dirname, '../src/panel/ui/App.tsx'), 'utf8');
    expect(app).toContain('<div className="edge-status-bar" ref={statusBarRef}>');
  });

  it('gives each destination its own scroll pane, so a page never opens part way down', () => {
    const app = readFileSync(join(__dirname, '../src/panel/ui/App.tsx'), 'utf8');
    expect(app).toContain("key={inIncident ? 'incident' : page}");
  });

  it('App.tsx applies both modifiers to organization pages only', () => {
    const app = readFileSync(join(__dirname, '../src/panel/ui/App.tsx'), 'utf8');
    expect(app).toContain("'edge-panel edge-panel--flush'");
    expect(app).toContain("'edge-shell edge-shell--flush'");
    expect(app).toMatch(/flushOrgPage = view === 'shell' && !inIncident && ORG_PAGES\.has\(page\)/);
  });
});

describe('roomTop', () => {
  // `room-top.ts`: the room's top edge is the status bar's bottom plus the panel's gap.
  it('is the status bar bottom plus the gap, rounded, and never negative', () => {
    expect(roomTop(48, 12)).toBe(60);
    expect(roomTop(47.6, 12)).toBe(60);
    expect(roomTop(-5, 0)).toBe(0);
    expect(roomTop(48, Number.NaN)).toBe(48);
  });

  it('is published under the name panel.css reads', () => {
    expect(ROOM_TOP_VAR).toBe('--edge-room-top');
  });
});
