// Feature 031 US2 (web) — the right-edge side menu is CLOSED by default on a
// first visit (no saved preference), and clamps its width like the chat
// (SC-004, FR-009/FR-010).
import {
  DEFAULT_MENU_LAYOUT,
  clampMenuWidth,
  loadMenuLayout,
  saveMenuLayout,
  MENU_MIN_WIDTH,
  MENU_MAX_WIDTH,
} from './menuLayout';

describe('menuLayout', () => {
  beforeEach(() => window.localStorage.clear());

  it('defaults to CLOSED (collapsed) with no saved preference', () => {
    expect(DEFAULT_MENU_LAYOUT.collapsed).toBe(true);
    expect(loadMenuLayout()).toEqual({ width: null, collapsed: true });
  });

  it('stays closed unless the stored preference is explicitly open', () => {
    saveMenuLayout({ width: 320, collapsed: false });
    expect(loadMenuLayout()).toEqual({ width: 320, collapsed: false });

    window.localStorage.setItem('landfall.warroom.menuLayout', JSON.stringify({ width: 300 }));
    // missing `collapsed` ⇒ treated as closed (default-closed rule)
    expect(loadMenuLayout().collapsed).toBe(true);
  });

  it('clamps width within [MIN, MAX] and never beyond 40% of the viewport', () => {
    expect(clampMenuWidth(10, 2000)).toBe(MENU_MIN_WIDTH);
    expect(clampMenuWidth(99999, 2000)).toBe(MENU_MAX_WIDTH);
    // 40% of a 700px viewport = 280, within [240,460]
    expect(clampMenuWidth(999, 700)).toBe(280);
  });

  it('round-trips through localStorage', () => {
    saveMenuLayout({ width: 300, collapsed: false });
    expect(loadMenuLayout()).toEqual({ width: 300, collapsed: false });
  });
});
