// roomLayout: the pure layout decisions (specs/20261018-ui-overhaul, T034 and T037).
import {
  HEADER_ONE_ROW_MIN_WIDTH,
  TWO_PANE_MIN_ROOM_WIDTH,
  defaultRoomPane,
  headerDensity,
  paneForView,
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
  it('opening the canvas shows the canvas, and a person on the chat pane stays on it', () => {
    expect(paneForView('canvas', 'context')).toBe('canvas');
    expect(paneForView('canvas', 'canvas')).toBe('canvas');
    expect(paneForView('canvas', 'chat')).toBe('chat');
  });

  it('context and the document tabs are the context pane', () => {
    for (const view of ['context', 'postmortem', 'comms', 'status'] as const) {
      expect(paneForView(view, 'canvas')).toBe('context');
      expect(paneForView(view, 'context')).toBe('context');
    }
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
