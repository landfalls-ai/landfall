// War-room UI state (client-only; server state lives in TanStack Query).
//
// Feature 048: the side menu (and its `menuCollapsed`/`menuWidth` layout state,
// `state/menuLayout.ts`) is deleted — everything it held now lives in the
// incident header or the persistent `AppRail`, so there is nothing left for a
// menu to collapse. The chat panel's own collapse/resize state below is
// untouched.
import { create } from 'zustand';
import { loadChatLayout, saveChatLayout } from './chatLayout';

const initialLayout = loadChatLayout();

interface WarroomUiState {
  /** Right room panel collapsed to the 56px rail (persisted). */
  roomCollapsed: boolean;
  /** Chat panel width in px when expanded (persisted; null = default flex). */
  chatWidth: number | null;
  /** Presence/video strip visible. */
  videoOpen: boolean;
  /** 'all' or a humanActorId — narrows the stream to one member's trail. */
  subTab: string;
  /** Voice panel modal open. */
  voiceOpen: boolean;
  /** Widget id to flash on the canvas (chat "widget added" chips). */
  flashWidgetId: string | null;
  toggleRoom: () => void;
  setChatWidth: (width: number | null) => void;
  toggleVideo: () => void;
  setSubTab: (subTab: string) => void;
  setVoiceOpen: (open: boolean) => void;
  flashWidget: (id: string) => void;
  clearFlash: () => void;
}

export const useWarroomStore = create<WarroomUiState>((set) => ({
  roomCollapsed: initialLayout.collapsed,
  chatWidth: initialLayout.width,
  videoOpen: true,
  subTab: 'all',
  voiceOpen: false,
  flashWidgetId: null,
  toggleRoom: () =>
    set((s) => {
      const roomCollapsed = !s.roomCollapsed;
      saveChatLayout({ width: s.chatWidth, collapsed: roomCollapsed });
      return { roomCollapsed };
    }),
  setChatWidth: (chatWidth) =>
    set((s) => {
      saveChatLayout({ width: chatWidth, collapsed: s.roomCollapsed });
      return { chatWidth };
    }),
  toggleVideo: () => set((s) => ({ videoOpen: !s.videoOpen })),
  setSubTab: (subTab) => set({ subTab }),
  setVoiceOpen: (voiceOpen) => set({ voiceOpen }),
  flashWidget: (flashWidgetId) => set({ flashWidgetId }),
  clearFlash: () => set({ flashWidgetId: null }),
}));
