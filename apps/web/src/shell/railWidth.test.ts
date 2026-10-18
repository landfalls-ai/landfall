// railWidth.test.ts — specs/20261018-ui-overhaul (T030). The resolution table in
// data-model.md ("Rail mode"), the stored-mode round trip on the existing key, and
// the boot-time room sniff. Pure functions plus the jest.setup.ts window polyfill.
import {
  getRailMode,
  isRoomUrl,
  resolveRailExpanded,
  setRailMode,
  viewportBand,
  type RailMode,
} from './railWidth';

describe('resolveRailExpanded', () => {
  describe('automatic', () => {
    it.each([
      // width, inRoom, expanded
      [1024, false, false],
      [1279, false, false],
      [1280, false, true],
      [1366, false, true],
      [1440, false, true],
      [1600, false, true],
      [1279, true, false],
      [1280, true, false],
      [1366, true, false],
      [1440, true, false],
      [1599, true, false],
      [1600, true, true],
      [1920, true, true],
    ])('at %ipx (in a room: %s) the rail is expanded: %s', (width, inRoom, expected) => {
      expect(resolveRailExpanded('auto', width, inRoom)).toBe(expected);
    });
  });

  describe('an explicit choice wins from 720px up', () => {
    it.each([720, 1024, 1279, 1280, 1440, 1599, 1600, 2560])('expanded at %ipx, on a page and in a room', (width) => {
      expect(resolveRailExpanded('expanded', width, false)).toBe(true);
      expect(resolveRailExpanded('expanded', width, true)).toBe(true);
    });
    it.each([720, 1024, 1279, 1280, 1440, 1599, 1600, 2560])('collapsed at %ipx, on a page and in a room', (width) => {
      expect(resolveRailExpanded('collapsed', width, false)).toBe(false);
      expect(resolveRailExpanded('collapsed', width, true)).toBe(false);
    });
  });

  it('treats 720px as the first compact width: the rail, not the phone bar', () => {
    expect(resolveRailExpanded('expanded', 720, false)).toBe(true);
    expect(resolveRailExpanded('expanded', 719, false)).toBe(false);
  });

  it.each<RailMode>(['auto', 'expanded', 'collapsed'])('asks nothing of the phone bar in %s mode', (mode) => {
    expect(resolveRailExpanded(mode, 390, false)).toBe(false);
    expect(resolveRailExpanded(mode, 719, true)).toBe(false);
    expect(resolveRailExpanded(mode, 0, false)).toBe(false);
  });
});

describe('viewportBand', () => {
  it('reports the lower edge of the width class, so the rail only re-renders at the edges', () => {
    expect([0, 390, 719].map(viewportBand)).toEqual([0, 0, 0]);
    expect([720, 1024, 1279].map(viewportBand)).toEqual([720, 720, 720]);
    expect([1280, 1440, 1599].map(viewportBand)).toEqual([1280, 1280, 1280]);
    expect([1600, 2560].map(viewportBand)).toEqual([1600, 1600]);
  });

  it('gives the same answer as the width it stands for', () => {
    for (const mode of ['auto', 'expanded', 'collapsed'] as const) {
      for (const inRoom of [false, true]) {
        for (const width of [300, 719, 720, 1000, 1279, 1280, 1500, 1599, 1600, 2000]) {
          expect(resolveRailExpanded(mode, viewportBand(width), inRoom)).toBe(resolveRailExpanded(mode, width, inRoom));
        }
      }
    }
  });
});

describe('the stored mode', () => {
  beforeEach(() => window.localStorage.clear());

  it('is automatic when nothing is stored', () => {
    expect(getRailMode()).toBe('auto');
  });

  it("keeps the old boolean values: '1' is expanded and '0' is collapsed", () => {
    window.localStorage.setItem('landfall.railExpanded', '1');
    expect(getRailMode()).toBe('expanded');
    window.localStorage.setItem('landfall.railExpanded', '0');
    expect(getRailMode()).toBe('collapsed');
  });

  it('writes the same values back, on the same key', () => {
    setRailMode('expanded');
    expect(window.localStorage.getItem('landfall.railExpanded')).toBe('1');
    setRailMode('collapsed');
    expect(window.localStorage.getItem('landfall.railExpanded')).toBe('0');
    setRailMode('auto');
    expect(window.localStorage.getItem('landfall.railExpanded')).toBe('auto');
    expect(getRailMode()).toBe('auto');
  });

  it('reads an unknown value as automatic', () => {
    window.localStorage.setItem('landfall.railExpanded', 'yes please');
    expect(getRailMode()).toBe('auto');
  });
});

describe('isRoomUrl', () => {
  it.each([
    '?warroom=1&slug=acme&incident=abc',
    '?warroom=1&slug=acme&incident=abc&sub=context',
    '?context=1&slug=acme&incident=abc',
    '?postmortem=1&slug=acme&incident=abc',
    '?comms=1&slug=acme&incident=abc',
    '?status=1&slug=acme&incident=abc',
    'warroom=1&slug=acme',
  ])('sees a room in %s', (search) => {
    expect(isRoomUrl(search)).toBe(true);
  });

  it.each(['', '?', '?org=1&slug=acme', '?org=1&slug=acme&tab=incidents', '?me=1&slug=acme', '?integrations=1&slug=acme', '?warroom=&slug=acme'])(
    'does not see a room in %p',
    (search) => {
      expect(isRoomUrl(search)).toBe(false);
    },
  );
});
