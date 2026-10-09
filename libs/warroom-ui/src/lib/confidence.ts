// confidence — the five-value confidence ladder (feature
// 20260921-101054-war-room-chat-context, research R4). The wire carries a
// numeric 0-1 `confidence` on hypotheses and `low|medium|high` on edge
// findings; the room never renders a percentage, it renders one of these five
// words. `ruled-out` never comes from a number: it is set by the caller from
// `claim.demoted` / `claim.contested` / a brief's `disproved` line.

export type ConfidenceLevel =
  | 'observation'
  | 'pattern-match'
  | 'supported'
  | 'validated'
  | 'ruled-out';

export const CONFIDENCE_LABELS: Record<ConfidenceLevel, string> = {
  observation: 'observation',
  'pattern-match': 'pattern match',
  supported: 'supported by context',
  validated: 'validated',
  'ruled-out': 'ruled out',
};

export type ConfidenceInput = number | 'low' | 'medium' | 'high' | null | undefined;

const WORD_LEVELS: Record<'low' | 'medium' | 'high', ConfidenceLevel> = {
  low: 'observation',
  medium: 'supported',
  high: 'validated',
};

/**
 * Map a wire confidence to the ladder. Numeric thresholds: < 0.25 observation,
 * < 0.5 pattern match, < 0.75 supported, otherwise validated. A non-finite
 * number or an unknown word is treated like a missing value (observation).
 */
export function confidenceLevel(
  input: ConfidenceInput,
  opts?: { ruledOut?: boolean },
): ConfidenceLevel {
  if (opts?.ruledOut) return 'ruled-out';
  if (input === null || input === undefined) return 'observation';
  if (typeof input === 'string') return WORD_LEVELS[input] ?? 'observation';
  if (!Number.isFinite(input)) return 'observation';
  if (input < 0.25) return 'observation';
  if (input < 0.5) return 'pattern-match';
  if (input < 0.75) return 'supported';
  return 'validated';
}
