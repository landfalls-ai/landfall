// RoomPaneSwitch: the segmented control of one-pane mode (specs/20261018-ui-overhaul, T034).
import { renderToStaticMarkup } from 'react-dom/server';
import { RoomPaneSwitch } from './RoomPaneSwitch';
import { useWarroomStore } from './state/warroomStore';

// A static render reads zustand's INITIAL state, so a menu the test puts in the store would never be seen. Read the live one.
jest.mock('./state/warroomStore', () => {
  const actual = jest.requireActual('./state/warroomStore');
  const live = (selector: (s: unknown) => unknown = (s) => s): unknown => selector(actual.useWarroomStore.getState());
  return { ...actual, useWarroomStore: Object.assign(live, actual.useWarroomStore) };
});

const base = { slug: 'acme', incident: 'inc-1' };

describe('<RoomPaneSwitch>', () => {
  it('renders nothing in two-pane mode', () => {
    expect(renderToStaticMarkup(<RoomPaneSwitch {...base} view="canvas" mode="two-pane" />)).toBe('');
  });

  it('renders nothing for a room that has not been measured', () => {
    // The store's roomWidth is 0 until RoomPanel measures: two-pane, so no switch.
    expect(renderToStaticMarkup(<RoomPaneSwitch {...base} view="canvas" />)).toBe('');
  });

  it('is a labelled nav with Chat, Canvas, Context and More', () => {
    const html = renderToStaticMarkup(<RoomPaneSwitch {...base} view="canvas" mode="one-pane" pane="canvas" />);
    expect(html).toContain('<nav');
    expect(html).toContain('aria-label="Room views"');
    for (const word of ['Chat', 'Canvas', 'Context', 'More']) expect(html).toContain(`>${word}`);
  });

  it('marks the current pane with aria-current, and only that one', () => {
    const canvas = renderToStaticMarkup(<RoomPaneSwitch {...base} view="canvas" mode="one-pane" pane="canvas" />);
    expect(canvas.split('aria-current="true"').length - 1).toBe(1);
    expect(canvas).toMatch(/aria-current="true"[^>]*data-segment="canvas"|data-segment="canvas"[^>]*aria-current="true"/);
    const chat = renderToStaticMarkup(<RoomPaneSwitch {...base} view="canvas" mode="one-pane" pane="chat" />);
    expect(chat).toMatch(/aria-current="true"[^>]*data-segment="chat"|data-segment="chat"[^>]*aria-current="true"/);
  });

  it('makes the routes real links, the way the tab strip does', () => {
    const html = renderToStaticMarkup(<RoomPaneSwitch {...base} view="canvas" mode="one-pane" pane="chat" />);
    expect(html).toContain('href="/?context=1&amp;slug=acme&amp;incident=inc-1"');
    // Canvas is the page being shown, so it is a pane button, not a link.
    expect(html).not.toContain('warroom=1');
  });

  it('on the Context route, Canvas is the link and Context the current button', () => {
    const html = renderToStaticMarkup(<RoomPaneSwitch {...base} view="context" mode="one-pane" pane="context" />);
    expect(html).toContain('href="/?warroom=1&amp;slug=acme&amp;incident=inc-1"');
    expect(html).toMatch(/<button[^>]*data-segment="context"/);
  });

  it('puts Postmortem and Comms behind More, and marks More current on those routes', () => {
    const closed = renderToStaticMarkup(<RoomPaneSwitch {...base} view="postmortem" mode="one-pane" pane="context" />);
    expect(closed).toMatch(/aria-current="true"[^>]*data-segment="more"|data-segment="more"[^>]*aria-current="true"/);
    expect(closed).not.toContain('Postmortem');
    const open = renderToStaticMarkup(<RoomPaneSwitch {...base} view="postmortem" mode="one-pane" pane="context" moreDefaultOpen />);
    expect(open).toContain('aria-label="More views"');
    expect(open).toContain('Postmortem');
    expect(open).toContain('Comms');
    expect(open).toContain('postmortem=1');
    expect(open).toContain('comms=1');
    expect(open).toContain('aria-current="page"');
  });

  it('shows what is waiting on the viewer as a count on Context', () => {
    const none = renderToStaticMarkup(<RoomPaneSwitch {...base} view="canvas" mode="one-pane" pane="chat" waiting={0} />);
    expect(none).not.toContain('pane-waiting');
    const some = renderToStaticMarkup(<RoomPaneSwitch {...base} view="canvas" mode="one-pane" pane="chat" waiting={3} />);
    expect(some).toContain('data-testid="pane-waiting"');
    expect(some).toContain('aria-label="3 waiting for a vote"');
    expect(renderToStaticMarkup(<RoomPaneSwitch {...base} view="canvas" mode="one-pane" pane="chat" waiting={500} />)).toContain('99+');
  });
});

describe('<RoomPaneSwitch> holds the canvas menu when the canvas has no row for it', () => {
  const canvasMenu = {
    hiddenCount: 2,
    items: [
      { id: 'density', label: 'Fit more cards on the wall', onSelect: () => undefined },
      { id: 'share', label: 'Share arrangement', onSelect: () => undefined },
      { id: 'show-w1', label: 'Show Latency', separatorBefore: true, onSelect: () => undefined },
    ],
  };

  it('lists the canvas options under the views in More, with the hidden count in the heading', () => {
    const html = renderToStaticMarkup(<RoomPaneSwitch {...base} view="canvas" mode="one-pane" pane="canvas" moreDefaultOpen canvasMenu={canvasMenu} />);
    expect(html).toContain('aria-label="More views and canvas options"');
    expect(html).toContain('data-testid="pane-canvas-menu"');
    expect(html).toContain('Canvas · 2 hidden');
    for (const label of ['Fit more cards on the wall', 'Share arrangement', 'Show Latency']) expect(html).toContain(label);
    // The views are still there, first.
    expect(html.indexOf('Postmortem')).toBeLessThan(html.indexOf('Fit more cards on the wall'));
    expect(html).toContain('comms=1');
  });

  it('says only "Canvas" in the heading when nothing is hidden, and renders disabled items disabled', () => {
    const html = renderToStaticMarkup(
      <RoomPaneSwitch
        {...base}
        view="canvas"
        mode="one-pane"
        pane="canvas"
        moreDefaultOpen
        canvasMenu={{ hiddenCount: 0, items: [{ id: 'share', label: 'Sharing…', disabled: true, onSelect: () => undefined }] }}
      />,
    );
    expect(html).toContain('>Canvas</li>');
    expect(html).not.toContain('hidden</li>');
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*>Sharing…<\/button>/);
  });

  it('holds nothing of the canvas on the other panes and routes, or when the menu is empty or absent', () => {
    for (const props of [
      { view: 'canvas' as const, pane: 'chat' as const },
      { view: 'context' as const, pane: 'context' as const },
      { view: 'postmortem' as const, pane: 'context' as const },
    ]) {
      const html = renderToStaticMarkup(<RoomPaneSwitch {...base} {...props} mode="one-pane" moreDefaultOpen canvasMenu={canvasMenu} />);
      expect(html).not.toContain('pane-canvas-menu');
      expect(html).toContain('aria-label="More views"');
    }
    const none = renderToStaticMarkup(<RoomPaneSwitch {...base} view="canvas" mode="one-pane" pane="canvas" moreDefaultOpen canvasMenu={null} />);
    expect(none).not.toContain('pane-canvas-menu');
    const empty = renderToStaticMarkup(<RoomPaneSwitch {...base} view="canvas" mode="one-pane" pane="canvas" moreDefaultOpen canvasMenu={{ hiddenCount: 0, items: [] }} />);
    expect(empty).not.toContain('pane-canvas-menu');
  });

  it('reads the menu from the store when none is passed, and adds no control to the bar itself', () => {
    useWarroomStore.getState().setCanvasMenu(canvasMenu);
    try {
      const open = renderToStaticMarkup(<RoomPaneSwitch {...base} view="canvas" mode="one-pane" pane="canvas" moreDefaultOpen />);
      expect(open).toContain('Share arrangement');
      // Closed, More is still one segment: the menu costs the bar no control.
      const closed = renderToStaticMarkup(<RoomPaneSwitch {...base} view="canvas" mode="one-pane" pane="canvas" />);
      expect(closed).not.toContain('Share arrangement');
      expect((closed.match(/data-segment=/g) ?? []).length).toBe(4);
    } finally {
      useWarroomStore.getState().setCanvasMenu(null);
    }
  });
});

describe('RoomPaneSwitch stylesheet', () => {
  const css = (): string => {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const fs = require('node:fs') as typeof import('node:fs');
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const path = require('node:path') as typeof import('node:path');
    return fs.readFileSync(path.join(__dirname, 'RoomPaneSwitch.css'), 'utf8');
  };

  it('goes to the bottom of the screen under 720px, in the app bar place', () => {
    expect(css()).toMatch(/@media \(max-width: 719\.98px\)\s*\{\s*\.wr-paneswitch\s*\{[^}]*order:\s*2/);
  });

  it('keeps every segment a touch target', () => {
    expect(css()).toMatch(/\.wr-pane-seg\s*\{[^}]*min-height:\s*40px/);
  });
});
