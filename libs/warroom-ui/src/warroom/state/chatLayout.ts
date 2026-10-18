// chatLayout — per-user, per-device persistence for the war-room chat panel
// (feature 024, US4). Follows the app's manual-localStorage idiom (see
// theme.ts) rather than adding a new persistence dependency. The panel is docked
// on the right; "draggable" is served by drag-to-resize its width, plus collapse.
//
// specs/20261018-ui-overhaul (research R3): the panel's share is stored as a
// RATIO of the room body and fitted against the room's measured width, never
// the window's. A px width clamped to 70% of `window.innerWidth` ignored the
// app rail, so a width dragged on a big monitor left a 228px canvas at 1024px.

const KEY = 'landfall.warroom.chatLayout';

export interface ChatLayout {
  /** The chat panel's share of the room body, in (0, 1). null = default flex sizing. */
  ratio: number | null;
  /** Legacy px width from before the ratio; converted once the room width is known. */
  width: number | null;
  /** Collapsed to the vertical rail. */
  collapsed: boolean;
}

export const CHAT_MIN_WIDTH = 340;
export const CHAT_MAX_WIDTH = 560;
/** The canvas never gets less than this while chat and canvas share the room. */
export const CANVAS_MIN_WIDTH = 420;

export const DEFAULT_CHAT_LAYOUT: ChatLayout = { ratio: null, width: null, collapsed: false };

/**
 * Fit a requested chat width into the room: never below CHAT_MIN_WIDTH, never
 * above CHAT_MAX_WIDTH, and never so wide that the canvas drops under
 * CANVAS_MIN_WIDTH. In a room too narrow for both minimums the chat keeps its
 * minimum and the canvas takes the rest. Pure — unit-tested.
 */
export function fitChatWidth(requestedPx: number, roomWidth: number): number {
  const upper = Math.max(CHAT_MIN_WIDTH, Math.min(CHAT_MAX_WIDTH, Math.floor(roomWidth - CANVAS_MIN_WIDTH)));
  return Math.min(Math.max(Math.round(requestedPx), CHAT_MIN_WIDTH), upper);
}

/** The fitted chat width for a stored ratio, or null when sizing is left to CSS. */
export function chatWidthForRatio(ratio: number | null, roomWidth: number): number | null {
  if (ratio == null || !(roomWidth > 0)) return null;
  return fitChatWidth(ratio * roomWidth, roomWidth);
}

/** The ratio to store for a requested width in a room of `roomWidth`. */
export function ratioForChatWidth(requestedPx: number, roomWidth: number): number | null {
  if (!(roomWidth > 0)) return null;
  return fitChatWidth(requestedPx, roomWidth) / roomWidth;
}

function finiteOrNull(v: unknown): number | null {
  return typeof v === 'number' && Number.isFinite(v) ? v : null;
}

export function loadChatLayout(): ChatLayout {
  try {
    const raw = window.localStorage.getItem(KEY);
    if (!raw) return { ...DEFAULT_CHAT_LAYOUT };
    const parsed = JSON.parse(raw) as Partial<ChatLayout>;
    const ratio = finiteOrNull(parsed.ratio);
    return {
      ratio: ratio != null && ratio > 0 && ratio < 1 ? ratio : null,
      width: finiteOrNull(parsed.width),
      collapsed: parsed.collapsed === true,
    };
  } catch {
    return { ...DEFAULT_CHAT_LAYOUT };
  }
}

export function saveChatLayout(layout: Pick<ChatLayout, 'ratio' | 'collapsed'>): void {
  try {
    window.localStorage.setItem(KEY, JSON.stringify({ ratio: layout.ratio, collapsed: layout.collapsed }));
  } catch {
    /* storage unavailable — layout is best-effort, non-fatal */
  }
}
