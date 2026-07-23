// War-room UI state (client-only; server state lives in TanStack Query).
import { create } from 'zustand';

interface WarroomUiState {
  /** Left room panel collapsed to the 56px rail. */
  roomCollapsed: boolean;
  /** Presence/video strip visible. */
  videoOpen: boolean;
  /** 'all' or a humanActorId — narrows the stream to one member's trail. */
  subTab: string;
  /** Voice panel modal open. */
  voiceOpen: boolean;
  /** Widget id to flash on the canvas (chat "widget added" chips). */
  flashWidgetId: string | null;
  toggleRoom: () => void;
  toggleVideo: () => void;
  setSubTab: (subTab: string) => void;
  setVoiceOpen: (open: boolean) => void;
  flashWidget: (id: string) => void;
  clearFlash: () => void;
}

export const useWarroomStore = create<WarroomUiState>((set) => ({
  roomCollapsed: false,
  videoOpen: true,
  subTab: 'all',
  voiceOpen: false,
  flashWidgetId: null,
  toggleRoom: () => set((s) => ({ roomCollapsed: !s.roomCollapsed })),
  toggleVideo: () => set((s) => ({ videoOpen: !s.videoOpen })),
  setSubTab: (subTab) => set({ subTab }),
  setVoiceOpen: (voiceOpen) => set({ voiceOpen }),
  flashWidget: (flashWidgetId) => set({ flashWidgetId }),
  clearFlash: () => set({ flashWidgetId: null }),
}));
