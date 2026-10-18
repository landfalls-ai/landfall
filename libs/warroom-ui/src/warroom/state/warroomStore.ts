// War-room UI state (client-only; server state lives in TanStack Query).
//
// Feature 048: the side menu (and its `menuCollapsed`/`menuWidth` layout state,
// `state/menuLayout.ts`) is deleted — everything it held now lives in the
// incident header or the persistent `AppRail`, so there is nothing left for a
// menu to collapse. The chat panel's own collapse/resize state below is
// untouched.
import { create } from 'zustand';
import type { ContextItemRef } from '../../api/governance';
import type { MenuItemSpec } from '../../ds';
import { loadChatLayout, saveChatLayout } from './chatLayout';
import type { RoomPane } from '../roomLayout';

/**
 * The canvas's ⋯ menu as the pane switch's More shows it: the items and how many widgets are hidden.
 * `CanvasPanel` publishes it while the room is one pane and the canvas has no toolbar, so the menu
 * does not spend a row of its own on a phone.
 */
export interface CanvasMenuSlot {
  items: MenuItemSpec[];
  hiddenCount: number;
}

const initialLayout = loadChatLayout();
/** Monotonic across clears, so a repeat jump to the same seq is a new request. */
let jumpNonce = 0;

interface WarroomUiState {
  /** Right room panel collapsed to the 56px rail (persisted). */
  roomCollapsed: boolean;
  /** Chat panel share of the room body (persisted; null = default flex). */
  chatRatio: number | null;
  /** A px width saved before the ratio existed; converted once `roomWidth` is known. */
  legacyChatWidth: number | null;
  /**
   * The measured width of the room body (`.wr-body`), published by `RoomPanel`
   * so every part of the room sizes against the same number in both hosts
   * (the web app and the Edge panel). 0 until measured.
   */
  roomWidth: number;
  /**
   * specs/20261018-ui-overhaul (T034): the pane shown while the room is one-pane
   * (under 880 px of `roomWidth`). Not persisted: a room opens on the canvas when it
   * has widgets and on the chat otherwise, which the host decides with `useRoomPane`.
   * Two-pane mode ignores it.
   */
  roomPane: RoomPane;
  /**
   * The person picked a pane themselves (a tap on the pane switch) in this room. The room's
   * opening pane, decided when its events arrive, never replaces a pane they chose; see
   * `paneOnRoute` and `paneOnLoad`. Reset when another room opens.
   */
  roomPaneChosen: boolean;
  /** The canvas's menu, when it lives in the pane switch's More instead of the canvas's own strip. */
  canvasMenu: CanvasMenuSlot | null;
  /** Presence/video strip visible. */
  videoOpen: boolean;
  /** 'all' or a humanActorId — narrows the stream to one member's trail. */
  subTab: string;
  /** 2026-09-13: the crew roster expanded to its full chip list (default: a
   * compact one-line count, since a busy room's roster took the screen). */
  crewExpanded: boolean;
  /** Widget id to flash on the canvas (chat "widget added" chips). */
  flashWidgetId: string | null;
  /**
   * Task #251: is the `/realtime` socket currently connected?
   *
   * Owned by `useLiveRoom` (the only writer) and read by the vetting-family
   * queries to decide whether they need to poll at all. Starts `false` so the
   * very first render — before the socket has had a chance to connect —
   * behaves exactly as the app always did rather than showing nothing.
   */
  realtimeConnected: boolean;
  /**
   * Task #251: a request from the "votes needed" badge to reveal the panel
   * holding the pending item. The nonce is what makes a REPEAT click work:
   * setting the same target twice is otherwise a no-op to React, and a badge
   * that responds only to its first click is the bug this avoids.
   */
  attentionFocus: { target: 'staging' | 'vetting'; nonce: number } | null;
  /**
   * Main-Context Governance (feature 20260903-101046, T055): the item the
   * viewer selected on the investigation timeline strip. The governance
   * widget opens that item's history and the strip marks the point pressed.
   * Per-viewer UI state, never server state — selecting is not a vote.
   */
  selectedGovernanceRef: ContextItemRef | null;
  /**
   * Feature 20260921-092354: a widget card's "Ask Beacon about this widget"
   * puts a reference in the composer without sending. The nonce makes a
   * repeat request work and lets a freshly mounted Composer (the chat was
   * collapsed, so it did not exist) consume it on mount.
   */
  composerPrefill: { text: string; nonce: number } | null;
  /** Feature 20260921-092354: the info panel's "depends on timeline #N" jumps the chat to that seq. */
  jumpToSeq: { seq: number; nonce: number } | null;
  /**
   * Feature 20260921-102919: the time under the pointer on ONE chart, so every
   * other time-axis chart draws its crosshair at the same instant. Transient,
   * per viewer, never sent anywhere. The owning chart publishes at most once
   * per animation frame.
   */
  hoverMs: number | null;
  toggleRoom: () => void;
  setChatRatio: (ratio: number | null) => void;
  setRoomWidth: (width: number) => void;
  setRoomPane: (pane: RoomPane) => void;
  /** A pane the person picked: shows it and records that it is theirs. */
  choosePane: (pane: RoomPane) => void;
  /** Another room opened: its opening pane is undecided again. */
  resetPaneChoice: () => void;
  setCanvasMenu: (menu: CanvasMenuSlot | null) => void;
  toggleVideo: () => void;
  setSubTab: (subTab: string) => void;
  setCrewExpanded: (expanded: boolean) => void;
  flashWidget: (id: string) => void;
  clearFlash: () => void;
  setRealtimeConnected: (connected: boolean) => void;
  focusAttention: (target: 'staging' | 'vetting') => void;
  clearAttentionFocus: () => void;
  setSelectedGovernanceRef: (ref: ContextItemRef | null) => void;
  prefillComposer: (text: string) => void;
  jumpTo: (seq: number) => void;
  clearJump: () => void;
  setHoverMs: (ms: number | null) => void;
}

export const useWarroomStore = create<WarroomUiState>((set) => ({
  roomCollapsed: initialLayout.collapsed,
  chatRatio: initialLayout.ratio,
  legacyChatWidth: initialLayout.ratio == null ? initialLayout.width : null,
  roomWidth: 0,
  roomPane: 'canvas',
  roomPaneChosen: false,
  canvasMenu: null,
  videoOpen: true,
  subTab: 'all',
  crewExpanded: false,
  flashWidgetId: null,
  realtimeConnected: false,
  attentionFocus: null,
  selectedGovernanceRef: null,
  composerPrefill: null,
  jumpToSeq: null,
  hoverMs: null,
  toggleRoom: () =>
    set((s) => {
      const roomCollapsed = !s.roomCollapsed;
      saveChatLayout({ ratio: s.chatRatio, collapsed: roomCollapsed });
      return { roomCollapsed };
    }),
  setChatRatio: (chatRatio) =>
    set((s) => {
      saveChatLayout({ ratio: chatRatio, collapsed: s.roomCollapsed });
      return { chatRatio, legacyChatWidth: null };
    }),
  setRoomWidth: (roomWidth) => set((s) => (s.roomWidth === roomWidth ? s : { roomWidth })),
  setRoomPane: (roomPane) => set((s) => (s.roomPane === roomPane ? s : { roomPane })),
  choosePane: (roomPane) => set((s) => (s.roomPane === roomPane && s.roomPaneChosen ? s : { roomPane, roomPaneChosen: true })),
  resetPaneChoice: () => set((s) => (s.roomPaneChosen ? { roomPaneChosen: false } : s)),
  setCanvasMenu: (canvasMenu) => set((s) => (s.canvasMenu === null && canvasMenu === null ? s : { canvasMenu })),
  toggleVideo: () => set((s) => ({ videoOpen: !s.videoOpen })),
  setSubTab: (subTab) => set({ subTab }),
  setCrewExpanded: (crewExpanded) => set({ crewExpanded }),
  flashWidget: (flashWidgetId) => set({ flashWidgetId }),
  clearFlash: () => set({ flashWidgetId: null }),
  setRealtimeConnected: (realtimeConnected) => set({ realtimeConnected }),
  focusAttention: (target) =>
    set((s) => ({ attentionFocus: { target, nonce: (s.attentionFocus?.nonce ?? 0) + 1 } })),
  clearAttentionFocus: () => set({ attentionFocus: null }),
  setSelectedGovernanceRef: (selectedGovernanceRef) => set({ selectedGovernanceRef }),
  prefillComposer: (text) => set((s) => ({ composerPrefill: { text, nonce: (s.composerPrefill?.nonce ?? 0) + 1 } })),
  jumpTo: (seq) => set(() => ({ jumpToSeq: { seq, nonce: ++jumpNonce } })),
  clearJump: () => set({ jumpToSeq: null }),
  setHoverMs: (hoverMs) => set((s) => (s.hoverMs === hoverMs ? s : { hoverMs })),
}));
