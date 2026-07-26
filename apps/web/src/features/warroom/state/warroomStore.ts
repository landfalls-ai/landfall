// War-room UI state (client-only; server state lives in TanStack Query).
import { create } from 'zustand';
import { loadChatLayout, saveChatLayout } from './chatLayout';
import { loadMenuLayout, saveMenuLayout } from './menuLayout';

const initialLayout = loadChatLayout();
const initialMenu = loadMenuLayout();

interface WarroomUiState {
  /** Right room panel collapsed to the 56px rail (persisted). */
  roomCollapsed: boolean;
  /** Chat panel width in px when expanded (persisted; null = default flex). */
  chatWidth: number | null;
  /** Feature 031: right-edge side menu collapsed to its rail (persisted; default closed). */
  menuCollapsed: boolean;
  /** Feature 031: side-menu width in px when open (persisted; null = default). */
  menuWidth: number | null;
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
  toggleMenu: () => void;
  setMenuWidth: (width: number | null) => void;
  toggleVideo: () => void;
  setSubTab: (subTab: string) => void;
  setVoiceOpen: (open: boolean) => void;
  flashWidget: (id: string) => void;
  clearFlash: () => void;
}

export const useWarroomStore = create<WarroomUiState>((set) => ({
  roomCollapsed: initialLayout.collapsed,
  chatWidth: initialLayout.width,
  menuCollapsed: initialMenu.collapsed,
  menuWidth: initialMenu.width,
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
  toggleMenu: () =>
    set((s) => {
      const menuCollapsed = !s.menuCollapsed;
      saveMenuLayout({ width: s.menuWidth, collapsed: menuCollapsed });
      return { menuCollapsed };
    }),
  setMenuWidth: (menuWidth) =>
    set((s) => {
      saveMenuLayout({ width: menuWidth, collapsed: s.menuCollapsed });
      return { menuWidth };
    }),
  toggleVideo: () => set((s) => ({ videoOpen: !s.videoOpen })),
  setSubTab: (subTab) => set({ subTab }),
  setVoiceOpen: (voiceOpen) => set({ voiceOpen }),
  flashWidget: (flashWidgetId) => set({ flashWidgetId }),
  clearFlash: () => set({ flashWidgetId: null }),
}));
