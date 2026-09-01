// chatLayout — per-user, per-device persistence for the war-room chat panel
// (feature 024, US4). Follows the app's manual-localStorage idiom (see
// theme.ts) rather than adding a new persistence dependency. The panel is docked
// on the right; "draggable" is served by drag-to-resize its width, plus collapse.

const KEY = 'landfall.warroom.chatLayout';

export interface ChatLayout {
  /** Panel width in px when expanded (null = use the default flex sizing). */
  width: number | null;
  /** Collapsed to the vertical rail. */
  collapsed: boolean;
}

export const CHAT_MIN_WIDTH = 340;
export const CHAT_MAX_WIDTH = 760;

export const DEFAULT_CHAT_LAYOUT: ChatLayout = { width: null, collapsed: false };

/**
 * Clamp a requested width into a usable range so the panel can never be dragged
 * off-screen or shrink the canvas away: never below CHAT_MIN_WIDTH, never above
 * CHAT_MAX_WIDTH, and never more than 70% of the viewport (leaves room for the
 * canvas). Pure — unit-tested.
 */
export function clampChatWidth(px: number, viewportWidth: number): number {
  const upper = Math.min(CHAT_MAX_WIDTH, Math.max(CHAT_MIN_WIDTH, Math.floor(viewportWidth * 0.7)));
  return Math.min(Math.max(Math.round(px), CHAT_MIN_WIDTH), upper);
}

export function loadChatLayout(): ChatLayout {
  try {
    const raw = window.localStorage.getItem(KEY);
    if (!raw) return { ...DEFAULT_CHAT_LAYOUT };
    const parsed = JSON.parse(raw) as Partial<ChatLayout>;
    const width =
      typeof parsed.width === 'number' && Number.isFinite(parsed.width) ? parsed.width : null;
    return { width, collapsed: parsed.collapsed === true };
  } catch {
    return { ...DEFAULT_CHAT_LAYOUT };
  }
}

export function saveChatLayout(layout: ChatLayout): void {
  try {
    window.localStorage.setItem(KEY, JSON.stringify(layout));
  } catch {
    /* storage unavailable — layout is best-effort, non-fatal */
  }
}
