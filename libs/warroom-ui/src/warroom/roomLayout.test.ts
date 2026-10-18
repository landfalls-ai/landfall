// roomLayout: the pure layout decisions (specs/20261018-ui-overhaul, T034 and T037).
import {
  HEADER_ONE_ROW_MIN_WIDTH,
  MORE_VIEWS,
  TWO_PANE_MIN_ROOM_WIDTH,
  defaultRoomPane,
  headerDensity,
  paneForView,
  paneOnLoad,
  paneOnRoute,
  roomLayoutMode,
  switchSegment,
} from './roomLayout';

describe('roomLayoutMode (FR-003)', () => {
  it('is two-pane from 880 px of room width and one-pane below it', () => {
    expect(TWO_PANE_MIN_ROOM_WIDTH).toBe(880);
    expect(roomLayoutMode(880)).toBe('two-pane');
    expect(roomLayoutMode(879.5)).toBe('one-pane');
    expect(roomLayoutMode(828)).toBe('one-pane');
    expect(roomLayoutMode(390)).toBe('one-pane');
    expect(roomLayoutMode(1440)).toBe('two-pane');
  });

  it('keeps an unmeasured room two-pane, so a string render and the first frame change nothing', () => {
    expect(roomLayoutMode(0)).toBe('two-pane');
    expect(roomLayoutMode(Number.NaN)).toBe('two-pane');
    expect(roomLayoutMode(-5)).toBe('two-pane');
  });
});

describe('headerDensity (R4, senior review 17)', () => {
  it('fits the whole row at 828 px, the room beside an expanded rail at 1024', () => {
    expect(HEADER_ONE_ROW_MIN_WIDTH).toBe(828);
    expect(headerDensity(828)).toBe('full');
    expect(headerDensity(999)).toBe('full');
  });

  it('adds the back link word and the classification chip from 1000 px', () => {
    expect(headerDensity(1000)).toBe('wide');
    expect(headerDensity(1440)).toBe('wide');
  });

  it('moves the timer into the pill under 828 px and strips the row to four items under 720 px', () => {
    expect(headerDensity(827)).toBe('compact');
    expect(headerDensity(720)).toBe('compact');
    expect(headerDensity(719)).toBe('phone');
    expect(headerDensity(390)).toBe('phone');
  });

  it('treats an unmeasured width as the widest header', () => {
    expect(headerDensity(0)).toBe('wide');
  });
});

describe('paneForView', () => {
  it('any route that is not the canvas is the context pane, wherever the person was', () => {
    for (const view of ['context', 'postmortem', 'comms', 'status'] as const) {
      expect(paneForView(view, null)).toBe('context');
      expect(paneForView(view, 'canvas')).toBe('context');
      expect(paneForView(view, 'context')).toBe('context');
    }
  });

  it('coming back to the canvas from another route shows the canvas', () => {
    for (const previous of ['context', 'postmortem', 'comms', 'status'] as const) {
      expect(paneForView('canvas', previous)).toBe('canvas');
    }
  });

  it('does not decide the canvas route on first sight or when it did not change', () => {
    expect(paneForView('canvas', null)).toBeNull();
    expect(paneForView('canvas', 'canvas')).toBeNull();
  });
});

describe('paneOnRoute', () => {
  const base = { view: 'canvas' as const, previous: null, decided: false, loaded: false, widgetCount: 0, chosenByPerson: false };

  it('opens a room on the chat until its events arrive', () => {
    expect(paneOnRoute(base)).toEqual({ pane: 'chat', decided: false });
  });

  it('opens an already loaded room on the canvas when Beacon has built widgets, else on the chat, and decides', () => {
    expect(paneOnRoute({ ...base, loaded: true, widgetCount: 2 })).toEqual({ pane: 'canvas', decided: true });
    expect(paneOnRoute({ ...base, loaded: true, widgetCount: 0 })).toEqual({ pane: 'chat', decided: true });
  });

  it('lets a route decide the pane and counts that as the room being decided', () => {
    expect(paneOnRoute({ ...base, view: 'comms', previous: 'canvas' })).toEqual({ pane: 'context', decided: true });
    expect(paneOnRoute({ ...base, view: 'canvas', previous: 'context' })).toEqual({ pane: 'canvas', decided: true });
  });

  it('never replaces a pane the person chose, even on first sight', () => {
    expect(paneOnRoute({ ...base, loaded: true, widgetCount: 3, chosenByPerson: true })).toEqual({ pane: null, decided: true });
    expect(paneOnRoute({ ...base, chosenByPerson: true })).toEqual({ pane: null, decided: true });
  });

  it('changes nothing when the canvas route is seen again after the room was decided', () => {
    expect(paneOnRoute({ ...base, previous: 'canvas', decided: true, loaded: true, widgetCount: 2 })).toEqual({ pane: null, decided: true });
    expect(paneOnRoute({ ...base, previous: 'canvas', decided: false })).toEqual({ pane: null, decided: false });
  });
});

describe('paneOnLoad (a tap before the events arrive is the person\'s)', () => {
  const base = { view: 'canvas' as const, decided: false, loaded: true, widgetCount: 0, chosenByPerson: false };

  it('decides the opening pane once the events have arrived', () => {
    expect(paneOnLoad({ ...base, widgetCount: 4 })).toEqual({ pane: 'canvas', decided: true });
    expect(paneOnLoad(base)).toEqual({ pane: 'chat', decided: true });
  });

  it('waits for the events, and does nothing once decided or off the canvas route', () => {
    expect(paneOnLoad({ ...base, loaded: false })).toEqual({ pane: null, decided: false });
    expect(paneOnLoad({ ...base, decided: true, widgetCount: 4 })).toEqual({ pane: null, decided: true });
    expect(paneOnLoad({ ...base, view: 'context', widgetCount: 4 })).toEqual({ pane: null, decided: false });
  });

  it('leaves the pane alone when the person already chose one, but the room counts as decided', () => {
    expect(paneOnLoad({ ...base, widgetCount: 4, chosenByPerson: true })).toEqual({ pane: null, decided: true });
    expect(paneOnLoad({ ...base, widgetCount: 0, chosenByPerson: true })).toEqual({ pane: null, decided: true });
  });

  it('a slow room: a tap on Chat while the events load survives them (route half, tap, load half)', () => {
    // First sight, events not yet here.
    let state = { decided: false, chosenByPerson: false };
    const first = paneOnRoute({ view: 'canvas', previous: null, decided: state.decided, loaded: false, widgetCount: 0, chosenByPerson: state.chosenByPerson });
    state = { ...state, decided: first.decided };
    expect(first.pane).toBe('chat');
    // The person taps Canvas, then the events arrive with widgets.
    state = { ...state, chosenByPerson: true };
    const loaded = paneOnLoad({ view: 'canvas', decided: state.decided, loaded: true, widgetCount: 0, chosenByPerson: state.chosenByPerson });
    expect(loaded.pane).toBeNull();
  });
});

describe('MORE_VIEWS', () => {
  it('lists Postmortem then Comms, the views behind More, with the words the switch shows', () => {
    expect(MORE_VIEWS.map((v) => [v.view, v.label])).toEqual([
      ['postmortem', 'Postmortem'],
      ['comms', 'Comms'],
    ]);
  });

  it('is exactly the routes the switch marks More on (the rest of the routes have a segment of their own)', () => {
    for (const { view } of MORE_VIEWS) expect(switchSegment('context', view)).toBe('more');
    expect(switchSegment('context', 'status')).toBe('more');
    expect(switchSegment('context', 'context')).not.toBe('more');
  });
});

describe('defaultRoomPane', () => {
  it('opens on the canvas when Beacon has built widgets and on the chat otherwise', () => {
    expect(defaultRoomPane(3)).toBe('canvas');
    expect(defaultRoomPane(0)).toBe('chat');
  });
});

describe('switchSegment', () => {
  it('marks chat when the chat pane is shown, whatever the route', () => {
    expect(switchSegment('chat', 'canvas')).toBe('chat');
    expect(switchSegment('chat', 'context')).toBe('chat');
  });

  it('otherwise follows the route, and folds the document tabs into More', () => {
    expect(switchSegment('canvas', 'canvas')).toBe('canvas');
    expect(switchSegment('context', 'context')).toBe('context');
    expect(switchSegment('context', 'postmortem')).toBe('more');
    expect(switchSegment('context', 'comms')).toBe('more');
    expect(switchSegment('context', 'status')).toBe('more');
  });
});
