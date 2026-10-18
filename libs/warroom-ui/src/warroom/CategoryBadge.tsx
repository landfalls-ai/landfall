// CategoryBadge — 639-incident-classification (epic #639, stories #642/#643,
// FR-009/FR-010). The one place an incident's classification renders,
// composed into `WarRoomHeader` and `OrgDashboardPage`'s `IncidentRow` —
// "the same place severity/status already render", never a second display.
//
// Three visually distinct states (FR-010, "without opening any further
// detail"):
//   - unclassified   (`category` is `null`)         → muted "Unclassified"
//   - suggested       (`category` set, unconfirmed)   → "Suggested: <label>"
//   - confirmed       (`category` set, confirmed)     → "<label>" (solid tone)
//
// M3 (senior design review): the suggested state is distinguished by a
// literal TEXT PREFIX ("Suggested: "), not a new `Badge`/`Tone` variant.
// `Badge` (`../ds/Badge.tsx`) only has `tone`/`small`/`title`/`children` — no
// outlined/dashed treatment exists in `ds.css` — and this feature's OWN
// data-model.md §7 state diagram already rendered the middle state as literal
// text `"Suggested: <label>"`, so this file is what makes every artifact
// agree on that one approach rather than the ds/Badge.tsx variant this
// component does NOT add.
import React from 'react';
import { Badge, type Tone } from '../ds';
import { incidentCategoryLabel, UNCLASSIFIED_LABEL } from '../lib/incidentCategoryLabel';

/** Maps a known category to a badge tone once CONFIRMED. `security` gets an
 * attention tone (mirrors `severityTone`'s "the dangerous one stands out");
 * `infra`/`app` and anything this build doesn't recognize stay neutral. */
export function categoryTone(category: string): Tone {
  return category === 'security' ? 'danger' : 'neutral';
}

/** One word each, for the compact badge. A category this map has not caught up to keeps its own value. */
const SHORT_LABELS: Record<string, string> = { security: 'Security', infra: 'Infra', app: 'App' };

/** The compact badge's word: "Infra" for `infra`, the label's own value for a category it does not know. */
export function categoryShortLabel(category: string): string {
  return SHORT_LABELS[category] ?? incidentCategoryLabel(category);
}

export interface CategoryBadgeProps {
  /** `null` = unclassified (no signal existed, and no human has set one). */
  category: string | null;
  /** `false` = an unreviewed auto-suggestion; `true` = a human decision. Only
   * meaningful when `category` is non-null. */
  confirmed?: boolean;
  small?: boolean;
  /**
   * One short word for a row with no room for "Suggested: Infrastructure" (the room header from
   * 828 to 999 px). A confirmed category is the word alone; a suggestion is the word and a "?",
   * and says "Suggested:" to assistive technology.
   */
  compact?: boolean;
}

export function CategoryBadge({ category, confirmed = false, small, compact = false }: CategoryBadgeProps): React.ReactElement {
  if (compact && category !== null) {
    const word = categoryShortLabel(category);
    if (!confirmed) {
      return (
        <Badge small={small} tone="neutral" title="Auto-suggested from the trigger source, not yet reviewed by a human">
          <span className="wr-cat-sr">Suggested: </span>
          <span>
            {word}
            <span aria-hidden="true">?</span>
          </span>
        </Badge>
      );
    }
    return (
      <Badge small={small} tone={categoryTone(category)} title="Confirmed classification">
        {word}
      </Badge>
    );
  }
  if (category === null) {
    return (
      <Badge small={small} tone="neutral" title="No classification — no trigger source suggested one, and no one has set one">
        {UNCLASSIFIED_LABEL}
      </Badge>
    );
  }
  const label = incidentCategoryLabel(category);
  if (!confirmed) {
    return (
      <Badge small={small} tone="neutral" title="Auto-suggested from the trigger source — not yet reviewed by a human">
        {`Suggested: ${label}`}
      </Badge>
    );
  }
  return (
    <Badge small={small} tone={categoryTone(category)} title="Confirmed classification">
      {label}
    </Badge>
  );
}
