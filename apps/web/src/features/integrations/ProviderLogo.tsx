// ProviderLogo — the mark in an integration card's / detail pane's logo slot.
//
// Was `provider.name.charAt(0)`: a letter monogram standing in for a logo, so
// the catalog read as "A / A / C / D / G / G / M / O / P / S / T" and two of
// those letters collided outright (AWS/Azure, GitHub/GCP).
//
// ── WHERE THE ARTWORK COMES FROM ──────────────────────────────────────────
//
// These are real third-party trademarks, so every mark is ADOPTED from the
// holder (or from a set the holder permits), never drawn, traced or
// approximated here. Two sources, in two shapes:
//
//   1. `simple-icons` (CC0-1.0) — monochrome single-path data. Colored by the
//      luminance rule below so it survives both themes.
//   2. A file vendored into `../../assets/brands/`, straight from the
//      company's own published asset. Rendered as-is, in the brand's real
//      colors — the luminance rule does not apply, there is no single path to
//      recolor. See that directory's README for each file's source URL and
//      the exact terms it is used under.
//
// ── WHY SOME PROVIDERS STILL HAVE NO MARK ─────────────────────────────────
//
// AWS, Microsoft Azure, Microsoft Teams and Slack keep the letter monogram
// because each holder's own published policy forbids this specific use:
// AWS says a third party describing an integration should use "plain text
// only (no logos)"; Microsoft says its "logos, app and product icons ...
// can never be used without an express license"; Slack restricts brand assets
// in a third-party product UI and requires a specific written license. Those
// are the same four brands `simple-icons` removed at the holders' request, so
// the CC0 gap and the policy are one fact, not two.
//
// That is a licensing position, not a lookup failure, and it is not something
// to route around with an outdated release, an unofficial mirror, or a
// redraw. `../../assets/brands/README.md` records the quotes, the source URLs
// and the route to unblock each one.
//
// A second pass then checked each holder's NARROWER, listing-specific policy
// (Slack Marketplace, the Teams store icon spec, AWS Partner/Marketplace) on
// the theory that a marketplace showing third-party listings must sanction a
// small mark somewhere. It does not: those specs govern the icon a third party
// SUPPLIES for its own app, not permission to display the platform's mark. The
// two icon sets that are genuinely self-serve (Azure Architecture Icons, AWS
// Architecture Icons) are licensed for diagrams and documentation only. Same
// README, "Round 2" section, per brand.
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
import coralogixIcon from '../../assets/brands/coralogix-icon.png';

/**
 * Provider id (`IntegrationAdapter.id` — `libs/integrations/src/*-adapter.ts`,
 * e.g. `aws-adapter.ts:203`) → single-path brand mark from `simple-icons`.
 * Keyed off the id, not the display name, because that is what `Provider.id`
 * carries through the API.
 *
 * Intentionally absent, see the note above: `aws`, `azure`, `teams`, `slack`
 * (each holder's policy forbids it) and `mock` (not a brand).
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
 * Provider id → a mark vendored from the holder's own published asset, used
 * verbatim in the brand's real colors. Provenance and terms per file:
 * `../../assets/brands/README.md`.
 */
const BRAND_IMAGES: Readonly<Record<string, { src: string; title: string }>> = {
  coralogix: { src: coralogixIcon, title: 'Coralogix' },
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
  if (icon) {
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

  // A vendored asset: same slot, same box, but the brand's own artwork and
  // colors — nothing to recolor and nothing we are permitted to recolor.
  const image = BRAND_IMAGES[id];
  if (image) {
    return (
      <span className={cls}>
        <img className="integ-logo-mark" src={image.src} alt={`${image.title} logo`} />
      </span>
    );
  }

  // No mark for this provider: the original letter monogram, unchanged.
  return <span className={cls}>{name.charAt(0)}</span>;
}
