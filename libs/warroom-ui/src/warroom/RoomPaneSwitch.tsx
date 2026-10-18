// RoomPaneSwitch, specs/20261018-ui-overhaul (T034, research R3, US1 and US3).
//
// Below 880 px of room width the room shows ONE pane at a time (FR-003) and this is
// how a person moves between them: Chat, Canvas, Context, and More, which holds
// Postmortem and Comms. From 720 px of viewport it sits under the header; under 720 px
// it sits at the bottom of the screen and REPLACES the app's phone bar inside a room
// (the host marks the page with `useInRoomClass`, and `shell.css` hides the bar). The
// message box lives in the Chat pane and stays on screen there.
//
// Chat and the canvas are panes of the same page, so those two are buttons that set the
// store's `roomPane` (and record that the person chose it, so the room's opening pane never
// replaces it). Context, Postmortem and Comms are routes: they are real links that
// navigate the way the tab strip does (`href` and `handleLinkClick` of the host), which
// is what keeps this component free of either host's router. The Edge panel and the web
// app both render it unchanged.
//
// More also holds the canvas's own menu while the canvas pane is showing and the canvas has no
// toolbar (a phone with no live widget): `CanvasPanel` publishes it to the store instead of
// spending a row of its own on it.
//
// In two-pane mode (880 px and up) it renders nothing.
import React from 'react';
import { Popover } from '../ds';
import { handleLinkClick, href } from '../navigation';
import type { IncidentTab } from '../shared/IncidentSubTabs';
import { MORE_VIEWS, roomLayoutMode, switchSegment, type PaneSegment, type RoomLayoutMode, type RoomPane } from './roomLayout';
import { useWarroomStore, type CanvasMenuSlot } from './state/warroomStore';
import './RoomPaneSwitch.css';

export interface RoomPaneSwitchProps {
  slug: string;
  incident: string;
  /** The route the host is showing. */
  view: IncidentTab;
  /** Items waiting on this viewer: a count on Context, where they are voted on. */
  waiting?: number;
  /** Override the layout mode and pane. A test passes them; the product reads the store. */
  mode?: RoomLayoutMode;
  pane?: RoomPane;
  /** Open the More popover on first render. For tests and screenshots. */
  moreDefaultOpen?: boolean;
  /** Override the canvas menu the store holds. A test passes it; the product reads the store. */
  canvasMenu?: CanvasMenuSlot | null;
}

/** The address of each view behind More. The views and their words are `MORE_VIEWS` (`roomLayout.ts`). */
const MORE_URL: Record<(typeof MORE_VIEWS)[number]['view'], (slug: string, incident: string) => string> = {
  postmortem: (slug, incident) => href.postmortem(slug, incident),
  comms: (slug, incident) => href.comms(slug, incident),
};

function countLabel(n: number): string {
  return n > 99 ? '99+' : String(n);
}

export function RoomPaneSwitch({ slug, incident, view, waiting = 0, mode, pane, moreDefaultOpen, canvasMenu }: RoomPaneSwitchProps): React.ReactElement | null {
  const roomWidth = useWarroomStore((s) => s.roomWidth);
  const storePane = useWarroomStore((s) => s.roomPane);
  const choosePane = useWarroomStore((s) => s.choosePane);
  const storeCanvasMenu = useWarroomStore((s) => s.canvasMenu);
  const [moreOpen, setMoreOpen] = React.useState(Boolean(moreDefaultOpen));

  if ((mode ?? roomLayoutMode(roomWidth)) === 'two-pane') return null;
  const current: PaneSegment = switchSegment(pane ?? storePane, view);
  // The canvas's own menu, only while the canvas is what is showing.
  const menu = current === 'canvas' ? (canvasMenu === undefined ? storeCanvasMenu : canvasMenu) : null;
  const menuItems = menu && menu.items.length > 0 ? menu : null;

  const seg = (id: PaneSegment): { className: string; 'aria-current': 'true' | undefined; 'data-segment': PaneSegment } => ({
    className: `wr-pane-seg${current === id ? ' wr-pane-seg--active' : ''}`,
    'aria-current': current === id ? 'true' : undefined,
    'data-segment': id,
  });
  // A route: set the pane first so the layout follows the click, then let the host navigate.
  const follow =
    (target: RoomPane, url: string) =>
    (e: React.MouseEvent<HTMLAnchorElement>): void => {
      choosePane(target);
      handleLinkClick(e, url);
    };
  const canvasUrl = href.warroom(slug, incident);
  const contextUrl = href.context(slug, incident);

  return (
    <nav className="wr-paneswitch" aria-label="Room views" data-testid="room-pane-switch">
      <button type="button" {...seg('chat')} onClick={() => choosePane('chat')}>
        Chat
      </button>
      {view === 'canvas' ? (
        <button type="button" {...seg('canvas')} onClick={() => choosePane('canvas')}>
          Canvas
        </button>
      ) : (
        <a {...seg('canvas')} href={canvasUrl} onClick={follow('canvas', canvasUrl)}>
          Canvas
        </a>
      )}
      {view === 'context' ? (
        <button type="button" {...seg('context')} onClick={() => choosePane('context')}>
          Context
          {waiting > 0 && <PaneBadge count={waiting} />}
        </button>
      ) : (
        <a {...seg('context')} href={contextUrl} onClick={follow('context', contextUrl)}>
          Context
          {waiting > 0 && <PaneBadge count={waiting} />}
        </a>
      )}
      <Popover
        label={menuItems ? 'More views and canvas options' : 'More views'}
        side="top"
        align="end"
        open={moreOpen}
        onOpenChange={setMoreOpen}
        className="wr-pane-more"
        trigger={
          <button type="button" {...seg('more')}>
            More
          </button>
        }
      >
        <ul className="wr-pane-more-list">
          {MORE_VIEWS.map((item) => {
            const url = MORE_URL[item.view](slug, incident);
            return (
              <li key={item.view}>
                <a
                  className="wr-pane-more-item"
                  href={url}
                  aria-current={view === item.view ? 'page' : undefined}
                  onClick={(e) => {
                    setMoreOpen(false);
                    follow('context', url)(e);
                  }}
                >
                  {item.label}
                </a>
              </li>
            );
          })}
        </ul>
        {menuItems && (
          <ul className="wr-pane-more-list wr-pane-more-canvas" aria-label="Canvas options" data-testid="pane-canvas-menu">
            <li className="wr-pane-more-head" aria-hidden="true">
              {menuItems.hiddenCount > 0 ? `Canvas · ${menuItems.hiddenCount} hidden` : 'Canvas'}
            </li>
            {menuItems.items.map((item) => (
              <li key={item.id}>
                <button
                  type="button"
                  className="wr-pane-more-item"
                  disabled={item.disabled}
                  onClick={() => {
                    setMoreOpen(false);
                    item.onSelect();
                  }}
                >
                  {item.label}
                </button>
              </li>
            ))}
          </ul>
        )}
      </Popover>
    </nav>
  );
}

function PaneBadge({ count }: { count: number }): React.ReactElement {
  return (
    <span className="wr-pane-badge" data-testid="pane-waiting" aria-label={`${count} waiting for a vote`}>
      {countLabel(count)}
    </span>
  );
}
