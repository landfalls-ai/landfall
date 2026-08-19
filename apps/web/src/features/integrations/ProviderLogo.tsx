// ProviderLogo — the mark in an integration card's / detail pane's logo slot.
//
// Was `provider.name.charAt(0)`: a letter monogram standing in for a logo, so
// the catalog read as "A / A / C / D / G / G / M / O / P / S / T" and two of
// those letters collided outright (AWS/Azure, GitHub/GCP).
//
// ── WHERE THE ARTWORK COMES FROM ──────────────────────────────────────────
//
// These are real third-party trademarks, so they are ADOPTED, never drawn
// here: `simple-icons` (CC0-1.0, the maintained brand-icon set) is the source
// of every mark below. Nothing in this file is a hand-made interpretation of
// a company's logo, and nothing should ever become one.
//
// ── WHY ONLY SOME PROVIDERS HAVE ONE ──────────────────────────────────────
//
// simple-icons v16 does NOT carry AWS, Azure, Microsoft Teams, or Slack — all
// four were removed from the set at their trademark holders' request — and it
// has never carried Coralogix. That is a licensing fact, not a lookup bug, and
// it is not something to route around by pulling a deliberately outdated
// release or by redrawing the mark. Those providers keep the letter monogram
// until someone makes an explicit decision to license their official brand
// assets under each holder's own brand guidelines.
//
// So the mapping is deliberately partial, and the monogram is a real fallback
// rather than an error path: `mock` (the template adapter, not a brand) and
// any provider added in future with no entry here land on it too.
import React from 'react';
import {
  siDatadog,
  siGithub,
  siGooglecloud,
  siOpsgenie,
  siPagerduty,
  siTelegram,
  type SimpleIcon,
} from 'simple-icons';

/**
 * Provider id (`IntegrationAdapter.id` — `libs/integrations/src/*-adapter.ts`,
 * e.g. `aws-adapter.ts:203`) → brand mark. Keyed off the id, not the display
 * name, because that is what `Provider.id` carries through the API.
 *
 * Intentionally absent, see the note above: `aws`, `azure`, `teams`, `slack`,
 * `coralogix` (licensing), and `mock` (not a brand).
 */
const BRAND_ICONS: Readonly<Record<string, SimpleIcon>> = {
  datadog: siDatadog,
  gcp: siGooglecloud,
  github: siGithub,
  opsgenie: siOpsgenie,
  pagerduty: siPagerduty,
  telegram: siTelegram,
};

/**
 * Relative luminance (WCAG) of a `RRGGBB` hex.
 *
 * Used to decide whether a brand's own color is usable as a fill here. The
 * logo slot sits on `--acdim` over the card surface, which inverts between
 * light and dark themes, so a brand color at either extreme (GitHub's
 * near-black #181717, Opsgenie's #172B4D) would vanish into one of the two.
 * Those fall back to `currentColor`, which the slot already resolves to a
 * theme-correct `--ac` — and rendering those two marks monochrome is both
 * common and within their own guidelines. Mid-range brand colors (Datadog
 * purple, Telegram/Google blue, PagerDuty green) are kept, because the color
 * is a real part of how those marks are recognized.
 */
function luminance(hex: string): number {
  const n = parseInt(hex, 16);
  const channel = (c: number): number => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  return (
    0.2126 * channel((n >> 16) & 255) +
    0.7152 * channel((n >> 8) & 255) +
    0.0722 * channel(n & 255)
  );
}

/** Widest band that stays legible on BOTH the light and the dark card. */
const MIN_L = 0.05;
const MAX_L = 0.75;

function fillFor(icon: SimpleIcon): string {
  const l = luminance(icon.hex);
  return l >= MIN_L && l <= MAX_L ? `#${icon.hex}` : 'currentColor';
}

export function ProviderLogo({
  id,
  name,
  large,
}: {
  /** `Provider.id` — the adapter id, e.g. `'pagerduty'`. */
  id: string;
  /** Display name; the monogram fallback and the a11y label both use it. */
  name: string;
  /** The 48px detail-pane variant (`.integ-logo--lg`). */
  large?: boolean;
}): React.ReactElement {
  const cls = large ? 'integ-logo integ-logo--lg' : 'integ-logo';
  const icon = BRAND_ICONS[id];

  // No mark for this provider: the original letter monogram, unchanged.
  if (!icon) {
    return <span className={cls}>{name.charAt(0)}</span>;
  }

  return (
    <span className={cls}>
      <svg
        className="integ-logo-mark"
        role="img"
        aria-label={`${icon.title} logo`}
        viewBox="0 0 24 24"
        xmlns="http://www.w3.org/2000/svg"
      >
        <path d={icon.path} fill={fillFor(icon)} />
      </svg>
    </span>
  );
}
