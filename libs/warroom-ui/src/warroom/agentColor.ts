// agentColor — a stable, distinct color per participant (feature 022). Each
// human/edge-agent that joins the war room gets its own hue, used on their
// presence tile, crew chip, join line, and message bubbles so you can tell
// investigators apart at a glance. Deterministic hash → fixed palette, so the
// same participant is always the same color across every surface.

// v2 palette — muted, editorial avatar tones that read on both the white and
// near-black backgrounds of the monochrome design (mirrors the participant
// avatar colors in War Room.dc.html). The room chrome is monochrome; these
// hues exist only to tell individual investigators apart at a glance.
const PALETTE = [
  '#3557c7', // blue
  '#12897b', // teal
  '#8a4fd0', // violet
  '#c2410c', // burnt orange
  '#0e7490', // cyan
  '#b83280', // magenta
  '#4d7c2f', // olive
  '#6b5b95', // slate violet
];

/** The central diagnosis agent stays neutral gray — it belongs to the
 * monochrome room chrome, not the colored per-human palette, and this tone
 * reads on both the light and dark themes. */
export const DIAGNOSIS_AGENT_COLOR = '#6e6e6e';

function hash(id: string): number {
  let h = 2166136261;
  for (let i = 0; i < id.length; i += 1) {
    h ^= id.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/** Stable color for a participant id (humanActorId). */
export function agentColor(id: string | undefined | null): string {
  if (!id) return PALETTE[0];
  if (id === 'diagnosis-agent') return DIAGNOSIS_AGENT_COLOR;
  return PALETTE[hash(id) % PALETTE.length];
}
