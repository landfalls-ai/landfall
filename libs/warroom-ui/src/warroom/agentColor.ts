// agentColor — a stable, distinct hue per participant (feature 022, reworked in
// 20260921-101054-war-room-chat-context, research R17). Each human or edge
// agent that joins the war room gets its own hue, used on their avatar, crew
// chip, join line and message rows so investigators can be told apart at a
// glance. Deterministic hash → fixed set of tokens, so the same participant is
// always the same hue on every surface.
//
// The hues are the four theme-aware tokens `--hue-1..4` in `ds/tokens.css`
// (defined in every theme block from the validated dataviz series), so the
// value returned here is a `var()` reference, never a literal: the browser
// resolves it against the active theme. Beacon (the diagnosis agent) takes no
// hue at all; it belongs to the monochrome room chrome and renders on `--ac`.
// That is the renderer's decision, so this function has no special case for it.

export const HUE_COUNT = 4;

function hash(id: string): number {
  let h = 2166136261;
  for (let i = 0; i < id.length; i += 1) {
    h ^= id.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/** Stable CSS color for a participant id (humanActorId): `var(--hue-N)`. */
export function agentColor(id: string | undefined | null): string {
  if (!id) return 'var(--hue-1)';
  return `var(--hue-${(hash(id) % HUE_COUNT) + 1})`;
}
